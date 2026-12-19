"""Civic and institutional land: schools, universities, hospitals and civic or municipal buildings.

The model keeps this land as it is (sector CI, after the SmartCode's *Civic Space* and *Civic Building*
designations): it takes no new floor area and loses no buildings, residents or jobs in any plan. This module
decides what counts and writes two per-cell fields:

* ``civic``: the share of the cell (0-1) that is civic or institutional land;
* ``civic_kind``: the category with the most land in the cell (``KIND_CODES``), 0 where there is none.

What counts, by OpenStreetMap tag:

==========  ==================================================================================
education   ``amenity=school|kindergarten|college|university``, ``landuse=education``
health      ``amenity=hospital|clinic``, ``healthcare=hospital``
civic       ``amenity=townhall|courthouse|library|fire_station|police|post_office|community_centre|
            social_facility``, ``office=government``, ``building=civic|government|public``,
            ``landuse=institutional``
military    ``landuse=military``, ``military=base|barracks|airfield|naval_base|office|training_area``
==========  ==================================================================================

Decisions:

* **Places of worship are not civic land** (``amenity=place_of_worship``, ``landuse=religious``). They are
  private and often sit beside the large parking lots that sprawl repair is meant to reuse, and a point
  mapped church would otherwise exempt thousands of small sites. The model treats them as ordinary land.
* **Military land is civic land.** Bases and training grounds are federal property that a city plan cannot
  redevelop or clear, so they stay as they are.
* Polygons are used as mapped. Points get a typical site: schools by level (``schools.SITE_HA``), hospitals
  a 30 m radius, clinics and civic buildings 20 to 25 m. A point inside a mapped polygon of any civic
  category is the same site and is dropped.

``add_civic`` adds the fields to an existing bundle without rebuilding it: it fetches only the civic features,
rasterizes them onto the bundle's own grid and appends the two arrays to ``cells.bin``.
"""

from __future__ import annotations

import argparse
import json
from pathlib import Path

import geopandas as gpd
import numpy as np
import pandas as pd
from shapely.geometry import box

from . import fetch, raster
from .schools import POLYS, site_kind, site_radius

CATEGORIES = ("education", "health", "civic", "military")
# civic_kind codes: 0 none, then the categories in order.
KIND_CODES = {c: k + 1 for k, c in enumerate(CATEGORIES)}
LABELS = {"education": "Education", "health": "Health care", "civic": "Civic and municipal",
          "military": "Military"}

AMENITY = {
    "education": ("school", "kindergarten", "college", "university"),
    "health": ("hospital", "clinic"),
    "civic": ("townhall", "courthouse", "library", "fire_station", "police", "post_office",
              "community_centre", "social_facility"),
}
MILITARY = ("base", "barracks", "airfield", "naval_base", "office", "training_area")
BUILDING = ("civic", "government", "public")
# Overpass tags (OSMnx form) that bring every feature this module classifies.
TAGS: dict[str, object] = {
    "amenity": [a for names in AMENITY.values() for a in names],
    "healthcare": ["hospital"],
    "landuse": ["education", "institutional", "military"],
    "office": ["government"],
    "building": list(BUILDING),
    "military": list(MILITARY),
}
# Radius (m) of the site given to a feature mapped only as a point.
POINT_SITE_M = {"hospital": 30.0, "clinic": 20.0, "civic": 25.0}
# A cell with at least this much civic land is a civic cell (sector CI): the model's threshold, web/src/sim/civic.ts.
CI_THRESHOLD = 0.5


def _text(gdf: gpd.GeoDataFrame, name: str) -> pd.Series:
    if name in gdf:
        return gdf[name].astype("string").str.lower()
    return pd.Series(pd.NA, index=gdf.index, dtype="string")


