"""Raw data acquisition: OSM (via OSMnx), USGS 3DEP elevation, FEMA NFHL flood zones,
USFS Wildfire Risk to Communities rasters and the DOT aviation noise map.

Everything fetched here is cached under ``<cache_dir>`` so rebuilds are cheap and
reproducible. All outputs are returned in the study CRS (a projected UTM zone).
"""

from __future__ import annotations

import json
import time
from dataclasses import dataclass
from pathlib import Path

import geopandas as gpd
import numpy as np
import osmnx as ox
import pandas as pd
import requests
from shapely.geometry import box

# The main Overpass endpoint is frequently rate-limited; these mirrors are tried in order.
# Keep in step with OVERPASS_ENDPOINTS in web/src/live/osm.ts (dead mirrors dropped there:
# overpass.kumi.systems answers "open64: No such file or directory", maps.mail.ru answers HTTP 504).
OVERPASS_ENDPOINTS = [
    "https://overpass-api.de/api",
    "https://overpass.private.coffee/api",
    "https://lz4.overpass-api.de/api",
    "https://z.overpass-api.de/api",
    # Global data, run by the OSM France community; answered when the four above were down (#135).
    "https://overpass.openstreetmap.fr/api",
]

TDEP_EXPORT = (
    "https://elevation.nationalmap.gov/arcgis/rest/services/3DEPElevation/ImageServer/exportImage"
)
NFHL_FLOOD_ZONES = "https://hazards.fema.gov/arcgis/rest/services/public/NFHL/MapServer/28/query"
# USFS Wildfire Risk to Communities (2024), served at 30 m. The image service rescales values
# for display ("relative values and spatial patterns largely preserved"), so burn probability
# and risk to potential structures are treated as relative indices, not probabilities.
WRC_EXPORT = ("https://imagery.geoplatform.gov/iipp/rest/services/Fire_Aviation/"
              "USFS_EDW_RMRS_WRC_{}/ImageServer/exportImage")
WRC_LAYERS = {"bp": "BurnProbability", "rps": "RiskToPotentialStructures",
              "zone": "CommunityWildfireRiskReductionZones4"}
# Codes of the four-zone Community Wildfire Risk Reduction Zones raster, as served
# (checked against the service legend and known places in Boulder).
FIRE_ZONES = {0: "Minimal exposure", 1: "Indirect exposure", 2: "Direct exposure",
              3: "Wildfire transmission zone", 4: "Not applicable (water)"}
FIRE_DIRECT, FIRE_TRANSMISSION = 2, 3
# DOT/BTS National Transportation Noise Map, 2020 aviation layer (24-hour LAeq). The service
# only serves rendered tiles, down to zoom 12 (about 30 m), in exact legend colors.
NOISE_TILES = ("https://geo.dot.gov/server/rest/services/Hosted/NTAD_Noise_2020_CONUS_Aviation/"
               "MapServer/tile/{z}/{y}/{x}")
NOISE_ZOOM = 12
NOISE_BANDS = {(255, 193, 7): 45, (255, 128, 0): 50, (255, 0, 0): 55, (255, 51, 153): 60,
               (163, 0, 204): 70, (82, 0, 204): 80, (0, 0, 255): 90}
WEB_MERCATOR_HALF = 20037508.342787


@dataclass
class StudyArea:
    """City boundary plus the rectangular modeling extent around it."""

    name: str
    crs: str
    boundary: gpd.GeoDataFrame  # projected
    extent: tuple[float, float, float, float]  # xmin, ymin, xmax, ymax, projected, snapped to cell

    @property
    def extent_gdf(self) -> gpd.GeoDataFrame:
        return gpd.GeoDataFrame(geometry=[box(*self.extent)], crs=self.crs)

    @property
    def extent_wgs84(self):
        return self.extent_gdf.to_crs(4326).geometry.iloc[0]


