"""Civic and institutional land: what counts, how points become sites, and the bundle add-on."""

import json

import geopandas as gpd
import numpy as np
import pytest
from shapely.geometry import LineString, Point, box

from citymorph_pipeline import civic, fetch, raster, schools

CRS = "EPSG:32613"


def raw(rows):
    """rows: (geometry, tags) -> a features frame like fetch._features returns."""
    cols = sorted({k for _, t in rows for k in t})
    data = {c: [t.get(c) for _, t in rows] for c in cols}
    return gpd.GeoDataFrame(data, geometry=[g for g, _ in rows], crs=CRS)


def test_categories_follow_the_tags_and_exclude_worship():
    g = Point(0, 0)
    rows = [
        (g, {"amenity": "school"}), (g, {"amenity": "university"}), (g, {"landuse": "education"}),
        (g, {"amenity": "hospital"}), (g, {"healthcare": "hospital"}), (g, {"amenity": "clinic"}),
        (g, {"amenity": "townhall"}), (g, {"amenity": "library"}), (g, {"amenity": "fire_station"}),
        (g, {"office": "government"}), (g, {"building": "civic"}), (g, {"building": "public"}),
        (g, {"landuse": "institutional"}), (g, {"landuse": "military"}), (g, {"military": "barracks"}),
        (g, {"amenity": "place_of_worship"}), (g, {"landuse": "religious"}), (g, {"building": "church"}),
        (g, {"amenity": "restaurant"}),
    ]
    got = civic.categorize(raw(rows)).tolist()
    assert got == ["education"] * 3 + ["health"] * 3 + ["civic"] * 7 + ["military"] * 2 + [None] * 4


def test_education_wins_over_civic_and_health_over_military():
    rows = [(Point(0, 0), {"amenity": "school", "office": "government"}),
            (Point(0, 0), {"amenity": "hospital", "landuse": "military"})]
    assert civic.categorize(raw(rows)).tolist() == ["education", "health"]


def test_points_get_a_typical_site_and_polygons_stay_as_mapped():
    rows = [
        (Point(0, 0), {"amenity": "school", "name": "Flatirons Elementary School"}),
        (Point(1000, 0), {"amenity": "hospital"}),
        (Point(2000, 0), {"amenity": "clinic"}),
        (Point(3000, 0), {"amenity": "townhall"}),
        (box(5000, 0, 5100, 50), {"amenity": "library"}),
        (LineString([(0, 0), (10, 10)]), {"amenity": "library"}),
    ]
    out = civic.classify_civic(raw(rows))
    assert len(out) == 5  # the line is not a site
    area = out.geometry.area.to_numpy()
    assert area[0] == pytest.approx(schools.SITE_HA["elementary"] * 10_000, rel=0.01)
    assert area[1] == pytest.approx(np.pi * 30.0**2, rel=0.01)
    assert area[2] == pytest.approx(np.pi * 20.0**2, rel=0.01)
    assert area[3] == pytest.approx(np.pi * 25.0**2, rel=0.01)
    assert area[4] == pytest.approx(5000.0)


def test_a_point_inside_a_mapped_polygon_is_the_same_site():
    rows = [(box(0, 0, 400, 400), {"landuse": "education"}),
            (Point(200, 200), {"amenity": "school"}),
            (Point(2000, 2000), {"amenity": "school"})]
    out = civic.classify_civic(raw(rows))
    assert len(out) == 2
    assert out.geometry.area.max() == pytest.approx(400 * 400)  # the mapped campus, and the far school's disk


def test_empty_and_unrelated_input_give_empty_sites():
    assert len(civic.classify_civic(raw([(Point(0, 0), {"amenity": "restaurant"})]))) == 0
    empty = gpd.GeoDataFrame({"amenity": []}, geometry=[], crs=CRS)
    assert len(civic.classify_civic(empty)) == 0


def test_fields_give_the_share_and_the_dominant_category():
    g = raster.FineGrid((0, 0, 400, 200), 10.0, 100.0)  # 4 x 2 cells
    sites = gpd.GeoDataFrame(
        {"category": ["education", "health", "civic"], "name": [None, None, None]},
        geometry=[box(0, 0, 100, 100), box(100, 0, 150, 100), box(150, 0, 200, 50)], crs=CRS)
    f = civic.civic_fields(g, sites)
    # Row 0 is the south row. Cell 0 is all education; cell 1 is half health and a quarter civic (the south-west corner).
    assert f["civic"][:4] == pytest.approx([1.0, 0.5 + 0.25, 0.0, 0.0], abs=0.02)
    assert f["civic_kind"][:4].tolist() == [civic.KIND_CODES["education"], civic.KIND_CODES["health"], 0, 0]
    assert f["civic"][4:].sum() == 0


def test_no_sites_give_zero_fields():
    g = raster.FineGrid((0, 0, 200, 200), 10.0, 100.0)
    f = civic.civic_fields(g, gpd.GeoDataFrame({"category": [], "name": []}, geometry=[], crs=CRS))
    assert f["civic"].tolist() == [0, 0, 0, 0] and f["civic_kind"].tolist() == [0, 0, 0, 0]


def test_merge_keeps_what_the_older_layers_protected():
    new = np.array([0.0, 0.6, 0.2], np.float32)
    campus = np.array([0.9, 0.0, 0.0], np.float32)
    school = np.array([0.0, 0.0, 0.5], np.float32)
    assert civic.merge_existing(new, campus, school, None).tolist() == pytest.approx([0.9, 0.6, 0.5])


def make_bundle(root, fields):
    nx, ny = 4, 2
    root.mkdir(parents=True)
    names = list(fields)
    with open(root / "cells.bin", "wb") as fh:
        for k in names:
            fh.write(np.asarray(fields[k], dtype="<f4").tobytes())
    (root / "manifest.json").write_text(json.dumps({
        "place": "Testville", "crs": CRS, "extent": [0, 0, 400, 200], "cellSize": 100.0, "nx": nx, "ny": ny,
        "fields": names, "sources": ["OpenStreetMap contributors (ODbL) via OSMnx"]}))


def test_add_civic_appends_the_fields_to_an_existing_bundle(tmp_path, monkeypatch):
    zeros = np.zeros(8, np.float32)
    campus = np.array([0, 0, 0, 0.8, 0, 0, 0, 0], np.float32)
    make_bundle(tmp_path / "data" / "town", {"city": np.ones(8, np.float32), "campus": campus, "park": zeros + 0.25})
    sites = raw([(box(0, 0, 100, 100), {"amenity": "hospital"})])
    monkeypatch.setattr(fetch, "configure_osmnx", lambda cache: None)
    monkeypatch.setattr(fetch, "fetch_civic", lambda area, cache: sites)
    for _ in range(2):  # a second run replaces the fields instead of adding them again
        info = civic.add_civic("town", tmp_path / "data", tmp_path / "cache")
    mf = json.loads((tmp_path / "data" / "town" / "manifest.json").read_text())
    assert mf["fields"] == ["city", "campus", "park", "civic", "civic_kind"]
    assert mf["civic"]["categories"]["health"]["count"] == 1 and info["threshold"] == civic.CI_THRESHOLD
    cells = np.fromfile(tmp_path / "data" / "town" / "cells.bin", dtype="<f4").reshape(5, 8)
    assert cells[1].tolist() == campus.tolist() and cells[2].tolist() == [0.25] * 8  # untouched
    assert cells[3][0] == pytest.approx(1.0, abs=0.02) and cells[3][3] == pytest.approx(0.8)  # campus kept
    assert cells[4][0] == civic.KIND_CODES["health"]
