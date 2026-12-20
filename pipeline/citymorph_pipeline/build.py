"""Assemble the per-city data bundle consumed by the City Morph web app.

Output layout (``<out>/<slug>/``)::

    manifest.json     extent, grid, layer index, centers, assumptions, provenance
    cells.bin         float32 fields, one array per field, nx*ny each, row 0 = south
    center_dist.bin   uint16 [n_centers, nx*ny] walking meters (65535 = beyond reach)
    heightmap.bin     uint16 decimeters above manifest.heightmap.min, row 0 = south
    basemap.jpg       hillshaded terrain, north-up
    layers.json       roads, road names, water, flood, open space, nuisances, bus stops, view corridors (local m)
    buildings.json    existing footprints (local m) with heights and use
    blocks.json       street-enclosed blocks (local m)

Local coordinates are meters east/north of the extent's south-west corner.
"""

from __future__ import annotations

import json
import time
from pathlib import Path

import geopandas as gpd
import numpy as np
import pandas as pd
from PIL import Image
from rasterio.features import shapes as rasterio_shapes
from scipy.ndimage import zoom
from shapely.geometry import LineString, MultiLineString, MultiPolygon, Polygon, shape

from . import amenities, fetch, gateways, hydro, network, nuisance, overture, raster, views
from . import civic as civic_mod
from . import schools as schools_mod

# --- assumptions surfaced in the app -----------------------------------------------------
RESIDENTIAL = {"house", "detached", "residential", "apartments", "semidetached_house", "terrace",
               "dormitory", "bungalow", "duplex", "cabin", "townhouse", "static_caravan"}
NON_FLOOR = {"garage", "garages", "shed", "roof", "carport", "hut", "greenhouse", "ruins",
             "construction", "parking", "transformer_tower", "storage_tank", "silo", "kiosk",
             "bridge", "toilets", "service"}
DEFAULT_LEVELS = {"house": 1.3, "detached": 1.3, "residential": 2.0, "apartments": 2.0,
                  "dormitory": 4.0, "terrace": 2.0, "townhouse": 2.0, "commercial": 2.0,
                  "retail": 1.2, "office": 3.0, "industrial": 1.3, "warehouse": 1.2,
                  "university": 3.0, "school": 2.0, "hospital": 4.0, "church": 1.5}
# Gross floor area per resident; detached footprints in OSM include garages.
M2_PER_RESIDENT = {"detached": 110.0, "attached": 48.0, "dormitory": 28.0}
# Gross floor area per job by building type (office-dense to warehouse-sparse).
M2_PER_JOB_BY_TYPE = {"office": 28.0, "commercial": 45.0, "retail": 55.0, "industrial": 110.0,
                      "warehouse": 140.0, "university": 70.0, "school": 90.0, "hospital": 60.0,
                      "hotel": 110.0, "church": 250.0, "public": 80.0}
M2_PER_JOB = 70.0  # default for untyped non-residential buildings
NONRES_LANDUSE = ["commercial", "retail", "industrial", "education", "institutional", "railway"]
FLOOR_HEIGHT = 3.3
# Nuisance distances are capped here: buffers wider than this are not offered.
NUISANCE_REACH = 3000.0
ATTACHED = {"apartments", "terrace", "townhouse", "semidetached_house", "duplex"}
# A city whose building-based estimate differs from the 2020 Census count by more than this share,
# short or over, opens in the app with Census calibration on (manifest ``calibrateByDefault``).
CALIBRATE_THRESHOLD = 0.20
# Bundle format: 1 = walkgraph.bin only; 2 adds the vehicle layer (roadgraph.bin, manifest.roadGraph).
FORMAT_VERSION = 2


def census_shortfall(population: float, census: float | None) -> float | None:
    """Share by which ``population`` falls short of the Census count (negative when above), or None."""
    return round(1 - population / census, 3) if census and census > 0 else None


def _levels(b: pd.DataFrame) -> np.ndarray:
    def tag(name: str) -> pd.Series:  # the column may be absent, or all-integer in some cities
        return b[name].astype("string") if name in b else pd.Series(pd.NA, index=b.index, dtype="string")

    lv = pd.to_numeric(tag("building:levels").str.extract(r"([\d.]+)")[0], errors="coerce").astype(float)
    h = pd.to_numeric(tag("height").str.extract(r"([\d.]+)")[0], errors="coerce").astype(float)
    lv = lv.fillna(h / FLOOR_HEIGHT)
    default = b["building"].map(DEFAULT_LEVELS).astype(float)
    return lv.fillna(default).fillna(1.5).clip(1, 30).to_numpy()


