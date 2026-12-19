"""Everyday amenities by function, for the 15-minute city overlay (issue #129).

The pipeline already downloads shops, offices and a list of amenities (``fetch_osm``'s ``pois`` layer) and collapses them to one
``poi`` count per cell. This module sorts the same features by what a resident uses them for, and counts each kind per
cell, so the app can measure travel time to a grocery store or a pharmacy rather than to "something commercial":

==========  ===================================================================================  ============
field       OpenStreetMap tags                                                                   app function
==========  ===================================================================================  ============
am_grocery  ``shop`` supermarket, convenience, greengrocer, grocery, bakery, butcher, deli,       commerce
            general, farm; ``amenity=marketplace``
am_pharmacy ``amenity=pharmacy``; ``shop=chemist``                                                health care
am_clinic   ``amenity`` clinic, doctors, dentist; ``healthcare`` clinic, doctor, dentist,         health care
            centre
am_library  ``amenity=library``                                                                   education
am_food     ``amenity`` cafe, restaurant, fast_food, bar, pub, ice_cream, food_court             recreation
am_culture  ``amenity`` cinema, theatre, arts_centre, community_centre                            recreation
==========  ===================================================================================  ============

Schools, hospitals and parks keep their own fields (``school``, ``d_hospital_*``, ``park``, ``open``). A feature counts once, in
the first kind it matches, and is placed by its representative point. Reading no new data from OpenStreetMap keeps the
existing ``poi`` field, the activity centers and every other field exactly as they were.
"""

from __future__ import annotations

import argparse
import json
from pathlib import Path

import geopandas as gpd
import numpy as np
import pandas as pd
from shapely.geometry import box

#: Field name -> {OSM key: values}. Order matters: a feature counts in the first kind that matches.
KINDS: dict[str, dict[str, frozenset[str]]] = {
    "am_grocery": {
        "shop": frozenset({"supermarket", "convenience", "greengrocer", "grocery", "bakery", "butcher", "deli",
                           "general", "farm"}),
        "amenity": frozenset({"marketplace"}),
    },
    "am_pharmacy": {"amenity": frozenset({"pharmacy"}), "shop": frozenset({"chemist"})},
    "am_clinic": {
        "amenity": frozenset({"clinic", "doctors", "dentist"}),
        "healthcare": frozenset({"clinic", "doctor", "dentist", "centre"}),
    },
    "am_library": {"amenity": frozenset({"library"})},
    "am_food": {"amenity": frozenset({"cafe", "restaurant", "fast_food", "bar", "pub", "ice_cream", "food_court"})},
    "am_culture": {"amenity": frozenset({"cinema", "theatre", "arts_centre", "community_centre"})},
}

#: The OpenStreetMap query for every kind above: each key with the union of its values. Features without a point or
#: polygon geometry are not requested.
TAGS: dict[str, list[str]] = {
    key: sorted({v for tags in KINDS.values() for v in tags.get(key, ())})
    for key in sorted({k for tags in KINDS.values() for k in tags})
}

#: The app function each field feeds (web/src/sim/overlays/access.ts reads the fields by name).
FUNCTION = {
    "am_grocery": "commerce", "am_pharmacy": "health", "am_clinic": "health",
    "am_library": "education", "am_food": "recreation", "am_culture": "recreation",
}


def _tag(gdf: gpd.GeoDataFrame, key: str) -> pd.Series:
    if key not in gdf:
        return pd.Series(pd.NA, index=gdf.index, dtype="string")
    return gdf[key].astype("string").str.lower()


def classify(pois: gpd.GeoDataFrame) -> pd.Series:
    """The field each feature counts in (``<NA>`` for the rest), by the first kind it matches."""
    kind = pd.Series(pd.NA, index=pois.index, dtype="string")
    for name, tags in KINDS.items():
        hit = pd.Series(False, index=pois.index)
        for key, values in tags.items():
            hit |= _tag(pois, key).isin(values).fillna(False)
        kind = kind.mask(hit & kind.isna(), name)
    return kind


