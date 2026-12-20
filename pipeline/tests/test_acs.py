"""Tests for the ACS block-group demographics (run from the repo root: PYTHONPATH=pipeline pytest pipeline)."""

import numpy as np
import pandas as pd
from shapely.geometry import box

from citymorph_pipeline import acs, raster


def test_negative_codes_are_missing_and_only_block_groups_are_read(tmp_path):
    f = tmp_path / "t.dat"
    f.write_text("GEO_ID|B19013_E001\n0100000US|50000\n1500000US080130121011|70000\n1500000US080130121012|-666666666\n"
                 "1500000US080130121013|\n")
    t = acs.read_table(f, ["B19013_E001"])
    assert list(t.index) == ["080130121011", "080130121012", "080130121013"]
    assert t["B19013_E001"].iloc[0] == 70000
    assert t["B19013_E001"].iloc[1:].isna().all()


def test_block_group_counts_from_the_raw_tables():
    t = pd.DataFrame({
        "B25003_E001": [100.0, 0.0], "B25003_E002": [60.0, 0.0], "B25003_E003": [40.0, 0.0],
        "B25070_E007": [5.0, 0.0], "B25070_E008": [4.0, 0.0], "B25070_E009": [3.0, 0.0], "B25070_E010": [8.0, 0.0],
        "B25024_E001": [110.0, 0.0], "B25024_E002": [55.0, 0.0], "B19013_E001": [90_000.0, np.nan],
    }, index=["a", "b"])
    c = acs.block_group_counts(t)
    assert c.loc["a", "acs_owner"] == 60 and c.loc["a", "acs_renter"] == 40
    assert c.loc["a", "acs_burden"] == 20
    assert c.loc["a", "acs_detached"] == 50  # 100 households x 55 of 110 units
    assert c.loc["a", "acs_income"] == 90_000 and np.isnan(c.loc["b", "acs_income"])
    assert c.loc["b", ["acs_owner", "acs_renter", "acs_burden", "acs_detached"]].tolist() == [0, 0, 0, 0]


def test_spread_conserves_the_totals_and_follows_floor_area():
    # A 4 x 2 grid of 100 m cells on a 10 m raster; the west half is block group 0, the east half block group 1.
    extent = (0.0, 0.0, 400.0, 200.0)
    g = raster.FineGrid(extent, 10.0, 100.0)
    geoms = [box(0, 0, 200, 200), box(200, 0, 400, 200)]
    cell, bg, frac = acs.overlaps(g, geoms)
    assert len(cell) == 8 and np.allclose(frac, 1.0)
    assert sorted(set(zip(cell.tolist(), bg.tolist(), strict=True))) == [(0, 0), (1, 0), (2, 1), (3, 1), (4, 0), (5, 0), (6, 1), (7, 1)]
    floor = np.array([3, 1, 0, 0, 0, 0, 0, 0], dtype=float)  # block group 1 has none: it is spread by area
    totals = {"acs_renter": np.array([40.0, 8.0])}
    out = acs.spread(8, cell, bg, frac, floor, totals, np.array([60_000.0, np.nan]), np.array([1.0, 0.5]))
    r = out["acs_renter"]
    assert r[0] == 30 and r[1] == 10 and r[4] == 0  # 40 split 3:1
    assert np.allclose(r[[2, 3, 6, 7]], 1.0)  # half of 8, shared evenly by area
    assert np.isclose(r.sum(), 40 + 4)
    assert out["acs_income"].tolist() == [60_000, 60_000, 0, 0, 60_000, 60_000, 0, 0]  # suppressed median -> 0


def test_a_cell_split_by_two_block_groups_takes_the_larger_share_of_floor_for_income():
    extent = (0.0, 0.0, 100.0, 100.0)
    g = raster.FineGrid(extent, 10.0, 100.0)
    cell, bg, frac = acs.overlaps(g, [box(0, 0, 30, 100), box(30, 0, 100, 100)])
    assert np.allclose(sorted(frac), [0.3, 0.7])
    out = acs.spread(1, cell, bg, frac, np.array([10.0]), {"acs_owner": np.array([30.0, 70.0])},
                     np.array([50_000.0, 80_000.0]), np.array([1.0, 1.0]))
    assert np.isclose(out["acs_owner"][0], 100)
    assert out["acs_income"][0] == 80_000


def test_extent_share():
    s = acs.extent_share(__import__("geopandas").GeoSeries([box(0, 0, 100, 100), box(50, 0, 250, 100)]), (0, 0, 150, 100))
    assert np.allclose(s, [1.0, 0.5])
