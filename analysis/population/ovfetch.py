"""Download the Overture building footprints over each city's bundle extent (#167), into a scratch cache.

The pipeline's own `overture.fetch_buildings` is used, with an extent taken from the bundle's manifest, so the
footprints cover the same ground as the bundle. Nothing is written to the shared OSM cache. Set
CITYMORPH_OVERTURE_CACHE to the folder that will hold `<slug>/overture_buildings_<release>.parquet`.

    python analysis/population/ovfetch.py slug [slug ...]
"""

from __future__ import annotations

import os
import sys
from pathlib import Path
from types import SimpleNamespace

import geopandas as gpd
from citymorph_pipeline import overture
from lib import SLUGS, load_bundle
from shapely.geometry import box

OV_CACHE = Path(os.environ.get("CITYMORPH_OVERTURE_CACHE", Path(__file__).resolve().parents[2] / ".cache" / "population" / "overture"))


def area_of(m: dict) -> SimpleNamespace:
    poly = box(*m["extent"])
    gdf = gpd.GeoDataFrame(geometry=[poly], crs=m["crs"])
    return SimpleNamespace(crs=m["crs"], extent=tuple(m["extent"]), extent_gdf=gdf,
                           extent_wgs84=gdf.to_crs(4326).geometry.iloc[0])


def fetch(slug: str) -> Path:
    m, _ = load_bundle(slug)
    d = OV_CACHE / slug
    d.mkdir(parents=True, exist_ok=True)
    g = overture.fetch_buildings(area_of(m), d)
    print(f"[{slug}] {len(g)} Overture footprints ({(g['dataset'] == 'OpenStreetMap').sum()} from OSM)", flush=True)
    return d


if __name__ == "__main__":
    for s in sys.argv[1:] or SLUGS:
        try:
            fetch(s)
        except Exception as e:  # noqa: BLE001
            print(f"[{s}] FAILED: {e!r}", flush=True)
