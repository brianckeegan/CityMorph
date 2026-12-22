"""Who lives where: American Community Survey block-group demographics on the model grid (issue #153).

The bundles know how many residents each cell has (``pop0``) but nothing about them. This module adds five fields so
the app can say who a managed retreat moves, using the keyless table-based ACS 5-year summary files (2023 vintage,
2019-2023) and the Census TIGER/Line block-group boundaries. ``api.census.gov`` needs a key and is not used.

==============  ============================================================  ==================
field           meaning                                                        ACS tables
==============  ============================================================  ==================
acs_owner       owner-occupied households in the cell                          B25003
acs_renter      renter-occupied households in the cell                         B25003
acs_burden      renter households paying 30% or more of income on rent         B25070 (30% to 50%+)
acs_detached    households living in a detached single-unit structure          B25024, B25003
acs_income      median household income ($, 2023) of the cell's block group    B19013
==============  ============================================================  ==================

How a block group becomes cells:

* **Counts** (the first four fields) are spread over the 100 m cells the block group overlaps, in proportion to each
  cell's residential floor area (``floor_res``) times the share of the cell inside the block group. Where a block group
  has no residential floor area in the extent, its cells share it by land area instead. The block group's total is
  first multiplied by the share of its area inside the bundle's extent, so a block group that the extent cuts through
  puts only its own share on the grid.
* **Detached households** are estimated, because B25024 counts housing units, not households: the block group's
  occupied households times its share of units that are detached one-unit structures (so vacancy is assumed the same
  in every kind of structure).
* **Median income** is not a count and cannot be split. Each cell takes the median of the block group that holds the
  most of its residential floor area; ``0`` means the block group's median is suppressed or the cell has no
  residents.

These are block-group estimates, not measurements of any cell: each carries a margin of error that is large for small
block groups, and spreading them by floor area assumes a block group's households live like its floor area does. The
app uses them only in sums over many cells and never shows one for a single cell.

``add_acs`` adds the fields to an existing bundle without rebuilding it, like ``civic.add_civic``: it reads the ACS
and TIGER files (cached under ``<cache>/acs``), rasterizes the block groups onto the bundle's own grid and appends the
fields to ``cells.bin``.
"""

from __future__ import annotations

import argparse
import json
import time
import zipfile
from pathlib import Path

import geopandas as gpd
import numpy as np
import pandas as pd
import requests
from shapely.geometry import box

from . import raster

VINTAGE = 2023
PERIOD = "2019-2023"
SF_URL = ("https://www2.census.gov/programs-surveys/acs/summary_file/{year}/table-based-SF/data/5YRData/"
          "acsdt5y{year}-{table}.dat")
TIGER_URL = "https://www2.census.gov/geo/tiger/TIGER{year}/BG/tl_{year}_{state}_bg.zip"
BG_PREFIX = "1500000US"

#: Estimate columns read from each summary file (``_E`` estimate; the ``_M`` margin of error is not used).
COLUMNS = {
    "b25003": ["B25003_E001", "B25003_E002", "B25003_E003"],  # occupied, owner-occupied, renter-occupied
    "b19013": ["B19013_E001"],  # median household income, past 12 months, 2023 dollars
    "b25070": ["B25070_E001", "B25070_E007", "B25070_E008", "B25070_E009", "B25070_E010"],  # rent as % of income
    "b25024": ["B25024_E001", "B25024_E002"],  # housing units; 1-unit detached
}
FIELDS = ("acs_owner", "acs_renter", "acs_burden", "acs_detached", "acs_income")
LABELS = {
    "acs_owner": "Owner households", "acs_renter": "Renter households",
    "acs_burden": "Renter households paying 30% or more of income on rent",
    "acs_detached": "Households in detached single-unit homes (estimated)",
    "acs_income": "Median household income of the cell's block group (dollars)",
}
NOTE = ("Block-group estimates from the American Community Survey 5-year summary files (2019-2023), spread to 100 m "
        "cells by residential floor area. Each estimate has a margin of error; use sums over many cells, never one "
        "cell. Median income is the median of the block group holding most of the cell's residential floor area.")


