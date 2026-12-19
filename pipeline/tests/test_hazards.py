"""Tests for the hazard and nuisance inputs (run from the repo root: PYTHONPATH=pipeline pytest pipeline)."""

import geopandas as gpd
import numpy as np
import pytest
from shapely.geometry import LineString, box

from citymorph_pipeline import fetch, nuisance, raster
from citymorph_pipeline import schools as schools_mod

CRS = "EPSG:32613"


def frame(rows):
    """GeoDataFrame from dicts of OSM tags plus 'geometry', with every tag as a string column."""
    gdf = gpd.GeoDataFrame(rows, geometry="geometry", crs=CRS)
    for c in gdf.columns:
        if c != "geometry":
            gdf[c] = gdf[c].astype("string")
    return gdf


def test_noise_tiles_decode_to_band_lower_bounds():
    rgba = np.zeros((2, 5, 4), np.uint8)
    rgba[0, 0] = (255, 193, 7, 255)  # 45.0 - 49.9
    rgba[0, 1] = (255, 51, 153, 255)  # 60.0 - 69.9
    rgba[0, 2] = (0, 0, 255, 255)  # > 90
    rgba[0, 3] = (12, 34, 56, 255)  # not in the legend
    rgba[0, 4] = (255, 0, 0, 0)  # transparent: quiet
    bands, unknown = fetch.decode_noise(rgba)
    assert bands[0].tolist() == [45, 60, 90, 0, 0]
    assert bands[1].tolist() == [0] * 5
    assert unknown == 1
    assert sorted(fetch.NOISE_BANDS.values()) == [45, 50, 55, 60, 70, 80, 90]


def test_fire_zone_codes_match_the_service_legend():
    assert fetch.FIRE_ZONES[fetch.FIRE_DIRECT] == "Direct exposure"
    assert fetch.FIRE_ZONES[fetch.FIRE_TRANSMISSION] == "Wildfire transmission zone"
    assert fetch.FIRE_ZONES[0] == "Minimal exposure"


def test_median_band_never_falls_between_bands():
    g = raster.FineGrid((0, 0, 100, 100), 10.0, 100.0)
    a = np.zeros((10, 10), np.uint8)
    a[:, 5:] = 60  # half quiet, half 60 dB
    assert g.agg(a, "q", 50, method="lower").tolist() == [0.0]
    a[:, 4] = 60
    assert g.agg(a, "q", 50, method="lower").tolist() == [60.0]


def test_nuisance_filters():
    big = box(0, 0, 300, 300)  # 9 ha
    small = box(0, 0, 40, 40)  # 0.16 ha
    nz = frame([
        {"aeroway": "aerodrome", "name": "Regional", "geometry": box(0, 0, 2000, 400)},
        {"aeroway": "runway", "geometry": LineString([(100, 200), (1600, 200)])},
        {"aeroway": "aerodrome", "name": "Heliport", "geometry": box(5000, 0, 5100, 100)},
        {"aeroway": "runway", "geometry": box(5010, 40, 5090, 60)},  # 80 m pad
        {"power": "plant", "plant:source": "gas", "name": "Gas", "geometry": big},
        {"power": "plant", "plant:source": "solar", "name": "Solar", "geometry": big},
        {"power": "plant", "plant:source": "solar;battery", "name": "Solar+", "geometry": big},
        {"power": "plant", "plant:source": "gas;solar", "name": "Hybrid", "geometry": big},
        {"power": "plant", "location": "roof", "name": "Roof", "geometry": big},
        {"power": "plant", "name": "Unknown big", "geometry": big},
        {"power": "plant", "name": "Unknown small", "geometry": small},
        {"man_made": "wastewater_plant", "name": "Plant", "geometry": big},
        {"man_made": "wastewater_plant", "name": "Lift station", "geometry": small},
        {"industrial": "port", "name": "Port", "geometry": big},
        {"landuse": "landfill", "name": "Dump", "geometry": big},
        {"man_made": "works", "name": "Mill", "geometry": big},
    ])
    landuse = frame([{"landuse": "industrial", "geometry": big}, {"landuse": "residential", "geometry": big}])
    out = nuisance.classify(nz, landuse)
    names = {c: sorted(out[c]["name"].dropna()) if "name" in out[c] else [] for c in nuisance.CATEGORIES}
    assert names["airport"] == ["Regional"]
    assert names["power"] == ["Gas", "Hybrid", "Unknown big"]
    assert names["wastewater"] == ["Plant"]
    assert names["port"] == ["Port"]
    assert names["landfill"] == ["Dump"]
    assert len(out["industry"]) == 2  # industrial land use + man_made=works


