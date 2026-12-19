"""Raw data acquisition: OSM (via OSMnx), USGS 3DEP elevation, FEMA NFHL flood zones.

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
OVERPASS_ENDPOINTS = [
    "https://overpass-api.de/api",
    "https://maps.mail.ru/osm/tools/overpass/api",
    "https://overpass.private.coffee/api",
    "https://overpass.kumi.systems/api",
]

TDEP_EXPORT = (
    "https://elevation.nationalmap.gov/arcgis/rest/services/3DEPElevation/ImageServer/exportImage"
)
NFHL_FLOOD_ZONES = "https://hazards.fema.gov/arcgis/rest/services/public/NFHL/MapServer/28/query"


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


def _features(area: StudyArea, tags: dict, geom_types: tuple[str, ...]) -> gpd.GeoDataFrame:
    try:
        gdf = ox.features_from_polygon(area.extent_wgs84, tags)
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
    }
    for name, (tags, types) in specs.items():
        t = time.time()
        layers[name] = _cached_gdf(cache / f"osm_{name}.parquet",
                                   lambda: _with_overpass(lambda: _features(area, tags, types), name))
        print(f"[fetch] {name}: {len(layers[name])} features ({time.time() - t:.0f}s)")
    if len(layers["bus_stops"]):
        bs = layers["bus_stops"]
        is_bus = bs.get("highway", pd.Series(index=bs.index, dtype="string")).eq("bus_stop")
        is_bus |= bs.get("bus", pd.Series(index=bs.index, dtype="string")).eq("yes")
        layers["bus_stops"] = bs[is_bus.fillna(False)].reset_index(drop=True)
    return layers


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


def fetch_dem(area: StudyArea, cache: Path, res: float) -> tuple[np.ndarray, tuple]:
    """Fetch a float32 DEM (meters) from USGS 3DEP at ``res`` meters in the study CRS.

    Returns ``(array, (xmin, ymin, xmax, ymax))``; row 0 is the northern edge.
    """
    path = cache / f"dem_{int(res)}m.npy"
    xmin, ymin, xmax, ymax = area.extent
    w, h = int(round((xmax - xmin) / res)), int(round((ymax - ymin) / res))
    if path.exists():
        return np.load(path), area.extent
    from rasterio.io import MemoryFile

    epsg = area.boundary.crs.to_epsg()
    tile = 2000
    out = np.full((h, w), np.nan, dtype=np.float32)
    for r0 in range(0, h, tile):
        for c0 in range(0, w, tile):
            th, tw = min(tile, h - r0), min(tile, w - c0)
            bb = (xmin + c0 * res, ymax - (r0 + th) * res, xmin + (c0 + tw) * res, ymax - r0 * res)
            params = {
                "bbox": ",".join(f"{v:.2f}" for v in bb), "bboxSR": epsg, "imageSR": epsg,
                "size": f"{tw},{th}", "format": "tiff", "pixelType": "F32",
                "interpolation": "RSP_BilinearInterpolation", "f": "image",
            }
            r = requests.get(TDEP_EXPORT, params=params, timeout=300)
            r.raise_for_status()
            with MemoryFile(r.content) as mem, mem.open() as ds:
                out[r0:r0 + th, c0:c0 + tw] = ds.read(1)[:th, :tw]
    out[out < -1000] = np.nan
    if np.isnan(out).any():
        from scipy.ndimage import distance_transform_edt  # fill rare voids with nearest value

        idx = distance_transform_edt(np.isnan(out), return_distances=False, return_indices=True)
        out = out[tuple(idx)]
    np.save(path, out)
    print(f"[fetch] DEM {w}x{h} @ {res}m: {np.nanmin(out):.0f}-{np.nanmax(out):.0f} m")
    return out, area.extent


def fetch_flood(area: StudyArea, cache: Path) -> gpd.GeoDataFrame:
    """FEMA National Flood Hazard Layer zones intersecting the extent.

    Adds ``flood_class``: 3 = regulatory floodway, 2 = 1%-annual-chance (100-yr) SFHA,
    1 = 0.2%-annual-chance (500-yr), 0 = minimal.
    """
    path = cache / "fema_nfhl.parquet"
    if path.exists():
        return gpd.read_parquet(path)
    x0, y0, x1, y1 = area.extent_gdf.to_crs(4326).total_bounds
    # Ask only for hazard zones (the "minimal hazard" X polygons are huge and add nothing),
    # simplified to ~3 m, in tiles of about 4 km: big coastal requests make the server 500.
    where = "SFHA_TF = 'T' OR ZONE_SUBTY LIKE '%0.2 PCT%' OR ZONE_SUBTY LIKE '%FLOODWAY%'"
    nt_x, nt_y = max(1, int(np.ceil((x1 - x0) / 0.05))), max(1, int(np.ceil((y1 - y0) / 0.04)))
    feats: list[dict] = []
    for tx in range(nt_x):
        for ty in range(nt_y):
            env = (x0 + (x1 - x0) * tx / nt_x, y0 + (y1 - y0) * ty / nt_y,
                   x0 + (x1 - x0) * (tx + 1) / nt_x, y0 + (y1 - y0) * (ty + 1) / nt_y)
            feats += _nfhl_tile(env, where)
    print(f"[fetch] FEMA NFHL: {len(feats)} features from {nt_x * nt_y} tiles")
    if not feats:
        gdf = gpd.GeoDataFrame({"flood_class": []}, geometry=[], crs=area.crs)
    else:
        gdf = gpd.GeoDataFrame.from_features(feats, crs=4326).to_crs(area.crs)
        sub = gdf["ZONE_SUBTY"].fillna("").str.upper()
        sfha = gdf["SFHA_TF"].fillna("F").eq("T")
        gdf["flood_class"] = np.select(
            [sub.str.contains("FLOODWAY"), sfha, sub.str.contains("0.2 PCT")], [3, 2, 1], 0
        )
        gdf = gdf[gdf["flood_class"] > 0][["flood_class", "geometry"]].reset_index(drop=True)
        gdf["geometry"] = gdf.geometry.make_valid()
    gdf.to_parquet(path)
    print(f"[fetch] FEMA NFHL: {len(gdf)} hazard polygons")
    return gdf


def _nfhl_tile(env: tuple, where: str) -> list[dict]:
    """All NFHL hazard features in one lon/lat envelope, paging and backing off on errors."""
    feats, offset, page_size = [], 0, 500
    for _ in range(200):
        params = {
            "where": where, "geometry": ",".join(map(str, env)),
            "geometryType": "esriGeometryEnvelope", "inSR": 4326, "outSR": 4326,
            "spatialRel": "esriSpatialRelIntersects", "maxAllowableOffset": 0.00003,
            "outFields": "FLD_ZONE,ZONE_SUBTY,SFHA_TF", "returnGeometry": "true",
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