# ---------------------------------------------------------------------------------------- downloads
def download(url: str, dest: Path, tries: int = 4) -> Path:
    """Fetch ``url`` to ``dest`` once (kept in the cache), writing atomically."""
    if dest.exists() and dest.stat().st_size > 0:
        return dest
    dest.parent.mkdir(parents=True, exist_ok=True)
    last: Exception | None = None
    for k in range(tries):
        try:
            tmp = dest.with_suffix(dest.suffix + ".part")
            with requests.get(url, stream=True, timeout=120) as r:
                r.raise_for_status()
                with open(tmp, "wb") as fh:
                    for chunk in r.iter_content(1 << 20):
                        fh.write(chunk)
            tmp.replace(dest)
            return dest
        except (requests.RequestException, OSError) as e:  # noqa: PERF203 - retry loop
            last = e
            time.sleep(2 * (k + 1))
    raise RuntimeError(f"could not download {url}: {last}")


def read_table(path: Path, columns: list[str]) -> pd.DataFrame:
    """The block-group rows of one table-based summary file as numbers, indexed by the 12-digit GEOID.
    Negative codes (the Census marks suppressed or unavailable estimates -666666666 and the like) become NaN."""
    chunks = []
    for chunk in pd.read_csv(path, sep="|", usecols=["GEO_ID", *columns], dtype={"GEO_ID": str}, chunksize=200_000,
                             na_values=["", "-", "N", "(X)", "*****"]):
        chunk = chunk[chunk["GEO_ID"].str.startswith(BG_PREFIX)]
        if len(chunk):
            chunks.append(chunk)
    df = pd.concat(chunks) if chunks else pd.DataFrame(columns=["GEO_ID", *columns])
    df.index = df.pop("GEO_ID").str[len(BG_PREFIX):]
    df = df.apply(pd.to_numeric, errors="coerce")
    return df.mask(df < 0)


def load_tables(cache: Path, year: int = VINTAGE) -> pd.DataFrame:
    """Every block group's tenure, rent burden, income and structure estimates, indexed by GEOID."""
    out = []
    for table, cols in COLUMNS.items():
        path = download(SF_URL.format(year=year, table=table), cache / f"acsdt5y{year}-{table}.dat")
        out.append(read_table(path, cols))
    return pd.concat(out, axis=1)


def block_group_counts(t: pd.DataFrame) -> pd.DataFrame:
    """Per block group: the four count fields and the median income, from the raw table columns."""
    owner = t["B25003_E002"].fillna(0.0)
    renter = t["B25003_E003"].fillna(0.0)
    households = owner + renter
    burden = t[["B25070_E007", "B25070_E008", "B25070_E009", "B25070_E010"]].fillna(0.0).sum(axis=1)
    units = t["B25024_E001"].fillna(0.0)
    detached_share = (t["B25024_E002"].fillna(0.0) / units.where(units > 0)).clip(0, 1).fillna(0.0)
    return pd.DataFrame({
        "acs_owner": owner, "acs_renter": renter, "acs_burden": np.minimum(burden, renter),
        "acs_detached": households * detached_share, "acs_income": t["B19013_E001"],
    })


def load_boundaries(cache: Path, state: str, crs: str, extent: tuple, year: int = VINTAGE) -> gpd.GeoDataFrame:
    """The state's block groups that touch ``extent`` (a projected box), in ``crs``, with a ``GEOID`` column."""
    zpath = download(TIGER_URL.format(year=year, state=state), cache / f"tl_{year}_{state}_bg.zip")
    with zipfile.ZipFile(zpath) as z:
        shp = next(n for n in z.namelist() if n.endswith(".shp"))
    gdf = gpd.read_file(f"zip://{zpath}!{shp}", columns=["GEOID", "geometry"])
    gdf = gdf.to_crs(crs)
    gdf = gdf[gdf.intersects(box(*extent))].reset_index(drop=True)
    return gdf[["GEOID", "geometry"]]