def test_no_nuisances_gives_empty_layers():
    empty = gpd.GeoDataFrame(geometry=[], crs=CRS)
    out = nuisance.classify(empty, frame([{"landuse": "residential", "geometry": box(0, 0, 10, 10)}]))
    assert set(out) == set(nuisance.CATEGORIES)
    assert all(len(g) == 0 for g in out.values())


def test_quasi_nuisances_classify_hospitals_stations_and_helipads():
    from shapely.geometry import Point

    svc = frame([
        {"amenity": "hospital", "name": "General", "geometry": box(0, 0, 200, 200)},
        {"amenity": "hospital", "name": "General (node)", "geometry": Point(100, 100)},  # inside the polygon
        {"healthcare": "hospital", "name": "Tagged", "geometry": Point(1000, 0)},
        {"amenity": "clinic", "healthcare": "hospital", "name": "Walk-in", "geometry": Point(2000, 0)},
        {"amenity": "doctors", "name": "Dr", "geometry": Point(2100, 0)},
        {"amenity": "fire_station", "name": "Station 1", "geometry": Point(3000, 0)},
        {"amenity": "police", "name": "Precinct", "geometry": box(4000, 0, 4060, 40)},
        {"aeroway": "helipad", "geometry": Point(150, 150)},  # on hospital grounds
        {"aeroway": "helipad", "geometry": Point(9000, 9000)},  # a private pad elsewhere
        {"amenity": "school", "name": "Not this", "geometry": box(6000, 0, 6100, 100)},
    ])
    out = nuisance.classify_quasi(svc)
    assert set(out) == set(nuisance.QUASI)
    assert sorted(out["hospital"]["name"].dropna()) == ["General", "Tagged"]
    assert len(out["hospital"]) == 2  # the point inside the polygon is the same hospital
    assert len(out["fire_station"]) == 1 and len(out["police"]) == 1
    assert len(out["helipad"]) == 1
    # A point gets a 30 m footprint (a disk of radius 30 m).
    pt = out["fire_station"].geometry.iloc[0]
    assert pt.area == pytest.approx(3.14159 * 30**2, rel=0.02)
    assert pt.contains(Point(3025, 0)) and not pt.contains(Point(3040, 0))


def test_quasi_nuisances_empty():
    out = nuisance.classify_quasi(gpd.GeoDataFrame(geometry=[], crs=CRS))
    assert set(out) == set(nuisance.QUASI) and all(len(g) == 0 for g in out.values())


def test_school_grounds_merge_points_polygons_and_skip_universities():
    from shapely.geometry import Point

    svc = frame([
        {"amenity": "school", "name": "Elm Elementary School", "geometry": Point(0, 0)},
        {"amenity": "school", "name": "Valley High School", "geometry": Point(2000, 0)},
        {"amenity": "school", "name": "Oak Middle", "isced:level": "2", "geometry": box(4000, 0, 4200, 200)},
        {"amenity": "school", "name": "Oak Middle (node)", "geometry": Point(4100, 100)},  # same school
        {"amenity": "kindergarten", "name": "Tots", "geometry": Point(6000, 0)},
        {"amenity": "college", "name": "State College", "geometry": box(8000, 0, 8400, 400)},  # on a university
        {"amenity": "college", "name": "Community College", "geometry": box(10000, 0, 10300, 300)},
        {"amenity": "hospital", "geometry": Point(12000, 0)},
    ])
    lu = frame([
        {"amenity": "university", "name": "State U", "geometry": box(7900, -100, 8600, 600)},
        {"landuse": "education", "geometry": box(2000 - 300, -300, 2000 + 300, 300)},  # holds the high school
        {"landuse": "education", "geometry": box(7900, -100, 8600, 600)},  # the university's own
        {"landuse": "education", "geometry": box(20000, 0, 20500, 500)},  # no school inside
    ])
    grounds, schools = schools_mod.classify_schools(svc, lu)
    assert sorted(schools["name"]) == ["Community College", "Elm Elementary School", "Oak Middle", "Tots",
                                       "Valley High School"]
    areas = {n: g.area for n, g in zip(schools["name"], schools.geometry, strict=True)}
    assert areas["Elm Elementary School"] == pytest.approx(20_000, rel=0.02)  # about 2 ha
    assert areas["Valley High School"] == pytest.approx(100_000, rel=0.02)  # about 10 ha
    assert areas["Oak Middle"] == pytest.approx(200 * 200)  # mapped polygon kept as drawn
    union = grounds.geometry.union_all()
    assert union.contains(Point(2000, 250))  # the education parcel around the high school
    assert not union.intersects(Point(8200, 200))  # university land is not school grounds
    assert not union.intersects(Point(20250, 250))  # an education parcel with no school
    assert not union.intersects(Point(12000, 0))


