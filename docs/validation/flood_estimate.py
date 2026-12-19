"""Cross-check FEMA flood zones against the terrain-derived (HAND) estimate where both exist.

The bundle only stores the estimate where FEMA has not mapped, so here it is recomputed for the
whole extent from the cached DEM and OSM waterways (same method and thresholds as the pipeline,
``civicmorph_pipeline.hydro``) and compared with FEMA's 1%-annual-chance zones (floodway plus
100-year, ``flood_fw + flood_100``) on the 100 m cells FEMA has mapped (``fema_cov`` > 0.9).

Usage: PYTHONPATH=pipeline python docs/validation/flood_estimate.py   (needs the pipeline cache;
set VALIDATION_CACHE to its path, default <repo>/.cache or /home/user/CivicMorph/.cache)
"""
import json
import os
from pathlib import Path

import geopandas as gpd
import numpy as np
from civicmorph_pipeline import hydro
from common import DATA, OUT, ROOT, cities, load
from rasterio.features import rasterize
from rasterio.transform import from_origin

CACHE = Path(os.environ.get("VALIDATION_CACHE", ROOT / ".cache"))
if not CACHE.exists():
    CACHE = Path("/home/user/CivicMorph/.cache")


def stream_mask(slug, m, shape):
    ww = gpd.read_parquet(CACHE / slug / "osm_waterways.parquet")
    ww = ww[ww["waterway"].isin(["river", "stream"])] if "waterway" in ww else ww.iloc[0:0]
    x0, y0, x1, y1 = m["extent"]
    shapes = [(g, 1) for g in ww.geometry if g is not None and not g.is_empty]
    if not shapes:
        return np.zeros(shape, bool)
    return rasterize(shapes, out_shape=shape, transform=from_origin(x0, y1, 10, 10), all_touched=True,
                     dtype="uint8").astype(bool)


def main():
    out = {}
    for slug in cities():
        m, f = load(slug)
        if "fema_cov" not in f:
            continue
        dem = np.load(CACHE / slug / "dem_10m.npy")
        k = 10  # fine pixels per cell
        water = np.kron(f["water"][::-1] > 0.5, np.ones((k, k), bool))  # row 0 = north
        est_fine = hydro.flood_estimate(dem, stream_mask(slug, m, dem.shape), 10.0,
                                        np.ones(dem.shape, bool), water=water)[1]
        est = est_fine[:m["ny"] * k, :m["nx"] * k].reshape(m["ny"], k, m["nx"], k).mean(axis=(1, 3))[::-1]
        fema = np.clip(f["flood_fw"] + f["flood_100"], 0, 1)
        mapped = f["fema_cov"] > 0.9
        a, b = (est > 0.5) & mapped, (fema > 0.5) & mapped
        tp = int((a & b).sum())
        row = {"mapped_cells": int(mapped.sum()), "fema_100yr_cells": int(b.sum()), "estimate_cells": int(a.sum()),
               "both": tp, "recall": tp / b.sum() if b.sum() else None, "precision": tp / a.sum() if a.sum() else None,
               "iou": tp / int((a | b).sum()) if (a | b).any() else None,
               "stream_pixels": int(stream_mask(slug, m, dem.shape).sum()),
               "unmapped_cells": int((~mapped).sum()), "bundle_estimate_cells": int((f["flood_est"] > 0.5).sum())}
        out[slug] = row
        print(slug, json.dumps(row))
    (OUT / "flood_estimate.json").write_text(json.dumps(out, indent=1))


if __name__ == "__main__":
    assert DATA.exists()
    main()