def configure_osmnx(cache_dir: Path) -> None:
    ox.settings.use_cache = True
    ox.settings.cache_folder = str(cache_dir / "osmnx")
    ox.settings.requests_timeout = 600
    ox.settings.log_console = False
    ox.settings.overpass_rate_limit = False  # mirrors report slot status inconsistently
    for endpoint in OVERPASS_ENDPOINTS:
        try:
            # Probe with a real (tiny) query: some mirrors answer /status while refusing work.
            r = requests.get(f"{endpoint}/interpreter", params={"data": "[out:json];node(1);out;"},
                             timeout=20)
            if r.ok and r.headers.get("content-type", "").startswith("application/json"):
                ox.settings.overpass_url = endpoint
                print(f"[fetch] Overpass endpoint: {endpoint}")
                return
        except requests.RequestException:
            continue
    print("[fetch] WARNING: no Overpass endpoint answered; continuing with cached OSM data only")


def study_area(place: str, cell: float, margins: tuple[float, float, float, float]) -> StudyArea:
    """Geocode ``place`` and build a cell-snapped extent with (west, south, east, north) margins."""
    for attempt in range(6):  # Nominatim sheds load with HTTP 429/629: back off and retry
        try:
            boundary = ox.geocode_to_gdf(place)
            break
        except Exception as e:  # noqa: BLE001
            if attempt == 5:
                raise
            wait = 10 * 2 ** attempt
            print(f"[fetch] geocoding {place!r} failed ({str(e).splitlines()[0][:80]}); retrying in {wait}s")
            time.sleep(wait)
    crs = boundary.estimate_utm_crs().to_string()
    boundary = boundary.to_crs(crs)[["geometry"]]
    xmin, ymin, xmax, ymax = boundary.total_bounds
    w, s, e, n = margins
    snap = lambda v, f: f(v / cell) * cell  # noqa: E731
    extent = (
        snap(xmin - w, np.floor),
        snap(ymin - s, np.floor),
        snap(xmax + e, np.ceil),
        snap(ymax + n, np.ceil),
    )
    return StudyArea(name=place, crs=crs, boundary=boundary, extent=extent)


def _cached_gdf(path: Path, builder) -> gpd.GeoDataFrame:
    if path.exists():
        return gpd.read_parquet(path)
    gdf = builder()
    gdf.to_parquet(path)
    return gdf


def _features(area: StudyArea, tags: dict, geom_types: tuple[str, ...], polygon=None) -> gpd.GeoDataFrame:
    try:
        gdf = ox.features_from_polygon(polygon if polygon is not None else area.extent_wgs84, tags)
    except ox._errors.InsufficientResponseError:
        return gpd.GeoDataFrame(geometry=[], crs=area.crs)
    gdf = gdf[gdf.geometry.geom_type.isin(geom_types)].to_crs(area.crs)
    keep = [c for c in gdf.columns if c in _KEEP_COLS] + ["geometry"]
    gdf = gdf[keep].reset_index(drop=True)
    for c in gdf.columns:
        if c != "geometry":
            gdf[c] = gdf[c].astype("string")
    return gdf


_KEEP_COLS = {
    "building", "building:levels", "height", "amenity", "shop", "office", "leisure", "landuse",
    "natural", "waterway", "water", "boundary", "protect_class", "name", "highway", "tourism",
    "public_transport", "bus", "access", "parking", "intermittent", "addr:street",
    # civic and institutional land (see civic.py)
    "military",
    # nuisances
    "aeroway", "aerodrome:type", "iata", "icao", "industrial", "man_made", "power",
    "plant:source", "plant:method", "location",
    # emergency services and schools
    "healthcare", "isced:level", "emergency",
    # regional gateways (see gateways.py)
    "place", "population", "park_ride", "railway", "station",
}