def test_school_site_kinds():
    assert schools_mod.site_kind("school", "Foo", "1;2") == "middle"
    assert schools_mod.site_kind("school", "Foo", "1") == "elementary"
    assert schools_mod.site_kind("school", "Foo", "3") == "high"
    assert schools_mod.site_kind("school", "Boulder High School", None) == "high"
    assert schools_mod.site_kind("school", "Whittier Elementary", None) == "elementary"
    assert schools_mod.site_kind("kindergarten", None, None) == "kindergarten"
    assert schools_mod.site_kind("school", None, None) == "other"


def test_walk_graph_edges_carry_a_street_class():
    import networkx as nx
    import osmnx as ox

    from citymorph_pipeline import network

    assert [network.edge_class(h) for h in ("primary", "secondary", "tertiary", "residential", "service",
                                           "footway", "path", None)] == [3, 2, 2, 1, 0, 0, 0, 0]
    assert network.edge_class(["residential", "secondary"]) == 2
    G = nx.MultiDiGraph(crs="EPSG:4326")
    for k, (x, y) in enumerate([(0, 0), (1, 0), (2, 0), (3, 0)]):
        G.add_node(k, x=float(x), y=float(y))
    for u, v, hw, ln in ((0, 1, "primary", 100.0), (1, 2, "residential", 50.0), (2, 3, "footway", 20.0),
                         (1, 2, "tertiary", 80.0)):
        G.add_edge(u, v, highway=hw, length=ln, osmid=u * 10 + v)
        G.add_edge(v, u, highway=hw, length=ln, osmid=u * 10 + v)
    wg = network.walk_graph_csr(G, (0.0, 0.0))
    assert len(wg["cls"]) == len(wg["targets"]) == 6 and wg["cls"].dtype == np.uint8
    by_pair = {(a, int(b)): int(c) for a in range(4) for b, c in zip(
        wg["targets"][wg["offsets"][a]:wg["offsets"][a + 1]], wg["cls"][wg["offsets"][a]:wg["offsets"][a + 1]], strict=True)}
    assert by_pair[(0, 1)] == 3 and by_pair[(1, 0)] == 3
    assert by_pair[(1, 2)] == 1  # parallel edges keep the shortest one's class
    assert by_pair[(2, 3)] == 0
    assert ox is not None


def test_flood_classes_cover_every_zone_flavor():
    sub = [None, "FLOODWAY", "0.2 PCT ANNUAL CHANCE FLOOD HAZARD", "AREA WITH REDUCED FLOOD RISK DUE TO LEVEE",
           "1 PCT DEPTH LESS THAN 1 FOOT", "AREA OF MINIMAL FLOOD HAZARD", None]
    sfha = ["T", "T", "F", "F", "F", "F", "F"]
    # SFHA zones (AE, A, AH, AO) have no subtype; the floodway wins over the SFHA flag; Zone D (no
    # subtype, not SFHA) is "unmapped" and is not fetched, but would classify as minimal.
    assert fetch.classify_flood(sub, sfha).tolist() == [2, 3, 1, 1, 2, 0, 0]


def test_unmapped_ground_is_every_pixel_no_nfhl_polygon_covers():
    g = raster.FineGrid((0, 0, 1000, 1000), 10.0, 100.0)
    polys = gpd.GeoDataFrame({"flood_class": [0, 1]}, crs=CRS,
                             geometry=[box(0, 0, 500, 1000), box(600, 0, 700, 1000)])
    mapped = g.mask(polys)
    assert mapped.mean() == pytest.approx(0.6)
    assert g.agg(mapped).reshape(10, 10)[:, :5].min() == 1.0