def categorize(gdf: gpd.GeoDataFrame) -> pd.Series:
    """The civic category of each feature (None when it is none of them). First match wins, in this order:
    education, health, military, civic, so a university hospital is health only where tagged so."""
    amenity, healthcare, landuse = _text(gdf, "amenity"), _text(gdf, "healthcare"), _text(gdf, "landuse")
    office, building, military = _text(gdf, "office"), _text(gdf, "building"), _text(gdf, "military")
    cat = pd.Series([None] * len(gdf), index=gdf.index, dtype="object")

    def put(mask: pd.Series, name: str) -> None:
        cat[mask.fillna(False).astype(bool) & cat.isna()] = name

    put(amenity.isin(AMENITY["education"]) | landuse.eq("education"), "education")
    put(amenity.isin(AMENITY["health"]) | healthcare.eq("hospital"), "health")
    put(landuse.eq("military") | military.isin(MILITARY), "military")
    put(amenity.isin(AMENITY["civic"]) | office.eq("government") | building.isin(BUILDING)
        | landuse.eq("institutional"), "civic")
    return cat


def _point_radius(row_amenity, row_name, row_isced, category: str, healthcare) -> float:
    if category == "education":
        return site_radius(site_kind(row_amenity, row_name, row_isced))
    if category == "health":
        return POINT_SITE_M["clinic" if row_amenity == "clinic" and healthcare != "hospital" else "hospital"]
    return POINT_SITE_M["civic"]


def classify_civic(raw: gpd.GeoDataFrame) -> gpd.GeoDataFrame:
    """One row per civic site: ``geometry`` (projected, meters), ``category`` and ``name``."""
    crs = raw.crs
    empty = gpd.GeoDataFrame({"category": [], "name": []}, geometry=[], crs=crs)
    if not len(raw):
        return empty
    gdf = raw.copy()
    gdf["category"] = categorize(gdf)
    gdf = gdf[gdf["category"].notna() & ~gdf.geometry.is_empty & gdf.geometry.notna()].reset_index(drop=True)
    if not len(gdf):
        return empty
    amenity, name = _text(gdf, "amenity"), _text(gdf, "name")
    healthcare, isced = _text(gdf, "healthcare"), _text(gdf, "isced:level")
    # Education land that is only a boundary (landuse=education around a campus) stays a polygon; a school or
    # college mapped as a point is buffered to a typical site.
    is_poly = gdf.geometry.geom_type.isin(POLYS).to_numpy()
    is_point = (gdf.geometry.geom_type == "Point").to_numpy()
    geoms = []
    for k in range(len(gdf)):
        g = gdf.geometry.iloc[k]
        if is_poly[k]:
            geoms.append(g)
        elif is_point[k]:
            geoms.append(g.buffer(_point_radius(None if pd.isna(amenity.iloc[k]) else amenity.iloc[k],
                                                None if pd.isna(name.iloc[k]) else name.iloc[k],
                                                None if pd.isna(isced.iloc[k]) else isced.iloc[k],
                                                gdf["category"].iloc[k],
                                                None if pd.isna(healthcare.iloc[k]) else healthcare.iloc[k])))
        else:
            geoms.append(None)  # lines are not sites
    out = gpd.GeoDataFrame({"category": gdf["category"].to_numpy(), "name": name.to_numpy(), "point": is_point},
                           geometry=geoms, crs=crs)
    out = out[out.geometry.notna()].reset_index(drop=True)
    # A point inside a mapped polygon is the same site.
    mapped = out[~out["point"]]
    if len(mapped):
        union = mapped.geometry.union_all()
        out = out[~out["point"] | ~out.geometry.centroid.within(union)].reset_index(drop=True)
    return out.drop(columns="point")


def civic_fields(g: raster.FineGrid, sites: gpd.GeoDataFrame) -> dict[str, np.ndarray]:
    """``civic`` and ``civic_kind`` on the coarse grid (south-first, row-major) from classified sites."""
    n = g.nx * g.ny
    if not len(sites):
        return {"civic": np.zeros(n, np.float32), "civic_kind": np.zeros(n, np.float32)}
    shares = {c: g.agg(g.mask(sites[sites["category"] == c])) for c in CATEGORIES}
    civic = g.agg(g.mask(sites))
    kind = np.zeros(n, np.float32)
    stack = np.stack([shares[c] for c in CATEGORIES])
    top = stack.argmax(axis=0)
    has = civic > 0
    kind[has] = (top[has] + 1).astype(np.float32)
    return {"civic": civic.astype(np.float32), "civic_kind": kind}