def cell_counts(pois: gpd.GeoDataFrame, origin: tuple[float, float], cell: float, nx: int, ny: int) -> dict[str, np.ndarray]:
    """Per-cell counts of each kind, ``nx * ny`` float32 arrays (row-major, south first, as every other field).

    ``origin`` is the south-west corner of the extent; features outside it are ignored.
    """
    n = nx * ny
    out = {name: np.zeros(n, np.float32) for name in KINDS}
    if not len(pois):
        return out
    kind = classify(pois)
    pts = pois.geometry.representative_point()
    col = ((pts.x - origin[0]) // cell).astype(int).to_numpy()
    row = ((pts.y - origin[1]) // cell).astype(int).to_numpy()
    inside = (col >= 0) & (col < nx) & (row >= 0) & (row < ny)
    for name in KINDS:
        pick = inside & (kind == name).fillna(False).to_numpy()
        np.add.at(out[name], row[pick] * nx + col[pick], 1)
    return out


def add_amenities(slug: str, out_dir: Path, cache_root: Path) -> dict:
    """Add the ``am_*`` fields to the bundle ``out_dir/slug`` without rebuilding it: fetch the amenities over the
    bundle's own extent, count them onto its grid, and write only those fields to ``cells.bin`` and the manifest
    (``fields`` and an ``amenities`` summary). Replaces them when already present. Returns the manifest's summary."""
    from . import fetch, raster

    root = out_dir / slug
    mf_path = root / "manifest.json"
    manifest = json.loads(mf_path.read_text())
    nx, ny, cell = manifest["nx"], manifest["ny"], manifest["cellSize"]
    n = nx * ny
    names: list[str] = manifest["fields"]
    raw = np.fromfile(root / "cells.bin", dtype="<f4")
    if raw.size != n * len(names):
        raise RuntimeError(f"{slug}: cells.bin holds {raw.size} values, expected {n * len(names)}")
    arrays = {k: raw[i * n:(i + 1) * n] for i, k in enumerate(names)}
    cache = cache_root / slug
    cache.mkdir(parents=True, exist_ok=True)
    extent = tuple(manifest["extent"])
    area = fetch.StudyArea(name=manifest["place"], crs=manifest["crs"],
                           boundary=gpd.GeoDataFrame(geometry=[box(*extent)], crs=manifest["crs"]), extent=extent)
    fetch.configure_osmnx(cache)
    pois = fetch.fetch_amenities(area, cache)
    g = raster.FineGrid(extent, 10.0, cell)
    if (g.nx, g.ny) != (nx, ny):
        raise RuntimeError(f"{slug}: grid {g.nx}x{g.ny} does not match the bundle's {nx}x{ny}")
    new = cell_counts(pois, (extent[0], extent[1]), cell, nx, ny)
    kept = [k for k in names if k not in new]
    tmp = root / "cells.bin.tmp"
    with open(tmp, "wb") as fh:
        for k in kept:
            fh.write(np.ascontiguousarray(arrays[k], dtype="<f4").tobytes())
        for k in new:
            fh.write(np.ascontiguousarray(new[k], dtype="<f4").tobytes())
    tmp.replace(root / "cells.bin")
    info = {k[3:]: int(v.sum()) for k, v in new.items()}
    manifest["fields"] = kept + list(new)
    manifest["amenities"] = info
    mf_path.write_text(json.dumps(manifest, indent=1))
    print(f"[amenities] {slug}: {len(pois)} features; " + ", ".join(f"{k} {v}" for k, v in info.items()))
    return info


def main() -> None:
    from .cli import PRESETS

    ap = argparse.ArgumentParser(description="Add the everyday-amenity counts (am_* fields) to existing city bundles")
    ap.add_argument("--city", choices=sorted(PRESETS), help="One preset city")
    ap.add_argument("--all", action="store_true", help="Every preset city")
    ap.add_argument("--out", default="web/public/data", type=Path)
    ap.add_argument("--cache", default=".cache", type=Path)
    a = ap.parse_args()
    slugs = list(PRESETS) if a.all else [a.city or "boulder"]
    failed = []
    for slug in slugs:
        try:
            add_amenities(slug, a.out, a.cache)
        except Exception as e:  # noqa: BLE001 - report every city, leave a failed one untouched
            failed.append(slug)
            print(f"[amenities] {slug} FAILED: {type(e).__name__}: {e}")
    if failed:
        raise SystemExit(f"amenities failed for: {', '.join(failed)}")


if __name__ == "__main__":
    main()
