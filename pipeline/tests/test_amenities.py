"""Tests for the everyday-amenity counts behind the 15-minute city overlay (run from the repo root: PYTHONPATH=pipeline pytest pipeline)."""

import geopandas as gpd
import numpy as np
import pandas as pd
from shapely.geometry import Point, box

from citymorph_pipeline import amenities

CRS = "EPSG:32613"


def frame(rows):
    gdf = gpd.GeoDataFrame(rows, geometry="geometry", crs=CRS)
    for c in gdf.columns:
        if c != "geometry":
            gdf[c] = gdf[c].astype("string")
    return gdf


def test_features_are_sorted_by_what_a_resident_uses_them_for():
    pois = frame({
        "shop": ["supermarket", "convenience", "clothes", None, None, None, None, None, None, "chemist"],
        "amenity": [None, None, None, "pharmacy", "clinic", "library", "cafe", "cinema", "marketplace", None],
        "geometry": [Point(i, i) for i in range(10)],
    })
    kinds = amenities.classify(pois).tolist()
    assert kinds[:2] == ["am_grocery", "am_grocery"]
    assert pd.isna(kinds[2])  # a clothes shop is not an everyday function
    assert kinds[3:9] == ["am_pharmacy", "am_clinic", "am_library", "am_food", "am_culture", "am_grocery"]
    assert kinds[9] == "am_pharmacy"


def test_a_feature_counts_once_in_the_first_kind_it_matches():
    pois = frame({"shop": ["bakery", "supermarket"], "amenity": ["cafe", "pharmacy"], "geometry": [Point(1, 1), Point(2, 2)]})
    assert amenities.classify(pois).tolist() == ["am_grocery", "am_grocery"]


def test_healthcare_tags_and_case_are_read():
    pois = frame({"healthcare": ["doctor", "Clinic", "hospital"], "geometry": [Point(i, 0) for i in range(3)]})
    assert amenities.classify(pois).tolist()[:2] == ["am_clinic", "am_clinic"]
    assert pd.isna(amenities.classify(pois).iloc[2])  # hospitals have their own field


def test_missing_tag_columns_are_fine():
    only_shops = frame({"shop": ["supermarket", "bakery"], "geometry": [Point(5, 5), Point(6, 6)]})
    assert amenities.classify(only_shops).tolist() == ["am_grocery", "am_grocery"]
    assert len(amenities.classify(frame({"geometry": []}))) == 0


def test_counts_land_in_the_right_cell_and_ignore_what_is_outside():
    # 3 x 2 cells of 100 m with the south-west corner at (1000, 2000); row 0 is the south row.
    pois = frame({
        "shop": ["supermarket", "supermarket", "supermarket", None, None],
        "amenity": [None, None, None, "pharmacy", "library"],
        "geometry": [Point(1050, 2050), Point(1090, 2010), Point(1250, 2150), Point(1150, 2050), Point(9000, 9000)],
    })
    counts = amenities.cell_counts(pois, (1000.0, 2000.0), 100.0, 3, 2)
    assert set(counts) == set(amenities.KINDS)
    assert all(a.shape == (6,) and a.dtype == np.float32 for a in counts.values())
    assert counts["am_grocery"].tolist() == [2, 0, 0, 0, 0, 1]
    assert counts["am_pharmacy"].tolist() == [0, 1, 0, 0, 0, 0]
    assert counts["am_library"].sum() == 0  # outside the extent


def test_polygons_count_at_their_representative_point():
    pois = frame({"amenity": ["library"], "geometry": [box(1100, 2000, 1190, 2090)]})
    assert amenities.cell_counts(pois, (1000.0, 2000.0), 100.0, 3, 2)["am_library"].tolist() == [0, 1, 0, 0, 0, 0]


def test_no_features_gives_zero_counts_for_every_field():
    counts = amenities.cell_counts(frame({"amenity": [], "geometry": []}), (0.0, 0.0), 100.0, 4, 4)
    assert sorted(counts) == sorted(amenities.KINDS)
    assert all(a.sum() == 0 and len(a) == 16 for a in counts.values())


def test_every_field_feeds_one_of_the_apps_functions():
    assert set(amenities.FUNCTION) == set(amenities.KINDS)
    assert set(amenities.FUNCTION.values()) <= {"commerce", "health", "education", "recreation"}


def test_query_covers_every_kind_and_nothing_else():
    assert set(amenities.TAGS) == {"shop", "amenity", "healthcare"}
    assert {"supermarket", "chemist"} <= set(amenities.TAGS["shop"])
    assert {"pharmacy", "dentist", "arts_centre", "food_court", "library"} <= set(amenities.TAGS["amenity"])
    assert "school" not in amenities.TAGS["amenity"]  # schools, hospitals and parks keep their own fields


def test_add_amenities_appends_only_the_new_fields_to_an_existing_bundle(tmp_path, monkeypatch):
    import json

    from citymorph_pipeline import fetch

    root = tmp_path / "data" / "town"
    root.mkdir(parents=True)
    city = np.ones(8, np.float32)
    park = np.full(8, 0.25, np.float32)
    (root / "cells.bin").write_bytes(city.astype("<f4").tobytes() + park.astype("<f4").tobytes())
    (root / "manifest.json").write_text(json.dumps({
        "place": "Testville", "crs": CRS, "extent": [0, 0, 400, 200], "cellSize": 100.0, "nx": 4, "ny": 2,
        "fields": ["city", "park"]}))
    pois = frame({"shop": ["supermarket", None], "amenity": [None, "pharmacy"],
                  "geometry": [Point(50, 50), Point(350, 150)]})
    monkeypatch.setattr(fetch, "configure_osmnx", lambda cache: None)
    monkeypatch.setattr(fetch, "fetch_amenities", lambda area, cache: pois)
    for _ in range(2):  # a second run replaces the fields instead of adding them again
        info = amenities.add_amenities("town", tmp_path / "data", tmp_path / "cache")
    mf = json.loads((root / "manifest.json").read_text())
    assert mf["fields"] == ["city", "park", *amenities.KINDS]
    assert info["grocery"] == 1 and info["pharmacy"] == 1 and mf["amenities"] == info
    cells = np.fromfile(root / "cells.bin", dtype="<f4").reshape(len(mf["fields"]), 8)
    assert cells[0].tolist() == city.tolist() and cells[1].tolist() == park.tolist()  # untouched
    assert cells[2][0] == 1 and cells[3][7] == 1 and cells[2].sum() == 1