def classify_buildings(bld: gpd.GeoDataFrame, landuse: gpd.GeoDataFrame) -> gpd.GeoDataFrame:
    b = bld[~bld["building"].isin(NON_FLOOR)].copy()
    b["footprint"] = b.area
    b = b[b["footprint"] > 12]
    b["levels"] = _levels(b)
    pts = b.geometry.representative_point()
    lu_col = landuse["landuse"] if "landuse" in landuse else pd.Series(index=landuse.index, dtype="string")
    am_col = landuse["amenity"] if "amenity" in landuse else pd.Series(index=landuse.index, dtype="string")
    res_lu = landuse[lu_col.eq("residential").fillna(False)]
    work_lu = landuse[lu_col.isin(NONRES_LANDUSE).fillna(False) |
                      am_col.isin(["university", "college", "school", "hospital"]).fillna(False)]
    in_res = pts.within(res_lu.geometry.union_all()) if len(res_lu) else pd.Series(False, index=b.index)
    in_work = pts.within(work_lu.geometry.union_all()) if len(work_lu) else pd.Series(False, index=b.index)
    # Untyped buildings: house-sized ones outside employment land are homes.
    untyped = b["building"] == "yes"
    houselike = (b["footprint"] < 350) & ~in_work
    kind = np.where(b["building"].isin(RESIDENTIAL), "res", "nonres")
    kind = np.where(untyped & (in_res | houselike), "res", kind)
    b["kind"] = kind
    b["floor"] = b["footprint"] * b["levels"]
    # ``building=residential`` is untyped housing, often house-sized: attached only when it has 3+ levels.
    attached = b["building"].isin(ATTACHED) | (b["levels"] >= 3)
    per = np.where(b["building"] == "dormitory", M2_PER_RESIDENT["dormitory"],
                   np.where(attached, M2_PER_RESIDENT["attached"], M2_PER_RESIDENT["detached"]))
    b["residents"] = np.where(b["kind"] == "res", b["floor"] / per, 0.0)
    per_job = b["building"].map(M2_PER_JOB_BY_TYPE).fillna(M2_PER_JOB)
    b["jobs"] = np.where(b["kind"] == "nonres", b["floor"] / per_job, 0.0)
    return b.reset_index(drop=True)


def _sel(gdf: gpd.GeoDataFrame, col: str, values) -> gpd.GeoDataFrame:
    if col not in gdf:
        return gdf.iloc[0:0]
    s = gdf[col]
    return gdf[s.isin(values).fillna(False)] if values is not True else gdf[s.notna()]