def fetch_osm(area: StudyArea, cache: Path) -> dict[str, gpd.GeoDataFrame]:
    """Download all OSM layers the model needs; returns projected GeoDataFrames."""
    poly_types = ("Polygon", "MultiPolygon")
    layers: dict[str, gpd.GeoDataFrame] = {}
    specs = {
        "buildings": ({"building": True}, poly_types),
        "landuse": (
            {
                "landuse": ["residential", "commercial", "retail", "industrial", "recreation_ground",
                            "meadow", "grass", "forest", "farmland", "cemetery", "religious",
                            "education", "institutional", "railway", "reservoir", "basin"],
                "amenity": ["university", "college", "school", "hospital", "parking"],
                "leisure": ["park", "nature_reserve", "golf_course", "pitch", "playground",
                            "garden", "common", "sports_centre"],
                "boundary": ["protected_area", "national_park"],
            },
            poly_types,
        ),
        "water_polys": ({"natural": ["water", "wetland"], "water": True}, poly_types),
        "waterways": (
            {"waterway": ["river", "stream", "canal", "ditch", "drain"]},
            ("LineString", "MultiLineString"),
        ),
        "pois": (
            {
                "shop": True,
                "office": True,
                "amenity": ["restaurant", "cafe", "bar", "pub", "fast_food", "bank", "pharmacy",
                            "library", "marketplace", "post_office", "theatre", "cinema",
                            "community_centre", "townhall", "clinic", "doctors", "ice_cream"],
            },
            ("Point", "Polygon", "MultiPolygon"),
        ),
        "bus_stops": (
            {"highway": "bus_stop", "public_transport": "platform"},
            ("Point",),
        ),
        # Hospitals, fire and police stations (quasi-nuisances, see nuisance.py) and school
        # grounds (restricted development, see schools.py); points are buffered to a site.
        "services": (
            {
                "amenity": ["hospital", "fire_station", "police", "school", "kindergarten", "college"],
                "healthcare": ["hospital"],
                "aeroway": ["helipad"],
            },
            ("Point", "Polygon", "MultiPolygon"),
        ),
        # Land uses that are bad neighbors for homes (see nuisance.py for the filters).
        "nuisances": (
            {
                "aeroway": ["aerodrome", "runway"],
                "landuse": ["port", "landfill"],
                "industrial": ["port"],
                "man_made": ["wastewater_plant", "works"],
                "power": ["plant"],
            },
            ("Polygon", "MultiPolygon", "LineString", "MultiLineString"),
        ),
    }
    for name, (tags, types) in specs.items():
        t = time.time()
        layers[name] = _cached_gdf(cache / f"osm_{name}.parquet",
                                   lambda tags=tags, types=types, name=name: _with_overpass(
                                       lambda: _features(area, tags, types), name))
        print(f"[fetch] {name}: {len(layers[name])} features ({time.time() - t:.0f}s)")
    if len(layers["bus_stops"]):
        bs = layers["bus_stops"]
        is_bus = bs.get("highway", pd.Series(index=bs.index, dtype="string")).eq("bus_stop")
        is_bus |= bs.get("bus", pd.Series(index=bs.index, dtype="string")).eq("yes")
        layers["bus_stops"] = bs[is_bus.fillna(False)].reset_index(drop=True)
    return layers


def fetch_civic(area: StudyArea, cache: Path) -> gpd.GeoDataFrame:
    """Schools, universities, hospitals and civic or municipal sites over the extent (see ``civic.TAGS``):
    polygons as mapped and points, projected to the study CRS. One query, cached as ``osm_civic.parquet``."""
    from . import civic

    def download() -> gpd.GeoDataFrame:
        gdf = _features(area, civic.TAGS, ("Point", "Polygon", "MultiPolygon"))
        # A mirror whose database is down answers with an error page that reads as "no features"; every
        # study area has schools, so an empty result is a bad answer: try the next mirror, and cache nothing.
        if not len(gdf):
            raise RuntimeError("no civic features: the mirror's answer was empty")
        return gdf

    gdf = _cached_gdf(cache / "osm_civic.parquet",
                      lambda: _with_overpass(download, "civic and institutional land"))
    print(f"[fetch] civic and institutional features: {len(gdf)}")
    return gdf


def fetch_amenities(area: StudyArea, cache: Path) -> gpd.GeoDataFrame:
    """Everyday amenities over the extent (see ``amenities.TAGS``): points and polygons, projected to the study CRS.
    One query, cached as ``osm_amenities.parquet``."""
    from . import amenities

    def download() -> gpd.GeoDataFrame:
        gdf = _features(area, amenities.TAGS, ("Point", "Polygon", "MultiPolygon"))
        # A mirror whose database is down answers with an error page that reads as "no features"; every
        # study area has restaurants, so an empty result is a bad answer: try the next mirror, and cache nothing.
        if not len(gdf):
            raise RuntimeError("no amenities: the mirror's answer was empty")
        return gdf

    gdf = _cached_gdf(cache / "osm_amenities.parquet", lambda: _with_overpass(download, "everyday amenities"))
    print(f"[fetch] everyday amenities: {len(gdf)}")
    return gdf


