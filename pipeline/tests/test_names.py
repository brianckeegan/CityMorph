"""Tests for the street-name layer and the regional gateways."""

import geopandas as gpd
import numpy as np
import pandas as pd
import pytest
from shapely.geometry import LineString, Point, box

from civicmorph_pipeline import gateways, network

CRS = "EPSG:32613"


def roads(rows):
    return gpd.GeoDataFrame(rows, geometry="geometry", crs=CRS)


def seg(x0, x1, y=0.0):
    return LineString([(x0, y), (x1, y)])


def test_names_survive_merging_into_one_polyline():
    r = roads([
        {"cls": "arterial", "name": "Foothills Parkway", "ref": "CO 157", "geometry": seg(0, 400)},
        {"cls": "arterial", "name": "Foothills Parkway", "ref": None, "geometry": seg(400, 900)},
        {"cls": "arterial", "name": "Foothills Parkway", "ref": "CO 157", "geometry": seg(900, 1500)},
    ])
    out = network.road_names(r, origin=(0.0, 0.0))
    assert len(out) == 1
    e = out[0]
    assert e["name"] == "Foothills Pkwy" and e["ref"] == "CO 157" and e["cls"] == "arterial"
    xy = np.array(e["xy"]).reshape(-1, 2)
    assert xy[:, 0].min() == 0 and xy[:, 0].max() == 1500


def test_ref_is_the_fallback_for_unnamed_roads_and_origin_is_subtracted():
    r = roads([
        {"cls": "arterial", "name": None, "ref": "US 36;CO 93", "geometry": seg(1000, 2000, 500)},
        {"cls": "collector", "name": ["Baseline Road", "Other"], "ref": None, "geometry": seg(1000, 1800)},
        {"cls": "local", "name": "Quiet Lane", "ref": None, "geometry": seg(0, 3000)},  # locals have no labels
    ])
    out = {(e["name"], e["ref"]): e for e in network.road_names(r, origin=(1000.0, 500.0))}
    assert set(out) == {(None, "US 36"), ("Baseline Rd", None)}
    assert out[(None, "US 36")]["xy"][:2] == [0.0, 0.0]


def test_short_fragments_and_stringified_lists_are_handled():
    r = roads([
        {"cls": "collector", "name": "Short St", "ref": None, "geometry": seg(0, 250)},
        {"cls": "collector", "name": "['Long Avenue', 'Alias']", "ref": None, "geometry": seg(0, 600)},
        # same name, two disconnected runs: only the long one is kept
        {"cls": "collector", "name": "Broken Road", "ref": None, "geometry": seg(0, 800, 100)},
        {"cls": "collector", "name": "Broken Road", "ref": None, "geometry": seg(5000, 5100, 100)},
    ])
    out = network.road_names(r)
    assert sorted(e["name"] for e in out) == ["Broken Rd", "Long Ave"]


def test_classes_are_kept_apart_and_lines_are_simplified():
    zig = LineString([(x, 3.0 * (i % 2)) for i, x in enumerate(range(0, 1001, 10))])
    r = roads([
        {"cls": "arterial", "name": "Main Street", "ref": None, "geometry": zig},
        {"cls": "collector", "name": "Main Street", "ref": None, "geometry": seg(0, 1000, 50)},
    ])
    out = network.road_names(r)
    assert sorted(e["cls"] for e in out) == ["arterial", "collector"]
    arterial = next(e for e in out if e["cls"] == "arterial")
    assert len(arterial["xy"]) < 20  # 101 vertices simplified to a few


def sources(rows):
    return gpd.GeoDataFrame(rows, geometry="geometry", crs=CRS)


def test_sources_are_classified_from_osm_tags():
    feats = gpd.GeoDataFrame({
        "place": ["city", "village", "village", None, None, None, None],
        "population": ["715,000", "3000", None, None, None, None, None],
        "aeroway": [None, None, None, "aerodrome", "aerodrome", None, None],
        "iata": [None, None, None, "DEN", None, None, None],
        "amenity": [None, None, None, None, None, "university", None],
        "railway": [None, None, None, None, None, None, "station"],
        "station": [None, None, None, None, None, None, "subway"],
        "name": ["Denver", "Eldora", "Tiny", "Denver Intl", "Small Field", "CU", "Metro"],
    }, geometry=[Point(i, i) for i in range(7)], crs=CRS)
    out = gateways.classify_sources(feats)
    assert out["name"].tolist() == ["Denver", "Eldora", "Denver Intl", "CU"]
    assert out["kind"].tolist() == ["place", "place", "airport", "university"]
    assert out["population"].iloc[0] == 715000
    assert out["attraction"].iloc[0] == pytest.approx(715000 * 1.5)


def test_gateways_are_projected_to_the_edge_and_weighted_by_gravity():
    extent = (0.0, 0.0, 10_000.0, 10_000.0)
    city = box(3000, 3000, 7000, 7000)
    center = (5000.0, 5000.0)
    src = sources([
        {"kind": "place", "name": "Bigtown", "attraction": 1_000_000.0, "geometry": Point(45_000, 5000)},  # 40 km east
        {"kind": "place", "name": "Smalltown", "attraction": 30_000.0, "geometry": Point(5000, 15_000)},  # 10 km north
        {"kind": "place", "name": "Inside Suburb", "attraction": 20_000.0, "geometry": Point(8500, 8500)},
        {"kind": "place", "name": "Downtown", "attraction": 99_000.0, "geometry": Point(5000, 5000)},  # in the city
        {"kind": "place", "name": "Too Far", "attraction": 9e9, "geometry": Point(90_000, 5000)},
        {"kind": "airport", "name": "Airport", "attraction": 15_000.0, "geometry": Point(5000, -20_000)},
    ])
    gw = {g["name"]: g for g in gateways.compute_gateways(src, extent, center, city)}
    assert set(gw) == {"Bigtown", "Smalltown", "Inside Suburb", "Airport"}
    assert (gw["Bigtown"]["x"], gw["Bigtown"]["y"]) == (10_000.0, 5000.0)  # leaves the east edge
    assert (gw["Smalltown"]["x"], gw["Smalltown"]["y"]) == (5000.0, 10_000.0)
    assert gw["Airport"]["y"] == 0.0 and gw["Airport"]["inside"] is False
    assert (gw["Inside Suburb"]["x"], gw["Inside Suburb"]["inside"]) == (8500.0, True)
    assert gw["Bigtown"]["distanceKm"] == 40.0
    # gravity: weight = attraction / (1 + d / 10 km)^2
    assert gw["Smalltown"]["weight"] == pytest.approx(30_000 / 4)
    assert gw["Bigtown"]["weight"] == pytest.approx(1_000_000 / 25)


def test_edge_point_on_a_diagonal_and_duplicates_fold_in():
    assert gateways.edge_point((0, 0, 100, 100), (50, 50), (150, 250)) == pytest.approx((75.0, 100.0))
    src = sources([{"kind": "university", "name": "Campus", "attraction": 6000.0, "geometry": Point(8000, 8000)},
                   {"kind": "university", "name": "Campus", "attraction": 6000.0, "geometry": Point(8100, 8050)},
                   {"kind": "station", "name": "Campus", "attraction": 2500.0, "geometry": Point(8000, 8000)}])
    out = gateways.compute_gateways(src, (0, 0, 10_000, 10_000), (5000, 5000), box(4000, 4000, 6000, 6000))
    assert sorted(g["kind"] for g in out) == ["station", "university"]
    assert pd.Series([g["weight"] for g in out]).gt(0).all()
