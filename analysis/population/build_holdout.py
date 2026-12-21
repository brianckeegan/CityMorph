"""Build one hold-out city with the pipeline's own `build`, into a scratch folder (#167).

    python analysis/population/build_holdout.py <slug> --out <dir> --cache <dir>

The population model needs only OSM buildings, land use and the city boundary. The FEMA flood service
(hazards.fema.gov) was unreachable from the sandbox, so when its request fails the flood layer is left empty (the
terrain estimate then covers everything) rather than aborting. Flood fields play no part in `pop0`.
"""

from __future__ import annotations

import argparse
from pathlib import Path

import geopandas as gpd
import numpy as np
from cities import HOLDOUT
from citymorph_pipeline import build as build_mod
from citymorph_pipeline import fetch

_real_flood = fetch.fetch_flood


def _flood_or_empty(area, cache):
    try:
        return _real_flood(area, cache)
    except Exception as e:  # noqa: BLE001 - the host is unreachable from the sandbox; keep the build going
        print(f"[fetch] FEMA unavailable ({type(e).__name__}); flood layer left empty")
        return gpd.GeoDataFrame({"flood_class": np.array([], int)}, geometry=[], crs=area.crs)


fetch.fetch_flood = _flood_or_empty

if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("slug", choices=sorted(HOLDOUT))
    ap.add_argument("--out", type=Path, required=True)
    ap.add_argument("--cache", type=Path, required=True)
    a = ap.parse_args()
    build_mod.build(HOLDOUT[a.slug][2], a.slug, a.out, a.cache, 100.0, margins=(1500, 1500, 1500, 1500))