def fetch_gateway_sources(area: StudyArea, cache: Path) -> gpd.GeoDataFrame:
    """Nearby places, airports, universities, rail stations and park-and-rides within about 40 km of
    the extent, classified (see ``gateways.classify_sources``) and projected to the study CRS."""
    from . import gateways

    def build() -> gpd.GeoDataFrame:
        raw = _with_overpass(lambda: _features(area, gateways.TAGS, ("Point", "Polygon", "MultiPolygon"),
                                               polygon=gateways.search_polygon(area.extent, area.crs)),
                             "regional gateways")
        return gateways.classify_sources(raw) if len(raw) else gpd.GeoDataFrame(
            {"kind": [], "name": [], "population": [], "attraction": []}, geometry=[], crs=area.crs)

    path = cache / "osm_gateways.parquet"
    gdf = _cached_gdf(path, build)
    print(f"[fetch] gateway sources: {gdf['kind'].value_counts().to_dict()}")
    return gdf


def _with_overpass(job, what: str, rounds: int = 4):
    """Run an Overpass download, moving to the next mirror (and backing off) when one
    resets the connection, times out or refuses the query."""
    start = OVERPASS_ENDPOINTS.index(ox.settings.overpass_url) if ox.settings.overpass_url in OVERPASS_ENDPOINTS else 0
    order = OVERPASS_ENDPOINTS[start:] + OVERPASS_ENDPOINTS[:start]
    last: Exception | None = None
    for k in range(rounds * len(order)):
        ox.settings.overpass_url = order[k % len(order)]
        try:
            return job()
        except Exception as e:  # noqa: BLE001 - requests, osmnx and JSON errors all mean "try another"
            last = e
            wait = 15 * (1 + k // len(order))
            print(f"[fetch] {what} via {ox.settings.overpass_url} failed ({type(e).__name__}); "
                  f"next mirror in {wait}s")
            time.sleep(wait)
    raise RuntimeError(f"all Overpass mirrors failed for {what}") from last


def fetch_graph(area: StudyArea, cache: Path, network_type: str):
    """Fetch an OSMnx graph over the extent, projected to the study CRS."""
    path = cache / f"graph_{network_type}.graphml"
    if path.exists():
        return ox.load_graphml(path)
    t = time.time()
    G = _with_overpass(lambda: ox.graph_from_polygon(area.extent_wgs84, network_type=network_type,
                                                     retain_all=False), f"{network_type} graph")
    G = ox.project_graph(G, to_crs=area.crs)
    ox.save_graphml(G, path)
    print(f"[fetch] graph {network_type}: {len(G.nodes)} nodes ({time.time() - t:.0f}s)")
    return G


def _get_image(url: str, params: dict, magic: tuple[bytes, ...], what: str) -> bytes | None:
    """GET an image, retrying on network errors and on ArcGIS JSON error bodies (sent with 200).
    Returns None on 404 (no tile there)."""
    for attempt in range(5):
        try:
            r = requests.get(url, params=params, timeout=300)
            if r.status_code == 404:
                return None
            r.raise_for_status()
            if r.content.startswith(magic):
                return r.content
            err = r.content[:120]
        except requests.RequestException as e:
            err = type(e).__name__
        if attempt == 4:
            raise RuntimeError(f"{what}: no image after 5 tries ({err!r})")
        print(f"[fetch] {what} failed ({err!r}); retrying")
        time.sleep(5 * (attempt + 1))
    return None


TIFF_MAGIC = (b"II*\x00", b"MM\x00*")
PNG_MAGIC = (b"\x89PNG",)


def _export_image(url: str, area: StudyArea, res: float, dtype, fill, what: str, **params) -> np.ndarray:
    """Read an ArcGIS ImageServer exportImage over the extent at ``res`` m in the study CRS,
    in tiles of 2000 px. Row 0 is the northern edge."""
    from rasterio.io import MemoryFile

    xmin, ymin, xmax, ymax = area.extent
    w, h = int(round((xmax - xmin) / res)), int(round((ymax - ymin) / res))
    epsg = area.boundary.crs.to_epsg()
    tile = 2000
    out = np.full((h, w), fill, dtype=dtype)
    for r0 in range(0, h, tile):
        for c0 in range(0, w, tile):
            th, tw = min(tile, h - r0), min(tile, w - c0)
            bb = (xmin + c0 * res, ymax - (r0 + th) * res, xmin + (c0 + tw) * res, ymax - r0 * res)
            q = {"bbox": ",".join(f"{v:.2f}" for v in bb), "bboxSR": epsg, "imageSR": epsg,
                 "size": f"{tw},{th}", "format": "tiff", "f": "image", **params}
            content = _get_image(url, q, TIFF_MAGIC, what)
            if content is None:
                continue
            with MemoryFile(content) as mem, mem.open() as ds:
                out[r0:r0 + th, c0:c0 + tw] = ds.read(1)[:th, :tw]
    return out


def fetch_dem(area: StudyArea, cache: Path, res: float) -> tuple[np.ndarray, tuple]:
    """Fetch a float32 DEM (meters) from USGS 3DEP at ``res`` meters in the study CRS.

    Returns ``(array, (xmin, ymin, xmax, ymax))``; row 0 is the northern edge.
    """
    path = cache / f"dem_{int(res)}m.npy"
    if path.exists():
        return np.load(path), area.extent
    out = _export_image(TDEP_EXPORT, area, res, np.float32, np.nan, "3DEP DEM",
                        pixelType="F32", interpolation="RSP_BilinearInterpolation")
    out[out < -1000] = np.nan
    if np.isnan(out).any():
        from scipy.ndimage import distance_transform_edt  # fill rare voids with nearest value

        idx = distance_transform_edt(np.isnan(out), return_distances=False, return_indices=True)
        out = out[tuple(idx)]
    np.save(path, out)
    print(f"[fetch] DEM {out.shape[1]}x{out.shape[0]} @ {res}m: {np.nanmin(out):.0f}-{np.nanmax(out):.0f} m")
    return out, area.extent


def fetch_wildfire(area: StudyArea, cache: Path, res: float) -> dict[str, np.ndarray]:
    """USFS Wildfire Risk to Communities rasters on the fine grid (nearest neighbor from 30 m).

    Returns uint16 arrays: ``bp`` (burn probability index), ``rps`` (risk to potential
    structures index) and ``zone`` (``FIRE_ZONES`` codes).
    """
    path = cache / f"wildfire_{int(res)}m.npz"
    if path.exists():
        with np.load(path) as z:
            return {k: z[k] for k in z.files}
    out = {}
    for key, name in WRC_LAYERS.items():
        out[key] = _export_image(WRC_EXPORT.format(name), area, res, np.uint16, 0, f"wildfire {name}",
                                 interpolation="RSP_NearestNeighbor")
    np.savez_compressed(path, **out)
    zone = out["zone"]
    print(f"[fetch] wildfire: burn index p50/p99 {np.percentile(out['bp'], 50):.0f}/"
          f"{np.percentile(out['bp'], 99):.0f}; direct exposure {np.mean(zone == FIRE_DIRECT):.0%}, "
          f"transmission zone {np.mean(zone == FIRE_TRANSMISSION):.0%}")
    return out


def decode_noise(rgba: np.ndarray) -> tuple[np.ndarray, int]:
    """Map a rendered noise tile to the lower bound of each pixel's band in dB (0 = below 45 dB
    or no data). Returns the bands and the number of opaque pixels in no legend color."""
    out = np.zeros(rgba.shape[:2], np.uint8)
    opaque = rgba[..., 3] > 0
    known = np.zeros_like(opaque)
    for (r, g, b), db in NOISE_BANDS.items():
        m = opaque & (rgba[..., 0] == r) & (rgba[..., 1] == g) & (rgba[..., 2] == b)
        out[m] = db
        known |= m
    return out, int((opaque & ~known).sum())


def fetch_aviation_noise(area: StudyArea, cache: Path, res: float) -> np.ndarray:
    """DOT aviation noise (24-hour LAeq, 2020) as band lower bounds in dB on the fine grid."""
    path = cache / f"noise_aviation_{int(res)}m.npy"
    if path.exists():
        return np.load(path)
    import io

    from PIL import Image
    from rasterio.transform import from_origin
    from rasterio.warp import Resampling, reproject

    x0, y0, x1, y1 = area.extent_gdf.to_crs(4326).total_bounds
    n = 2 ** NOISE_ZOOM
    tx = lambda lon: int((lon + 180) / 360 * n)  # noqa: E731
    ty = lambda lat: int((1 - np.arcsinh(np.tan(np.radians(lat))) / np.pi) / 2 * n)  # noqa: E731
    c0, c1, r0, r1 = tx(x0), tx(x1), ty(y1), ty(y0)
    mosaic = np.zeros(((r1 - r0 + 1) * 256, (c1 - c0 + 1) * 256), np.uint8)
    unknown = 0
    for r in range(r0, r1 + 1):
        for c in range(c0, c1 + 1):
            content = _get_image(NOISE_TILES.format(z=NOISE_ZOOM, y=r, x=c), {}, PNG_MAGIC, "noise tile")
            if content is None:
                continue
            bands, bad = decode_noise(np.asarray(Image.open(io.BytesIO(content)).convert("RGBA")))
            unknown += bad
            mosaic[(r - r0) * 256:(r - r0 + 1) * 256, (c - c0) * 256:(c - c0 + 1) * 256] = bands
    if unknown:
        print(f"[fetch] WARNING: {unknown} noise pixels in colors outside the legend (treated as quiet)")
    px = 2 * WEB_MERCATOR_HALF / (256 * n)
    src_transform = from_origin(-WEB_MERCATOR_HALF + c0 * 256 * px, WEB_MERCATOR_HALF - r0 * 256 * px, px, px)
    xmin, ymin, xmax, ymax = area.extent
    out = np.zeros((int(round((ymax - ymin) / res)), int(round((xmax - xmin) / res))), np.uint8)
    reproject(mosaic, out, src_transform=src_transform, src_crs="EPSG:3857",
              dst_transform=from_origin(xmin, ymax, res, res), dst_crs=area.crs,
              resampling=Resampling.nearest)
    np.save(path, out)
    print(f"[fetch] aviation noise: {(r1 - r0 + 1) * (c1 - c0 + 1)} tiles; "
          f"{np.mean(out >= 60):.1%} of the extent at 60 dB or more")
    return out


# Hazard zones to fetch: the SFHA, the shaded Zone X flavors (0.2%-annual-chance, levee-reduced risk,
# shallow 1% flooding) and the regulatory floodway. Everything else FEMA has mapped (minimal-hazard
# Zone X, open water) is fetched separately, only to know where FEMA has mapped at all (see
# ``fetch_flood``); Zone D ("undetermined") and areas not included are not mapped.
NFHL_HAZARD_WHERE = ("SFHA_TF = 'T' OR ZONE_SUBTY LIKE '%0.2 PCT%' OR ZONE_SUBTY LIKE '%FLOODWAY%' "
                     "OR ZONE_SUBTY LIKE '%REDUCED FLOOD RISK%' OR ZONE_SUBTY LIKE '1 PCT%'")
NFHL_COVERAGE_WHERE = "FLD_ZONE <> 'D' AND FLD_ZONE <> 'AREA NOT INCLUDED'"


def classify_flood(zone_subty, sfha_tf) -> np.ndarray:
    """``flood_class`` of NFHL polygons: 3 = regulatory floodway, 2 = 1%-annual-chance (the SFHA, or
    shallow 1% flooding in Zone X), 1 = 0.2%-annual-chance or levee-reduced risk, 0 = minimal hazard.
    (Zone D, "possible but undetermined", is not fetched: it counts as unmapped.)"""
    sub = pd.Series(zone_subty).fillna("").str.upper().to_numpy()
    sfha = pd.Series(sfha_tf).fillna("F").eq("T").to_numpy()
    has = lambda text: np.array([text in v for v in sub])  # noqa: E731
    shallow = np.array([v.startswith("1 PCT") for v in sub])
    return np.select([has("FLOODWAY"), sfha | shallow, has("0.2 PCT") | has("REDUCED FLOOD RISK")],
                     [3, 2, 1], 0)


def fetch_flood(area: StudyArea, cache: Path) -> gpd.GeoDataFrame:
    """FEMA National Flood Hazard Layer polygons intersecting the extent.

    ``flood_class``: 3 = regulatory floodway, 2 = 1%-annual-chance (100-yr) SFHA, 1 = 0.2%-annual-chance
    (500-yr), 0 = minimal hazard (mapped, no hazard: minimal-hazard Zone X, open water). Where no polygon exists FEMA has not mapped the
    ground (Zone D or nothing), which is where the terrain-derived estimate takes over.
    """
    path = cache / "fema_nfhl_v3.parquet"
    if path.exists():
        return gpd.read_parquet(path)
    x0, y0, x1, y1 = area.extent_gdf.to_crs(4326).total_bounds
    # Hazard zones are simplified to ~3 m, the coverage polygons to ~30 m, in tiles of about 4 km:
    # big coastal requests make the server 500. A polygon crossing tiles is returned once per tile,
    # and hazard polygons come back again among the coverage ones, so features are de-duplicated on
    # their id (the finer hazard copy is kept).
    tiles = lonlat_tiles((x0, y0, x1, y1))
    feats: dict[str, dict] = {}
    for where, offset in ((NFHL_HAZARD_WHERE, 0.00003), (NFHL_COVERAGE_WHERE, 0.0003)):
        for env in tiles:
            for f in _nfhl_tile(env, where, offset):
                feats.setdefault(str(f["properties"].get("FLD_AR_ID") or id(f)), f)
    print(f"[fetch] FEMA NFHL: {len(feats)} polygons from {len(tiles)} tiles")
    if not feats:
        gdf = gpd.GeoDataFrame({"flood_class": np.array([], int)}, geometry=[], crs=area.crs)
    else:
        gdf = gpd.GeoDataFrame.from_features(list(feats.values()), crs=4326).to_crs(area.crs)
        gdf["flood_class"] = classify_flood(gdf["ZONE_SUBTY"], gdf["SFHA_TF"])
        gdf = gdf[["flood_class", "geometry"]].reset_index(drop=True)
        gdf["geometry"] = gdf.geometry.make_valid()
    gdf.to_parquet(path)
    print("[fetch] FEMA NFHL classes: " + ", ".join(f"{c}: {(gdf['flood_class'] == c).sum()}" for c in range(4)))
    return gdf


def lonlat_tiles(bounds: tuple, dx: float = 0.05, dy: float = 0.04) -> list[tuple]:
    """Split a lon/lat box into equal tiles no larger than ``dx`` by ``dy`` degrees."""
    x0, y0, x1, y1 = bounds
    nt_x, nt_y = max(1, int(np.ceil((x1 - x0) / dx))), max(1, int(np.ceil((y1 - y0) / dy)))
    return [(x0 + (x1 - x0) * tx / nt_x, y0 + (y1 - y0) * ty / nt_y,
             x0 + (x1 - x0) * (tx + 1) / nt_x, y0 + (y1 - y0) * (ty + 1) / nt_y)
            for tx in range(nt_x) for ty in range(nt_y)]


def _nfhl_tile(env: tuple, where: str, simplify: float = 0.00003) -> list[dict]:
    """All NFHL features in one lon/lat envelope, paging and backing off on errors."""
    feats, offset, page_size = [], 0, 500
    for _ in range(200):
        params = {
            "where": where, "geometry": ",".join(map(str, env)),
            "geometryType": "esriGeometryEnvelope", "inSR": 4326, "outSR": 4326,
            "spatialRel": "esriSpatialRelIntersects", "maxAllowableOffset": simplify,
            "outFields": "FLD_AR_ID,FLD_ZONE,ZONE_SUBTY,SFHA_TF", "returnGeometry": "true",
            "f": "geojson", "resultOffset": offset, "resultRecordCount": page_size,
        }
        for attempt in range(5):
            try:
                r = requests.get(NFHL_FLOOD_ZONES, params=params, timeout=300)
                r.raise_for_status()
                page = r.json().get("features", [])
                break
            except (requests.RequestException, ValueError) as e:
                if attempt == 4:
                    raise
                page_size = max(50, page_size // 2)
                params["resultRecordCount"] = page_size
                print(f"[fetch] NFHL request failed ({type(e).__name__}); retrying with {page_size} per page")
                time.sleep(5 * (attempt + 1))
        feats += page
        if len(page) < page_size:
            return feats
        offset += len(page)
    return feats


def save_meta(path: Path, **kw) -> None:
    path.write_text(json.dumps(kw, indent=2))