def synthetic_valley(h=100, w=100, res=10.0):
    """A V-shaped valley (north-south axis at x = 500 m) with 6 % side slopes, on a 100 m ridge-free
    plain, plus a stream pixel column along the axis."""
    x = (np.arange(w) + 0.5) * res
    dem = np.tile(100.0 + 0.06 * np.abs(x - 500.0), (h, 1)).astype(np.float32)
    stream = np.zeros((h, w), bool)
    stream[:, w // 2 - 1:w // 2 + 1] = True
    return dem, stream, res


def test_hand_is_height_above_the_nearest_stream():
    from citymorph_pipeline import hydro

    dem, stream, res = synthetic_valley()
    h, dist = hydro.hand(dem, stream, res)
    assert h[50, 50] == pytest.approx(0.0, abs=0.1)  # on the stream
    assert h[50, 70] == pytest.approx(0.06 * 200, abs=0.4)  # 200 m east of the axis
    assert dist[50, 70] == pytest.approx(200 - res, abs=res)
    # beyond the reach the value is the cap
    assert h[50, 5] == hydro.HAND_CAP_M
    # no drainage at all: no estimate anywhere
    h0, _ = hydro.hand(dem, np.zeros_like(stream), res)
    assert (h0 == hydro.HAND_CAP_M).all()


def test_flood_estimate_flags_low_ground_near_a_stream_only_where_unmapped():
    from citymorph_pipeline import hydro

    dem, stream, res = synthetic_valley()
    unmapped = np.ones_like(stream)
    _, est = hydro.flood_estimate(dem, stream, res, unmapped)
    cols = np.nonzero(est[50])[0]
    # 2.5 m of height at 6 %: about 40 m either side of the axis, nothing on the slopes
    assert 6 <= len(cols) <= 12
    assert abs(cols.mean() - 49.5) < 1.5
    # FEMA-mapped ground keeps its FEMA class: no estimate there
    mapped = np.zeros_like(stream)
    mapped[:, :50] = True
    _, est2 = hydro.flood_estimate(dem, stream, res, ~mapped)
    assert not est2[:, :50].any() and est2[:, 50:].any()
    # open water is not floodplain
    _, est3 = hydro.flood_estimate(dem, stream, res, unmapped, water=stream)
    assert not est3[stream].any()


def test_vehicle_layer_keeps_thoroughfares_the_walk_graph_drops():
    import networkx as nx

    from citymorph_pipeline import network

    assert [network.vehicle_class(h) for h in ("motorway", "trunk_link", "primary", "secondary", "tertiary",
                                              "residential", "footway", None)] == [4, 3, 3, 2, 2, 0, 0, 0]

    def graph(edges, nodes):
        G = nx.MultiDiGraph(crs="EPSG:3857")
        for k, (x, y) in nodes.items():
            G.add_node(k, x=float(x), y=float(y))
        for u, v, hw, extra in edges:
            for a, b in ((u, v), (v, u)):
                G.add_edge(a, b, highway=hw, length=100.0, osmid=u * 100 + v, **extra)
        return G

    # Nodes 1 - 2 on a residential street, 2 - 3 a secondary road (foot=no, so absent from the walk
    # graph), 3 - 4 a residential street; 5 - 6 a motorway whose end 6 meets the secondary at 3 by
    # a ramp, 7 a motorway-only node.
    nodes = {1: (0, 0), 2: (500, 0), 3: (1500, 0), 4: (2000, 0), 5: (2000, 400), 6: (1500, 100), 7: (1000, 400)}
    drive = graph([(1, 2, "residential", {}), (2, 3, "secondary", {}), (3, 4, "residential", {}),
                   (7, 6, "motorway", {}), (6, 5, "motorway", {}), (6, 3, "primary_link", {})], nodes)
    walk = graph([(1, 2, "residential", {}), (3, 4, "residential", {})], {k: nodes[k] for k in (1, 2, 3, 4)})
    wg = network.walk_graph_csr(walk, (0.0, 0.0))
    # Walking cannot get from 2 to 3: the walk graph's road subgraph is in pieces.
    assert wg["offsets"][-1] == 4
    rg = network.road_graph_csr(drive, walk, (0.0, 0.0))
    n = len(rg["offsets"]) - 1
    assert len(rg["targets"]) == len(rg["cls"]) == rg["offsets"][-1] and len(rg["walk_node"]) == n
    xy = rg["xy"].reshape(-1, 2)
    at = {tuple(map(float, p)): k for k, p in enumerate(xy)}
    arcs = {(a, int(b)): int(c) for a in range(n)
            for b, c in zip(rg["targets"][rg["offsets"][a]:rg["offsets"][a + 1]],
                            rg["cls"][rg["offsets"][a]:rg["offsets"][a + 1]], strict=True)}
    n2, n3 = at[(500.0, 0.0)], at[(1500.0, 0.0)]
    assert arcs[(n2, n3)] == 2 and arcs[(n3, n2)] == 2  # the foot=no collector is a road for vehicles
    n6, n7 = at[(1500.0, 100.0)], at[(1000.0, 400.0)]
    assert arcs[(n6, at[(2000.0, 400.0)])] == 4
    assert arcs[(n6, n3)] == 3
    # Walk joins: the ends of the collector meet walk nodes (by OSM id); motorway-only nodes never
    # join; the interchange node 6 may (a primary link reaches it) but no walk node is within 15 m.
    import osmnx as ox

    walk_ids = list(ox.convert.to_undirected(walk).nodes)
    assert walk_ids[rg["walk_node"][n2]] == 2 and walk_ids[rg["walk_node"][n3]] == 3
    assert rg["walk_node"][n7] == -1
    assert rg["walk_node"][at[(2000.0, 400.0)]] == -1
    assert rg["walk_node"][n6] == -1  # 100 m from the nearest walk node: not within the join distance
