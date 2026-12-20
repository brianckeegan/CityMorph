"""Overture building gap fill and the Census shortfall flag (fixtures only, no network)."""

import geopandas as gpd
import pandas as pd
import pytest
from shapely.geometry import box

from citymorph_pipeline import build, overture

CRS = "EPSG:32618"


def _osm(*boxes):
    return gpd.GeoDataFrame({"building": ["yes"] * len(boxes)}, geometry=[box(*b) for b in boxes], crs=CRS)


def _ov(rows):
    """rows: (box, dataset)"""
    return gpd.GeoDataFrame({
        "building": ["yes"] * len(rows), "building:levels": pd.array([None] * len(rows), dtype="string"),
        "height": pd.array([None] * len(rows), dtype="string"),
        "dataset": [d for _, d in rows], "license": ["CC-BY-4.0"] * len(rows),
    }, geometry=[box(*b) for b, _ in rows], crs=CRS)


def test_fill_adds_only_footprints_where_osm_has_no_building():
    osm = _osm((0, 0, 10, 10))
    ov = _ov([((0, 0, 10, 10), "Esri Community Maps"),      # same building as OSM: skipped
              ((1, 1, 9, 9), "Microsoft ML Buildings"),     # inside an OSM building: skipped
              ((20, 0, 30, 10), "Esri Community Maps"),      # a gap: added
              ((9, 0, 19, 10), "Microsoft ML Buildings"),    # 10% overlap with OSM: kept
              ((50, 0, 60, 10), "OpenStreetMap")])           # OSM's own record: never re-added
    add = overture.fill_gaps(osm, ov)
    assert sorted(add.geometry.bounds["minx"]) == [9, 20]


def test_fill_keeps_the_osm_buildings_unchanged_and_records_the_addition():
    osm = _osm((0, 0, 10, 10))
    out, info = overture.fill_buildings(osm, _ov([((20, 0, 30, 10), "Esri Community Maps")]))
    assert len(out) == 2 and out.crs == osm.crs
    assert out.geometry.iloc[0].equals(osm.geometry.iloc[0])
    assert info["added"] == 1 and info["osmBuildings"] == 1
    assert info["datasets"] == ["Esri Community Maps (CC-BY-4.0)"]


def test_fill_handles_empty_inputs():
    out, info = overture.fill_buildings(_osm((0, 0, 10, 10)), _ov([]))
    assert len(out) == 1 and info["added"] == 0 and info["datasets"] == []
    out, info = overture.fill_buildings(_osm(), _ov([((0, 0, 5, 5), "Esri Community Maps")]))
    assert info["added"] == 1


def test_rows_become_osm_style_buildings():
    wkb = [box(-72.93, 41.30, -72.9299, 41.3001).wkb, box(-72.92, 41.30, -72.9199, 41.3001).wkb]
    rows = pd.DataFrame({"wkb": wkb, "class": ["house", "weird"], "height": [None, 6.5], "num_floors": [2, None],
                         "dataset": ["Esri Community Maps", "Microsoft ML Buildings"], "license": ["a", "b"]})
    g = overture.rows_to_gdf(rows, CRS)
    assert g.crs == CRS and g["building"].tolist() == ["house", "yes"]
    assert g["building:levels"].iloc[0] == "2" and pd.isna(g["building:levels"].iloc[1])
    # And the pipeline reads those columns like OSM tags.
    assert build._levels(g).tolist() == pytest.approx([2, 6.5 / build.FLOOR_HEIGHT])


def test_filled_buildings_flow_through_classification():
    osm = _osm((0, 0, 10, 10))
    out, _ = overture.fill_buildings(osm, _ov([((20, 0, 30, 10), "Esri Community Maps")]))
    empty = gpd.GeoDataFrame({"landuse": pd.array([], dtype="string")}, geometry=[], crs=CRS)
    b = build.classify_buildings(out, empty)
    assert len(b) == 2 and b["residents"].sum() > 0


def test_census_shortfall_flag_threshold():
    assert build.census_shortfall(55_777, 134_023) == pytest.approx(0.584, abs=1e-3)
    assert build.census_shortfall(100, None) is None
    assert build.census_shortfall(100, 0) is None
    assert build.census_shortfall(150, 100) < 0
    # Symmetric: more than 20% either way opens calibrated; exactly 20% does not.
    assert abs(build.census_shortfall(80, 100)) <= build.CALIBRATE_THRESHOLD
    assert abs(build.census_shortfall(79, 100)) > build.CALIBRATE_THRESHOLD
    assert abs(build.census_shortfall(120, 100)) <= build.CALIBRATE_THRESHOLD
    assert abs(build.census_shortfall(121, 100)) > build.CALIBRATE_THRESHOLD
    assert build.census_shortfall(121, 100) < 0  # over-counts keep the negative sign