def merge_existing(civic: np.ndarray, *existing: np.ndarray | None) -> np.ndarray:
    """Civic share never below what an earlier layer already marks as institutional land (the campus mask, school
    grounds, hospitals and emergency stations), so the new layer includes everything the old ones protected."""
    out = civic.copy()
    for a in existing:
        if a is not None:
            out = np.maximum(out, np.clip(a, 0, 1))
    return out.astype(np.float32)


def summary(sites: gpd.GeoDataFrame) -> dict:
    """Manifest entry: counts and some names by category."""
    return {"threshold": CI_THRESHOLD,
            "categories": {c: {"label": LABELS[c], "count": int((sites["category"] == c).sum()) if len(sites) else 0,
                               "names": sorted({str(x) for x in sites.loc[sites["category"] == c, "name"].dropna()})[:20]
                               if len(sites) else []}
                           for c in CATEGORIES},
            "note": "Places of worship are not civic land. Military land is."}


def add_civic(slug: str, out_dir: Path, cache_root: Path) -> dict:
    """Add ``civic`` and ``civic_kind`` to the bundle ``out_dir/slug`` without rebuilding it. Replaces them when
    already present. Returns the manifest's civic summary."""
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
    sites = classify_civic(fetch.fetch_civic(area, cache))
    g = raster.FineGrid(extent, 10.0, cell)
    if (g.nx, g.ny) != (nx, ny):
        raise RuntimeError(f"{slug}: grid {g.nx}x{g.ny} does not match the bundle's {nx}x{ny}")
    new = civic_fields(g, sites)
    new["civic"] = merge_existing(new["civic"], arrays.get("campus"), arrays.get("school"), arrays.get("facility"))
    kept = [k for k in names if k not in new]
    out_names = kept + list(new)
    tmp = root / "cells.bin.tmp"
    with open(tmp, "wb") as fh:
        for k in kept:
            fh.write(np.ascontiguousarray(arrays[k], dtype="<f4").tobytes())
        for k in new:
            fh.write(np.ascontiguousarray(new[k], dtype="<f4").tobytes())
    tmp.replace(root / "cells.bin")
    info = summary(sites)
    manifest["fields"] = out_names
    manifest["civic"] = info
    mf_path.write_text(json.dumps(manifest, indent=1))
    cells = int((new["civic"] >= CI_THRESHOLD).sum())
    counts = ", ".join(f"{c} {v['count']}" for c, v in info["categories"].items())
    print(f"[civic] {slug}: {len(sites)} sites ({counts}); {cells} civic cells of {n}")
    return info


def main() -> None:
    from .cli import PRESETS

    ap = argparse.ArgumentParser(description="Add the civic and institutional layer to existing city bundles")
    ap.add_argument("--city", choices=sorted(PRESETS), help="One preset city")
    ap.add_argument("--all", action="store_true", help="Every preset city")
    ap.add_argument("--out", default="web/public/data", type=Path)
    ap.add_argument("--cache", default=".cache", type=Path)
    a = ap.parse_args()
    slugs = list(PRESETS) if a.all else [a.city or "boulder"]
    failed = []
    for slug in slugs:
        try:
            add_civic(slug, a.out, a.cache)
        except Exception as e:  # noqa: BLE001 - report every city, leave a failed one untouched
            failed.append(slug)
            print(f"[civic] {slug} FAILED: {type(e).__name__}: {e}")
    if failed:
        raise SystemExit(f"civic layer failed for: {', '.join(failed)}")


if __name__ == "__main__":
    main()
