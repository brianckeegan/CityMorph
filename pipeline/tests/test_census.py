"""Tests for residents from 2020 Census blocks (fixtures only, no network)."""

import zipfile

import geopandas as gpd
import numpy as np
import pytest
from shapely.geometry import box

from citymorph_pipeline import acs, build, census, cli, raster

EXTENT = (0.0, 0.0, 400.0, 200.0)


def _overlaps(geoms):
    return acs.overlaps(raster.FineGrid(EXTENT, 10.0, 100.0), geoms)


def test_a_block_is_split_by_residential_floor_and_the_total_is_kept():
    cell, block, frac = _overlaps([box(0, 0, 200, 200), box(200, 0, 400, 200)])
    floor = np.array([3, 1, 0, 0, 0, 0, 0, 0], dtype=float)
    other = np.array([9, 9, 0, 5, 0, 0, 0, 0], dtype=float)
    out = census.place(8, cell, block, frac, np.array([40.0, 7.0]), [floor, other])
    assert out[:2].tolist() == [30, 10]  # by residential floor; the other floor there is ignored
    assert out[3] == 7 and out[[2, 6, 7]].sum() == 0  # no residential floor: the next layer places everyone
    assert out.sum() == 47


def test_residents_of_a_block_without_buildings_are_spread_over_its_land():
    cell, block, frac = _overlaps([box(0, 0, 400, 200)])
    dry = np.array([1, 1, 1, 1, 0, 0, 0, 0], dtype=float)  # the north row is water
    out = census.place(8, cell, block, frac, np.array([20.0]), [np.zeros(8), dry])
    assert out.tolist() == [5, 5, 5, 5, 0, 0, 0, 0]
    everywhere = census.place(8, cell, block, frac, np.array([16.0]), [np.zeros(8)])
    assert np.allclose(everywhere, 2)  # the last resort is area


def test_block_counts_are_read_from_the_redistricting_header(tmp_path):
    def row(level, geoid, pop):
        f = [""] * 97
        f[2], f[8] = level, f"{level}0000US{geoid}"
        f[-7], f[-6], f[-5], f[-4], f[-3] = str(pop), "1", "+40.01", "-105.27", "BK"
        return "|".join(f)
    z = tmp_path / "co2020.pl.zip"
    with zipfile.ZipFile(z, "w") as fh:
        fh.writestr("cogeo2020.pl", "\n".join([row("150", "080130121011", 900), row("750", "080130121011000", 58)]))
    t = census.read_blocks(z, "co")
    assert t.index.tolist() == ["080130121011000"]
    assert t.iloc[0].tolist() == [58, -105.27, 40.01]


def test_every_prebuilt_city_has_its_state_listed():
    assert {p["fips"][:2] for p in cli.PRESETS.values()} <= set(census.STATES)


def test_add_census_replaces_pop0_only_and_can_be_repeated(tmp_path, monkeypatch):
    import json
    fields = ["city", "floor_res", "floor_nonres", "road", "water", "pop0", "jobs0"]
    n = 8
    a = {k: np.zeros(n, "<f4") for k in fields}
    a["city"][:6] = 1
    a["floor_res"][:4] = 100
    a["pop0"][:] = 1
    a["jobs0"][:] = 3
    root = tmp_path / "x"
    root.mkdir()
    np.concatenate([a[k] for k in fields]).tofile(root / "cells.bin")
    (root / "manifest.json").write_text(json.dumps({
        "nx": 4, "ny": 2, "cellSize": 100.0, "extent": EXTENT, "crs": "EPSG:32613", "placeFips": "0800000", "fields": fields,
        "baseline": {"population": 6}, "assumptions": {}, "sources": [], "calibrateByDefault": True, "censusShortfall": 0.5}))
    blocks = gpd.GeoDataFrame({"pop": [80.0, 10.0]}, geometry=[box(0, 0, 400, 100), box(0, 100, 800, 200)], crs="EPSG:32613")
    monkeypatch.setattr(census, "load_blocks", lambda *_: blocks)
    for _ in range(2):  # the second run must not read its own output as the building estimate
        rec = census.add_census("x", tmp_path, tmp_path)
        m = json.loads((root / "manifest.json").read_text())
        new = np.fromfile(root / "cells.bin", "<f4").reshape(len(fields), n)
        assert new[5].tolist() == pytest.approx([20, 20, 20, 20, 1.25, 1.25, 1.25, 1.25])  # half of block 2 is outside
        assert (new[6] == 3).all()
        assert rec["fromBuildings"] == 6 and rec["source"] == "census2020"
        assert m["baseline"]["population"] == 82  # cells of the city only: 80 + 2.5
        assert "calibrateByDefault" not in m and "censusShortfall" not in m
        assert m["sources"] == [census.SOURCE]
    assert build.FORMAT_VERSION == 2
