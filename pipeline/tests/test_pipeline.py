"""Tests for pipeline helpers that only surfaced as bugs during full city builds."""

import geopandas as gpd
import numpy as np
import pandas as pd
import pytest
from shapely.geometry import box

from civicmorph_pipeline import build, fetch, raster, views


def test_levels_parse_strings_integers_heights_and_missing_tags():
    b = pd.DataFrame({
        "building": ["house", "apartments", "yes", "office", "yes"],
        "building:levels": ["2", "3;4", None, None, None],
        "height": [None, None, "13.2 m", None, None],
    })
    lv = build._levels(b)
    assert lv.tolist() == pytest.approx([2, 3, 13.2 / build.FLOOR_HEIGHT, 3.0, 1.5])
    # Some cities have all-integer level tags, or none at all.
    ints = pd.DataFrame({"building": ["house", "house"], "building:levels": [2, 5]})
    assert build._levels(ints).tolist() == [2, 5]
    assert build._levels(pd.DataFrame({"building": ["retail"]})).tolist() == [1.2]


@pytest.mark.parametrize("direction", ["W", "E", "N", "S"])
def test_backdrop_targets_lie_on_the_mountain_in_each_direction(direction):
    g = raster.FineGrid((0, 0, 2000, 2000), 10.0, 100.0)
    dem = np.full((g.h, g.w), 1500.0, dtype=np.float32)
    # A mountain wall 400 m deep along one edge (row 0 is north).
    wall = {"W": (slice(None), slice(0, 40)), "E": (slice(None), slice(160, 200)),
            "N": (slice(0, 40), slice(None)), "S": (slice(160, 200), slice(None))}[direction]
    dem[wall] = 2500.0
    city = gpd.GeoDataFrame(geometry=[box(800, 800, 1200, 1200)], crs="EPSG:32613")
    t = views.backdrop_targets(dem, g, city, 2000.0, step=100.0, direction=direction)
    assert len(t) == 4  # one scan line every 100 m across the 400 m city
    x, y, z = t[:, 0], t[:, 1], t[:, 2]
    assert (z >= 2000).all()
    on_wall = {"W": x < 400, "E": x >= 1600, "N": y > 1600, "S": y <= 400}[direction]
    assert on_wall.all()
    # The far side has no backdrop.
    assert len(views.backdrop_targets(dem, g, city, 2000.0, direction={"W": "E", "E": "W", "N": "S", "S": "N"}[direction])) == 0


def test_nfhl_tiles_cover_the_box_without_gaps():
    bounds = (-105.31, 39.95, -105.17, 40.07)
    tiles = fetch.lonlat_tiles(bounds)
    assert len(tiles) == 3 * 3
    for x0, y0, x1, y1 in tiles:
        assert x1 - x0 <= 0.05 + 1e-12 and y1 - y0 <= 0.04 + 1e-12
    area = sum((x1 - x0) * (y1 - y0) for x0, y0, x1, y1 in tiles)
    assert area == pytest.approx((bounds[2] - bounds[0]) * (bounds[3] - bounds[1]))
    assert min(t[0] for t in tiles) == bounds[0] and max(t[3] for t in tiles) == pytest.approx(bounds[3])
    assert fetch.lonlat_tiles((0, 0, 0.01, 0.01)) == [(0, 0, 0.01, 0.01)]