# ---------------------------------------------------------------------------------------- spreading
def overlaps(g: raster.FineGrid, geoms: list) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
    """Where block groups meet cells: parallel arrays ``cell`` (south-first, row-major), ``bg`` (index into
    ``geoms``) and ``frac`` (share of the cell's area inside that block group)."""
    from rasterio import features

    ids = np.zeros((g.h, g.w), dtype="int32")
    shapes = [(geom, k + 1) for k, geom in enumerate(geoms) if geom is not None and not geom.is_empty]
    if shapes:
        ids = features.rasterize(shapes, out_shape=(g.h, g.w), transform=g.transform, fill=0, dtype="int32")
    ids = ids[: g.ny * g.k, : g.nx * g.k]
    r, c = np.indices(ids.shape)
    cell = ((g.ny - 1 - r // g.k) * g.nx + c // g.k).ravel()
    bg = ids.ravel() - 1
    keep = bg >= 0
    key = cell[keep].astype(np.int64) * (len(geoms) + 1) + bg[keep]
    uniq, counts = np.unique(key, return_counts=True)
    return (uniq // (len(geoms) + 1)).astype(np.int64), (uniq % (len(geoms) + 1)).astype(np.int64), \
        counts.astype(np.float64) / (g.k * g.k)


def spread(n: int, cell: np.ndarray, bg: np.ndarray, frac: np.ndarray, floor: np.ndarray,
           counts: dict[str, np.ndarray], income: np.ndarray, scale: np.ndarray) -> dict[str, np.ndarray]:
    """Spread block-group values onto ``n`` cells.

    ``cell``/``bg``/``frac`` are the overlaps from :func:`overlaps`, ``floor`` the residential floor area of each
    cell, ``counts`` the per-block-group totals to split, ``income`` each block group's median (NaN where
    suppressed) and ``scale`` the share of each block group inside the extent. A count is split by ``frac * floor``,
    or by ``frac`` alone where the block group has no residential floor area in the extent. Income goes whole to
    each cell from the block group with the most floor-weighted overlap there.
    """
    nbg = len(scale)
    w = frac * floor[cell]
    total = np.bincount(bg, weights=w, minlength=nbg)
    area_only = total[bg] <= 0
    w = np.where(area_only, frac, w)
    total = np.bincount(bg, weights=w, minlength=nbg)
    share = w / total[bg]
    out = {k: np.bincount(cell, weights=share * scale[bg] * np.nan_to_num(v[bg]), minlength=n).astype(np.float32)
           for k, v in counts.items()}
    # Median income: the block group with the largest weight in each cell. Order by (cell, weight) and keep the last.
    order = np.lexsort((w, cell))
    last = np.r_[cell[order][1:] != cell[order][:-1], True]
    pick = order[last]
    inc = np.zeros(n, np.float32)
    val = income[bg[pick]]
    inc[cell[pick]] = np.where(np.isfinite(val), val, 0.0).astype(np.float32)
    out["acs_income"] = inc
    return out


def extent_share(geoms: gpd.GeoSeries, extent: tuple) -> np.ndarray:
    """Share of each block group's area inside the extent (1 for one wholly inside)."""
    clip = box(*extent)
    area = geoms.area.to_numpy()
    inside = geoms.intersection(clip).area.to_numpy()
    return np.where(area > 0, inside / np.where(area > 0, area, 1.0), 0.0)


# ---------------------------------------------------------------------------------------- bundles
def resident_summary(arrays: dict[str, np.ndarray], pop0: np.ndarray) -> dict:
    """The parts of the manifest entry that weigh the ACS estimates by residents: recomputed when ``pop0`` changes."""
    households = round(float(arrays["acs_owner"].sum() + arrays["acs_renter"].sum()))
    income = arrays["acs_income"]
    has = (income > 0) & (pop0 > 0)
    med = float(np.median(np.repeat(income[has], np.maximum(pop0[has], 1).astype(int)))) if has.any() else 0.0
    residents = round(float(pop0.sum()))
    return {"medianIncome": round(med), "residents": residents,
            "residentsPerHousehold": round(residents / households, 2) if households else 0.0}


def summary(arrays: dict[str, np.ndarray], pop0: np.ndarray, nbg: int, matched: int) -> dict:
    """Manifest entry: the vintage, the method and the totals the fields add up to."""
    hh = float(arrays["acs_owner"].sum() + arrays["acs_renter"].sum())
    renters = float(arrays["acs_renter"].sum())
    return {
        "vintage": f"{PERIOD} 5-year (summary files {VINTAGE})",
        "tables": {"B25003": "tenure", "B25070": "gross rent as a share of income", "B25024": "units in structure",
                   "B19013": "median household income"},
        "source": "Census Bureau ACS table-based summary files; TIGER/Line block groups",
        "blockGroups": nbg, "withData": matched,
        "households": round(hh), "renterShare": round(renters / hh, 4) if hh else 0.0,
        "burdenedRenterShare": round(float(arrays["acs_burden"].sum()) / renters, 4) if renters else 0.0,
        "method": NOTE,
        **resident_summary(arrays, pop0),
    }


def add_acs(slug: str, out_dir: Path, cache_root: Path, tables: pd.DataFrame | None = None) -> dict:
    """Add the ``acs_*`` fields to the bundle ``out_dir/slug`` without rebuilding it. Replaces them when already
    present. Returns the manifest's ``acs`` summary. ``tables`` is :func:`load_tables` (read once for many cities)."""
    root = out_dir / slug
    mf_path = root / "manifest.json"
    manifest = json.loads(mf_path.read_text())
    nx, ny, cell_size = manifest["nx"], manifest["ny"], manifest["cellSize"]
    n = nx * ny
    names: list[str] = manifest["fields"]
    raw = np.fromfile(root / "cells.bin", dtype="<f4")
    if raw.size != n * len(names):
        raise RuntimeError(f"{slug}: cells.bin holds {raw.size} values, expected {n * len(names)}")
    arrays = {k: raw[i * n:(i + 1) * n] for i, k in enumerate(names)}
    extent = tuple(manifest["extent"])
    cache = cache_root / "acs"
    if tables is None:
        tables = load_tables(cache)
    bgs = load_boundaries(cache, str(manifest["placeFips"])[:2], manifest["crs"], extent)
    g = raster.FineGrid(extent, 10.0, cell_size)
    if (g.nx, g.ny) != (nx, ny):
        raise RuntimeError(f"{slug}: grid {g.nx}x{g.ny} does not match the bundle's {nx}x{ny}")
    per_bg = block_group_counts(tables.reindex(bgs["GEOID"]))
    has_data = tables.reindex(bgs["GEOID"])["B25003_E001"].notna().to_numpy()
    cell, bg, frac = overlaps(g, list(bgs.geometry))
    scale = extent_share(bgs.geometry, extent)
    new = spread(n, cell, bg, frac, arrays["floor_res"], {k: per_bg[k].to_numpy() for k in FIELDS[:4]},
                 per_bg["acs_income"].to_numpy(), scale)
    new = {k: new[k] for k in FIELDS}
    kept = [k for k in names if k not in new]
    tmp = root / "cells.bin.tmp"
    with open(tmp, "wb") as fh:
        for k in kept:
            fh.write(np.ascontiguousarray(arrays[k], dtype="<f4").tobytes())
        for k in new:
            fh.write(np.ascontiguousarray(new[k], dtype="<f4").tobytes())
    tmp.replace(root / "cells.bin")
    info = summary(new, arrays["pop0"], len(bgs), int(has_data.sum()))
    manifest["fields"] = kept + list(new)
    manifest["acs"] = info
    mf_path.write_text(json.dumps(manifest, indent=1))
    print(f"[acs] {slug}: {len(bgs)} block groups; {info['households']:,} households vs {info['residents']:,} "
          f"residents ({info['residentsPerHousehold']} each); renters {info['renterShare']:.1%}, "
          f"burdened {info['burdenedRenterShare']:.1%}, median income ${info['medianIncome']:,}")
    return info


def main() -> None:
    from .cli import PRESETS

    ap = argparse.ArgumentParser(description="Add ACS block-group demographics (acs_* fields) to existing city bundles")
    ap.add_argument("--city", choices=sorted(PRESETS), help="One preset city")
    ap.add_argument("--all", action="store_true", help="Every preset city")
    ap.add_argument("--out", default="web/public/data", type=Path)
    ap.add_argument("--cache", default=".cache", type=Path)
    a = ap.parse_args()
    slugs = list(PRESETS) if a.all else [a.city or "boulder"]
    tables = load_tables(a.cache / "acs")
    failed = []
    for slug in slugs:
        try:
            add_acs(slug, a.out, a.cache, tables)
        except Exception as e:  # noqa: BLE001 - report every city, leave a failed one untouched
            failed.append(slug)
            print(f"[acs] {slug} FAILED: {type(e).__name__}: {e}")
    if failed:
        raise SystemExit(f"acs fields failed for: {', '.join(failed)}")


if __name__ == "__main__":
    main()