def build(place: str, slug: str, out_dir: Path, cache_root: Path, cell: float = 100.0,
          margins=(6000, 1500, 1500, 1500), blue_line_m: float | None = None,
          backdrop_m: float | None = None, view_direction: str | None = "W",
          meta: dict | None = None, fill_buildings: str | None = None) -> Path:
    t0 = time.time()
    cache = cache_root / slug
    cache.mkdir(parents=True, exist_ok=True)
    out = out_dir / slug
    out.mkdir(parents=True, exist_ok=True)

    fetch.configure_osmnx(cache)
    area = fetch.study_area(place, cell, margins)
    xmin, ymin, xmax, ymax = area.extent
    print(f"[build] {place}: {area.crs}, extent {(xmax - xmin) / 1000:.1f} x {(ymax - ymin) / 1000:.1f} km")

    dem, _ = fetch.fetch_dem(area, cache, 10.0)
    flood = fetch.fetch_flood(area, cache)
    osm = fetch.fetch_osm(area, cache)
    fill = None
    if fill_buildings == "overture":
        osm["buildings"], fill = overture.fill_buildings(osm["buildings"], overture.fetch_buildings(area, cache))
        print(f"[build] Overture filled {fill['added']} buildings on top of {fill['osmBuildings']} from OSM")
    elif fill_buildings:
        raise ValueError(f"unknown building fill source {fill_buildings!r}")
    G_walk = fetch.fetch_graph(area, cache, "walk")
    G_drive = fetch.fetch_graph(area, cache, "drive")

    g = raster.FineGrid(area.extent, 10.0, cell)
    n = g.nx * g.ny
    fields: dict[str, np.ndarray] = {}

    # ---- city footprint -----------------------------------------------------------------
    fields["city"] = g.agg(g.mask(area.boundary))

    # ---- terrain -------------------------------------------------------------------------
    slope = raster.slope_degrees(dem, g.res)
    tpi = raster.topographic_position(dem, g.res, 400.0)
    fields["elev"] = g.agg(dem)
    fields["slope"] = g.agg(slope)
    fields["slope_p90"] = g.agg(slope, "q", 90)
    fields["tpi"] = g.agg(tpi)

    # ---- hydrology & hazards ------------------------------------------------------------
    ww = osm["waterways"]
    big = _sel(ww, "waterway", ["river", "stream"])
    ditch = _sel(ww, "waterway", ["canal", "ditch", "drain"])
    stream_mask = g.mask(big, all_touched=True)
    lu = osm["landuse"]
    wp = osm["water_polys"]
    is_wet = wp["natural"].eq("wetland").fillna(False) if "natural" in wp else pd.Series(False, index=wp.index)
    water_polys = pd.concat([wp[~is_wet], _sel(lu, "landuse", ["reservoir", "basin"])])
    lake_mask = g.mask(water_polys)
    # Open sea and bays are coastline in OSM, not water polygons: take them from the DEM.
    sea = dem <= 0.3
    if sea.mean() > 0.002:
        print(f"[build] sea/bay from DEM: {sea.mean():.1%} of the extent")
        lake_mask |= sea
    wet_mask = g.mask(wp[is_wet])
    for name, m in (("stream", stream_mask), ("lake", lake_mask | wet_mask)):
        d = g.distance(m)
        fields[f"d_{name}_min"] = g.agg(d, "min")
        fields[f"d_{name}_max"] = g.agg(d, "max")
    fields["ditch"] = g.agg(g.mask(ditch, all_touched=True))
    fields["water"] = g.agg(lake_mask)

    fl = np.zeros((g.h, g.w), np.float32)
    if len(flood):  # overlapping polygons: paint the most hazardous class last
        for c in (1, 2, 3):
            fl[g.mask(flood[flood["flood_class"] == c])] = c
    fields["flood_fw"] = g.agg(fl == 3)
    fields["flood_100"] = g.agg(fl == 2)
    fields["flood_500"] = g.agg(fl == 1)
    d100 = g.distance(fl >= 2)
    fields["d_flood_min"] = g.agg(d100, "min")
    fields["d_flood_max"] = g.agg(d100, "max")
    # Where FEMA has not mapped (Zone D, or no polygon of any kind), estimate the floodplain from
    # the terrain: low ground close to a stream (HAND, see hydro.py). Kept apart from the FEMA
    # fields so the app can label it as an estimate.
    mapped = g.mask(flood) if len(flood) else np.zeros((g.h, g.w), bool)
    fields["fema_cov"] = g.agg(mapped)
    hand, est = hydro.flood_estimate(dem, stream_mask, g.res, ~mapped, water=lake_mask)
    fields["hand"] = g.agg(hand)
    fields["flood_est"] = g.agg(est)
    print(f"[build] FEMA maps {mapped.mean():.0%} of the extent; terrain-estimated floodplain "
          f"{est.mean():.1%} of the extent ({est.sum() / max((~mapped).sum(), 1):.1%} of the unmapped)")

    # ---- land use ------------------------------------------------------------------------
    open_space = pd.concat([
        _sel(lu, "boundary", ["protected_area", "national_park"]),
        _sel(lu, "leisure", ["park", "nature_reserve", "golf_course", "common", "garden"]),
        _sel(lu, "landuse", ["recreation_ground", "meadow", "forest", "cemetery", "grass"]),
    ])
    parks = pd.concat([_sel(lu, "leisure", ["park", "common", "garden", "playground"]),
                       _sel(lu, "landuse", ["recreation_ground"])])
    fields["open"] = g.agg(g.mask(open_space) & ~lake_mask)
    fields["park"] = g.agg(g.mask(parks))
    fields["parking"] = g.agg(g.mask(_sel(lu, "amenity", ["parking"])))
    # Hospitals and schools have their own fields below: a hospital is not a campus to intensify.
    campus = g.mask(pd.concat([_sel(lu, "amenity", ["university", "college"]),
                               _sel(lu, "landuse", ["education", "institutional"])]))
    fields["campus"] = g.agg(campus)
    fields["lu_res"] = g.agg(g.mask(_sel(lu, "landuse", ["residential"])))
    fields["lu_com"] = g.agg(g.mask(_sel(lu, "landuse", ["commercial", "retail"])))
    fields["lu_ind"] = g.agg(g.mask(_sel(lu, "landuse", ["industrial", "railway"])))
    fields["farm"] = g.agg(g.mask(_sel(lu, "landuse", ["farmland"])))

    # ---- wildfire, aviation noise and nuisances ------------------------------------------
    fire = fetch.fetch_wildfire(area, cache, g.res)
    fields["fire_bp"] = g.agg(fire["bp"])  # relative indices: see fetch.WRC_EXPORT
    fields["fire_rps"] = g.agg(fire["rps"])
    fields["fire_direct"] = g.agg(fire["zone"] == fetch.FIRE_DIRECT)
    fields["fire_wild"] = g.agg(fire["zone"] == fetch.FIRE_TRANSMISSION)
    del fire
    # Typical (median) aviation noise band in the cell, as the band's lower bound in dB.
    fields["noise_av"] = g.agg(fetch.fetch_aviation_noise(area, cache, g.res), "q", 50, method="lower")
    nz = nuisance.classify(osm["nuisances"], lu)
    for c in nuisance.CATEGORIES:
        d = np.minimum(g.distance(g.mask(nz[c])), NUISANCE_REACH)
        fields[f"d_{c}_min"] = g.agg(d, "min")
        fields[f"d_{c}_max"] = g.agg(d, "max")
    print("[build] nuisances: " + ", ".join(f"{c} {len(nz[c])}" for c in nuisance.CATEGORIES))
    # Quasi-nuisances (hospitals, fire and police stations) and school grounds.
    svc = osm["services"]
    qz = nuisance.classify_quasi(svc)
    for c in nuisance.QUASI:
        d = np.minimum(g.distance(g.mask(qz[c])), NUISANCE_REACH)
        fields[f"d_{c}_min"] = g.agg(d, "min")
        fields[f"d_{c}_max"] = g.agg(d, "max")
    facility = g.mask(pd.concat([qz[c] for c in ("hospital", "fire_station", "police")], ignore_index=True))
    fields["facility"] = g.agg(facility)
    school_grounds, schools = schools_mod.classify_schools(svc, lu)
    fields["school"] = g.agg(g.mask(school_grounds))
    # Civic and institutional land (civic.py): schools, universities, hospitals, civic and municipal sites.
    # It is never below the campus, school and facility masks above, which it takes over from.
    civic_sites = civic_mod.classify_civic(fetch.fetch_civic(area, cache))
    fields.update(civic_mod.civic_fields(g, civic_sites))
    fields["civic"] = civic_mod.merge_existing(fields["civic"], fields["campus"], fields["school"], fields["facility"])
    print("[build] quasi: " + ", ".join(f"{c} {len(qz[c])}" for c in nuisance.QUASI) + f"; schools {len(schools)}")

    # ---- buildings ------------------------------------------------------------------------
    bld = classify_buildings(osm["buildings"], lu)
    fields["bldg_cov"] = g.agg(g.mask(bld))
    pts = bld.geometry.representative_point()
    col = ((pts.x - xmin) // cell).astype(int).to_numpy()
    row = ((pts.y - ymin) // cell).astype(int).to_numpy()
    ok = (col >= 0) & (col < g.nx) & (row >= 0) & (row < g.ny)
    idx = row[ok] * g.nx + col[ok]
    for name, vals in (("floor_res", bld["floor"].where(bld["kind"] == "res", 0)),
                       ("floor_nonres", bld["floor"].where(bld["kind"] == "nonres", 0)),
                       ("pop0", bld["residents"]), ("jobs0", bld["jobs"]),
                       ("bldg_h_sum", bld["levels"] * FLOOR_HEIGHT * bld["footprint"]),
                       ("bldg_fp", bld["footprint"])):
        a = np.zeros(n, np.float32)
        np.add.at(a, idx, vals.to_numpy()[ok].astype(np.float32))
        fields[name] = a
    fields["bldg_h"] = np.where(fields["bldg_fp"] > 0, fields["bldg_h_sum"] / np.maximum(fields["bldg_fp"], 1), 0)
    del fields["bldg_h_sum"], fields["bldg_fp"]

    # ---- street network (OSMnx + city2graph) ---------------------------------------------
    roads = network.road_layers(G_drive, G_walk)
    fields["int_density"], fields["deadend"] = network.connectivity(G_drive, g)
    road_area = roads[roads["cls"] != "path"].copy()
    width = road_area["cls"].map({"arterial": 22, "collector": 15, "local": 11}).astype(float)
    road_area["geometry"] = road_area.geometry.buffer(width / 2, cap_style=2)
    fields["road"] = g.agg(g.mask(road_area))

    edges = network.walk_edges(G_walk)
    active = np.nonzero(fields["city"] > 0.05)[0]
    cell_pts = network.cell_points(g, active, area.crs)
    centers = network.detect_centers(osm["pois"], g, area.boundary)
    print(f"[build] {len(centers)} candidate centers; routing to {len(active)} cells via city2graph")
    t = time.time()
    dist_active = network.cost_matrix(edges, centers.geometry, cell_pts, threshold=2400.0)
    center_dist = np.full((len(centers), n), network.UNREACHABLE, np.uint16)
    center_dist[:, active] = dist_active
    stops = osm["bus_stops"]
    d_bus = np.full(n, network.UNREACHABLE, np.float32)
    if len(stops):
        m = network.cost_matrix(edges, cell_pts, stops.geometry, threshold=1600.0, k=1)
        d_bus[active] = m.min(axis=1)
    fields["d_bus"] = d_bus
    print(f"[build] network costs in {time.time() - t:.0f}s")

    # POI intensity for each cell (reused for center ranking and commercial potential).
    pp = osm["pois"].geometry.representative_point()
    pc = ((pp.x - xmin) // cell).astype(int).to_numpy()
    pr = ((pp.y - ymin) // cell).astype(int).to_numpy()
    pok = (pc >= 0) & (pc < g.nx) & (pr >= 0) & (pr < g.ny)
    poi = np.zeros(n, np.float32)
    np.add.at(poi, pr[pok] * g.nx + pc[pok], 1)
    fields["poi"] = poi
    # Everyday amenities by function (grocery, pharmacy, clinic, library, food, culture) for the 15-minute city overlay.
    fields.update(amenities.cell_counts(osm["pois"], (xmin, ymin), cell, g.nx, g.ny))
    print("[build] amenities: " + ", ".join(f"{k[3:]} {int(fields[k].sum())}" for k in amenities.KINDS))

    # Walking network for in-browser routing from arbitrary sites (terrain-sited centers).
    wg = network.walk_graph_csr(G_walk, (xmin, ymin))
    Xc, Yc = g.cell_centers()
    cell_node, snap = network.snap_cells(wg["xy"], Xc, Yc, active, (xmin, ymin))
    rg = network.road_graph_csr(G_drive, G_walk, (xmin, ymin))
    print(f"[build] vehicle layer: {len(rg['offsets']) - 1} nodes, {len(rg['targets']) // 2} roads, "
          f"{int((rg['walk_node'] >= 0).sum())} joined to the walk graph")
    fields["snap"] = snap
    street_names, street_ids = network.nearest_street(G_drive, cell_pts)
    road_names = network.road_names(roads, origin=(xmin, ymin))
    gw = gateways.compute_gateways(fetch.fetch_gateway_sources(area, cache), area.extent,
                                   gateways.center_of(area.boundary), area.boundary.geometry.union_all())
    print(f"[build] {len(road_names)} named road runs; {len(gw)} gateways: "
          + ", ".join(f"{x['name']} ({x['kind']}, {x['distanceKm']} km)" for x in gw[:6]))
    sid = np.full(n, -1, np.float32)
    sid[active] = street_ids
    fields["street"] = sid

    # ---- views -----------------------------------------------------------------------------
    blue_line = blue_line_m
    city_z = float(np.median(dem[g.mask(area.boundary)]))
    relief = float(np.percentile(dem, 99.5)) - city_z
    if view_direction and (backdrop_m or relief > 120):
        face_z = backdrop_m if backdrop_m else city_z + 0.6 * relief
        targets = views.backdrop_targets(dem, g, area.boundary, face_z, step=300.0, direction=view_direction)
    else:  # no mountain backdrop worth protecting
        view_direction, face_z = None, city_z
        targets = np.zeros((0, 3))
    vdir = view_direction or "W"
    pk = parks.copy()
    pk["a"] = pk.area
    pk = pk[(pk["a"] > 15_000) & pk.geometry.representative_point().within(area.boundary.geometry.union_all())]
    vp_parks = np.c_[pk.geometry.representative_point().x, pk.geometry.representative_point().y]
    X, Y = g.cell_centers()
    score = np.zeros(n, np.float32)
    score[active] = views.view_scores(dem, g, X[active], Y[active], targets, direction=vdir)
    fields["view_score"] = score
    # Designated viewpoints: public parks with real mountain views, max 40, spread out.
    vp_score = (views.view_scores(dem, g, vp_parks[:, 0], vp_parks[:, 1], targets, direction=vdir)
                if len(vp_parks) and len(targets) else np.zeros(len(vp_parks)))
    order = np.argsort(-vp_score)
    chosen: list[int] = []
    for i in order:
        if vp_score[i] < 0.35 or len(chosen) >= 40:
            break
        if all(np.hypot(*(vp_parks[i] - vp_parks[j])) > 600 for j in chosen):
            chosen.append(i)
    viewpoints = vp_parks[chosen] if chosen else np.zeros((0, 2))
    caps, open_pairs = views.corridor_caps(dem, g, viewpoints, targets, direction=vdir)
    fields["view_cap"] = np.minimum(caps, 999).astype(np.float32)
    print(f"[build] {len(targets)} backdrop targets at {face_z:.0f} m, {len(viewpoints)} viewpoints, "
          f"{len(open_pairs)} protected sightlines")

    # ---- write cells.bin -----------------------------------------------------------------
    names = list(fields)
    with open(out / "cells.bin", "wb") as fh:
        for k in names:
            fh.write(np.ascontiguousarray(fields[k], dtype="<f4").tobytes())
    center_dist.astype("<u2").tofile(out / "center_dist.bin")
    with open(out / "walkgraph.bin", "wb") as fh:
        for arr, dt in ((wg["xy"], "<f4"), (wg["offsets"], "<u4"), (wg["targets"], "<u4"),
                        (wg["lengths"], "<f4"), (cell_node, "<i4"), (wg["cls"], "u1")):
            fh.write(np.ascontiguousarray(arr, dtype=dt).tobytes())
    with open(out / "roadgraph.bin", "wb") as fh:
        for arr, dt in ((rg["xy"], "<f4"), (rg["offsets"], "<u4"), (rg["targets"], "<u4"),
                        (rg["walk_node"], "<i4"), (rg["cls"], "u1")):
            fh.write(np.ascontiguousarray(arr, dtype=dt).tobytes())

    # ---- terrain products -----------------------------------------------------------------
    hm_res = 30.0
    f = g.res / hm_res
    hm = np.flipud(zoom(dem, f, order=1)).astype(np.float32)
    hmin = float(np.floor(hm.min()))
    np.round((hm - hmin) * 10).clip(0, 65535).astype("<u2").tofile(out / "heightmap.bin")
    _basemap(dem, g, out / "basemap.jpg", sea=sea)

    # ---- vector layers -----------------------------------------------------------------------
    def local_line(geom):
        lines = geom.geoms if isinstance(geom, MultiLineString) else [geom]
        return [np.round(np.asarray(ln.coords)[:, :2] - [xmin, ymin], 1).ravel().tolist() for ln in lines]

    def local_poly(geom, tol=3.0):
        geom = geom.simplify(tol)
        polys = geom.geoms if isinstance(geom, MultiPolygon) else [geom] if isinstance(geom, Polygon) else []
        return [[np.round(np.asarray(p.exterior.coords)[:, :2] - [xmin, ymin], 1).ravel().tolist()]
                + [np.round(np.asarray(r.coords)[:, :2] - [xmin, ymin], 1).ravel().tolist() for r in p.interiors]
                for p in polys if p.area > 50]

    est_polys = gpd.GeoDataFrame(geometry=[shape(s) for s, v in rasterio_shapes(
        est.astype("uint8"), mask=est, transform=g.transform) if v == 1], crs=area.crs)
    if len(est_polys):
        est_polys = est_polys.dissolve().explode(index_parts=False).reset_index(drop=True)
    ext_poly = area.extent_gdf.geometry.iloc[0]
    clip = lambda gdf: gdf.clip(ext_poly) if len(gdf) else gdf  # noqa: E731
    layers = {
        "boundary": sum((local_poly(gm, 5) for gm in area.boundary.geometry), []),
        "roads": {c: sum((local_line(gm) for gm in clip(roads[roads["cls"] == c]).geometry
                          if isinstance(gm, (LineString, MultiLineString))), [])
                  for c in ("arterial", "collector", "local", "path")},
        "streams": sum((local_line(gm) for gm in clip(big).geometry
                        if isinstance(gm, (LineString, MultiLineString))), []),
        "ditches": sum((local_line(gm) for gm in clip(ditch).geometry
                        if isinstance(gm, (LineString, MultiLineString))), []),
        "lakes": sum((local_poly(gm) for gm in clip(water_polys).geometry), []),
        # Classes 1-3 are FEMA zones; "4" is the terrain-derived estimate where FEMA is unmapped.
        "flood": {**({str(c): sum((local_poly(gm, 4) for gm in
                                   clip(flood[flood["flood_class"] == c].dissolve()).geometry), [])
                      for c in (1, 2, 3)} if len(flood) else {}),
                  **({"4": sum((local_poly(gm, 6) for gm in clip(est_polys).geometry), [])} if len(est_polys) else {})},
        "open": sum((local_poly(gm, 4) for gm in clip(open_space.dissolve()).geometry), []),
        "nuisances": {c: sum((local_poly(gm, 5) for gm in clip(nz[c].dissolve()).geometry), [])
                      for c in nuisance.CATEGORIES if len(nz[c])},
        "quasi": {c: sum((local_poly(gm, 3) for gm in clip(qz[c].dissolve()).geometry), [])
                  for c in nuisance.QUASI if len(qz[c])},
        "schools": sum((local_poly(gm, 3) for gm in clip(school_grounds.dissolve()).geometry), [])
        if len(school_grounds) else [],
        "busStops": np.round(np.c_[stops.geometry.x - xmin, stops.geometry.y - ymin], 1).ravel().tolist()
        if len(stops) else [],
        "roadNames": road_names,
        "viewpoints": np.round(viewpoints - [xmin, ymin], 1).tolist(),
        "viewTargets": np.round(targets - [xmin, ymin, 0], 1).tolist(),
        "sightlines": open_pairs,
    }
    (out / "layers.json").write_text(json.dumps(layers, separators=(",", ":")))

    bl = bld.copy()
    bl["geometry"] = bl.geometry.simplify(0.75)
    kinds = {"res": 0, "nonres": 1}
    coords, starts, heights, kind = [], [], [], []
    for geom, lv, k in zip(bl.geometry, bl["levels"], bl["kind"], strict=True):
        p = max(geom.geoms, key=lambda q: q.area) if isinstance(geom, MultiPolygon) else geom
        if not isinstance(p, Polygon):
            continue
        ring = np.round(np.asarray(p.exterior.coords)[:-1, :2] - [xmin, ymin], 1)
        if len(ring) < 3:
            continue
        starts.append(len(coords) // 2)
        coords.extend(ring.ravel().tolist())
        heights.append(round(float(lv) * FLOOR_HEIGHT, 1))
        kind.append(kinds[k])
    (out / "buildings.json").write_text(json.dumps(
        {"coords": coords, "starts": starts, "heights": heights, "kind": kind}, separators=(",", ":")))

    blk = network.blocks(roads, area.boundary)
    (out / "blocks.json").write_text(json.dumps(
        [local_poly(gm, 2)[0][0] for gm in blk.geometry if local_poly(gm, 2)], separators=(",", ":")))

    # ---- manifest ---------------------------------------------------------------------------
    population = round(float(fields["pop0"][fields["city"] > 0.5].sum()))
    shortfall = census_shortfall(population, (meta or {}).get("census2020"))
    manifest = {
        "formatVersion": FORMAT_VERSION,
        "name": place.split(",")[0], "place": place, "slug": slug, "crs": area.crs,
        "extent": list(area.extent), "cellSize": cell, "nx": g.nx, "ny": g.ny,
        "fields": names,
        "walkGraph": {"nodes": int(len(wg["offsets"]) - 1), "arcs": int(len(wg["targets"])), "cls": True},
        "roadGraph": {"nodes": int(len(rg["offsets"]) - 1), "arcs": int(len(rg["targets"]))},
        "streetNames": street_names,
        "gateways": gw,
        "heightmap": {"w": int(hm.shape[1]), "h": int(hm.shape[0]), "res": hm_res, "min": hmin,
                      "scale": 0.1},
        "centers": [{"name": nm, "x": round(p.x - xmin, 1), "y": round(p.y - ymin, 1),
                     "activity": round(float(a), 1)}
                    for nm, p, a in zip(centers["name"], centers.geometry, centers["activity"], strict=True)],
        "blueLine": blue_line,
        "backdropElevation": round(float(face_z), 1),
        "viewDirection": view_direction,
        "viewTargets": len(targets),
        "hazards": {
            "floodEstimate": {"method": "HAND", "maxHeightM": hydro.HAND_FLOOD_M, "reachM": hydro.HAND_REACH_M,
                              "note": "Where FEMA has not mapped (Zone D or no coverage), low ground near an OSM "
                                      "river or stream is flagged from the 10 m DEM. A screening estimate, "
                                      "not a regulatory zone."},
            "fireZones": {str(k): v for k, v in fetch.FIRE_ZONES.items()},
            "fireNote": "Wildfire values are relative indices: the image service rescales the "
                        "published rasters for display.",
            "noiseBands": sorted(fetch.NOISE_BANDS.values()),
            "noiseNote": "Aviation noise is a 24-hour equivalent level (LAeq) for 2020; each cell "
                         "holds the lower bound of its median band, 0 below 45 dB.",
            "nuisanceReach": NUISANCE_REACH,
            "nuisances": {c: {"label": nuisance.LABELS[c], "count": len(nz[c]),
                              "names": sorted({str(x) for x in nz[c].get("name", pd.Series(dtype=str)).dropna()})[:20]}
                          for c in nuisance.CATEGORIES},
            "quasiNuisances": {c: {"label": nuisance.QUASI_LABELS[c], "count": len(qz[c]),
                                   "names": sorted({str(x) for x in qz[c].get("name", pd.Series(dtype=str)).dropna()})[:20]}
                               for c in nuisance.QUASI},
        },
        "amenities": {k[3:]: int(fields[k].sum()) for k in amenities.KINDS},
        "civic": civic_mod.summary(civic_sites),
        "schools": {"count": len(schools),
                    "names": sorted({str(x) for x in schools["name"].dropna()})[:30]},
        **(meta or {}),
        **({"buildingFill": fill} if fill else {}),
        **({"censusShortfall": shortfall, "calibrateByDefault": abs(shortfall) > CALIBRATE_THRESHOLD}
           if shortfall is not None else {}),
        "assumptions": {"m2PerResident": M2_PER_RESIDENT, "m2PerJob": M2_PER_JOB_BY_TYPE, "floorHeight": FLOOR_HEIGHT,
                        "baselineNote": "Population and jobs are estimated from OSM building footprints "
                                        + ("(gaps filled from Overture Maps) " if fill else "")
                                        + "and levels, not Census counts."},
        "baseline": {"population": population,
                     "jobs": round(float(fields["jobs0"][fields["city"] > 0.5].sum())),
                     "buildings": len(heights)},
        "sources": ["OpenStreetMap contributors (ODbL) via OSMnx",
                    *([f"Overture Maps Foundation buildings, release {fill['release']}: "
                       + ", ".join(fill["datasets"])] if fill and fill["added"] else []),
                    "USGS 3DEP 1/3 arc-second DEM",
                    "FEMA National Flood Hazard Layer (terrain-derived estimate, HAND, where unmapped)",
                    "USDA Forest Service Wildfire Risk to Communities (2024)",
                    "U.S. DOT National Transportation Noise Map (2020 aviation)",
                    "city2graph network_cost_matrix"],
        "built": time.strftime("%Y-%m-%d"),
    }
    (out / "manifest.json").write_text(json.dumps(manifest, indent=1))
    print(f"[build] wrote {out} in {time.time() - t0:.0f}s; baseline {manifest['baseline']}")
    return out


def _basemap(dem: np.ndarray, g: raster.FineGrid, path: Path, width: int = 2048,
             sea: np.ndarray | None = None) -> None:
    hs = raster.hillshade(dem, g.res)
    z = (dem - np.percentile(dem, 1)) / max(np.percentile(dem, 99.5) - np.percentile(dem, 1), 1)
    z = np.clip(z, 0, 1)
    # Muted hypsometric tint: dry plains -> foothill green -> rock.
    stops = np.array([[0.00, 226, 222, 205], [0.25, 214, 214, 190], [0.5, 182, 190, 160],
                      [0.75, 150, 160, 138], [1.0, 176, 170, 160]])
    rgb = np.stack([np.interp(z, stops[:, 0], stops[:, i]) for i in (1, 2, 3)], axis=-1)
    shade = 0.55 + 0.6 * hs[..., None]
    img = np.clip(rgb * shade, 0, 255)
    if sea is not None and sea.any():  # open sea and bays: flat water, no hillshade
        img[sea] = (166, 196, 222)
    img = img.astype(np.uint8)
    im = Image.fromarray(img)
    im = im.resize((width, int(width * g.h / g.w)), Image.LANCZOS)
    im.save(path, quality=86)
