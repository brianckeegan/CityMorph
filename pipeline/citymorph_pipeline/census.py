"""Today's residents from the 2020 Census, block by block (issues #174 and #175).

``build`` estimates residents from building footprints and levels. That estimate is wrong wherever OpenStreetMap lacks
buildings, tags or levels, and no occupancy rule fixes every city (``analysis/population/REPORT.md``). The Census counted
people in every block, so this step replaces ``pop0`` with those counts and uses buildings only to place people inside a
block.

* **Counts**: ``POP100`` for every block, from the 2020 redistricting file (P.L. 94-171) of the city's state.
* **Shapes**: the TIGER/Line 2020 blocks of the counties the study area touches.
* **Placing**: a block's residents are spread over the 100 m cells it overlaps, in proportion to each cell's residential
  floor area (``floor_res``) times the share of the cell inside the block. A block with residents but no residential floor
  uses its other floor area (a dormitory or jail tagged as something else), then its streets, then its land. A block that the
  study area cuts through gives only the share of its area inside.

Neither file needs a key. Limits: the counts are for April 2020; the Census Bureau adds small random changes to block
counts to protect privacy, which cancel out over many blocks; and floor area says nothing certain about who lives where
*within* a block.

``add_census`` updates an existing bundle in place, like ``acs.add_acs``. Running it twice gives the same result. The
estimate from buildings stays in the manifest as ``residents.fromBuildings``.
"""

from __future__ import annotations

import argparse
import io
import json
import zipfile
from pathlib import Path

import geopandas as gpd
import numpy as np
import pandas as pd
from pyproj import Transformer
from shapely.geometry import box

from . import raster
from .acs import FIELDS as ACS_FIELDS
from .acs import download, extent_share, overlaps, resident_summary

PL_URL = ("https://www2.census.gov/programs-surveys/decennial/2020/data/01-Redistricting_File--PL_94-171/"
          "{folder}/{st}2020.pl.zip")
BLOCK_URL = ("https://www2.census.gov/geo/tiger/TIGER2020PL/STATE/{state}_{folder}/{county}/"
             "tl_2020_{county}_tabblock20.zip")
SOURCE = "U.S. Census Bureau 2020 Census redistricting data (P.L. 94-171) and TIGER/Line 2020 blocks"
NOTE = ("Residents are 2020 Census block counts, placed within each block by residential floor area. Jobs are estimated "
        "from OSM building footprints.")

#: State FIPS -> (name in the Census folders, postal code), for the states of the prebuilt cities.
STATES = {
    "04": ("Arizona", "az"), "06": ("California", "ca"), "08": ("Colorado", "co"), "09": ("Connecticut", "ct"),
    "22": ("Louisiana", "la"), "25": ("Massachusetts", "ma"), "26": ("Michigan", "mi"), "37": ("North_Carolina", "nc"),
    "41": ("Oregon", "or"), "55": ("Wisconsin", "wi"),
}


def read_blocks(path: Path, st: str) -> pd.DataFrame:
    """``pop``, ``lon`` and ``lat`` of every block in a state's redistricting file, indexed by the 15-digit GEOID."""
    rows = []
    with zipfile.ZipFile(path) as z, z.open(f"{st}geo2020.pl") as fh:
        for line in io.TextIOWrapper(fh, encoding="latin-1"):
            f = line.rstrip("\n").split("|")
            if f[2] == "750":  # summary level 750: block. The last fields are POP100, HU100, lat, lon, LSADC, two parts
                rows.append((f[8][-15:], int(f[-7]), float(f[-4]), float(f[-5])))
    return pd.DataFrame(rows, columns=["geoid", "pop", "lon", "lat"]).set_index("geoid")


def load_blocks(cache: Path, state: str, crs: str, extent: tuple) -> gpd.GeoDataFrame:
    """The 2020 blocks that touch ``extent`` (a projected box) in ``crs``, with their count ``pop``."""
    folder, st = STATES[state]
    counts = read_blocks(download(PL_URL.format(folder=folder, st=st), cache / f"{st}2020.pl.zip"), st)
    w, s, e, n = Transformer.from_crs(crs, 4326, always_xy=True).transform_bounds(*extent)
    near = counts[counts["lon"].between(w - 0.02, e + 0.02) & counts["lat"].between(s - 0.02, n + 0.02)]
    parts = []
    for county in sorted(set(near.index.str[:5])):
        z = download(BLOCK_URL.format(state=state, folder=folder.upper(), county=county),
                     cache / f"tl_2020_{county}_tabblock20.zip")
        parts.append(gpd.read_file(f"zip://{z}", columns=["GEOID20", "geometry"]).to_crs(crs))
    g = pd.concat(parts, ignore_index=True)
    g = g[g.intersects(box(*extent))].reset_index(drop=True)
    g["pop"] = counts["pop"].reindex(g["GEOID20"]).to_numpy()
    if g["pop"].isna().any():
        raise RuntimeError(f"{int(g['pop'].isna().sum())} blocks have no count in the redistricting file")
    return g


def place(n: int, cell: np.ndarray, block: np.ndarray, frac: np.ndarray, pop: np.ndarray,
          weights: list[np.ndarray]) -> np.ndarray:
    """Split each block's ``pop`` over its cells. ``cell``/``block``/``frac`` come from :func:`acs.overlaps`. The first of
    ``weights`` (one value per cell) that is above zero somewhere in the block decides the split; the last resort is area."""
    nb = len(pop)
    w = np.zeros(len(cell))
    left = np.ones(nb, bool)
    for layer in [*weights, np.ones(n)]:
        cand = frac * layer[cell]
        total = np.bincount(block, weights=cand, minlength=nb)
        use = left & (total > 0)
        w = np.where(use[block], cand / np.where(total > 0, total, 1.0)[block], w)
        left &= ~use
    return np.bincount(cell, weights=w * pop[block], minlength=n).astype(np.float32)


def add_census(slug: str, out_dir: Path, cache_root: Path) -> dict:
    """Replace ``pop0`` in the bundle ``out_dir/slug`` with 2020 Census block counts. Returns the ``residents`` record."""
    root = out_dir / slug
    mf_path = root / "manifest.json"
    m = json.loads(mf_path.read_text())
    n = m["nx"] * m["ny"]
    names: list[str] = m["fields"]
    raw = np.fromfile(root / "cells.bin", dtype="<f4")
    if raw.size != n * len(names):
        raise RuntimeError(f"{slug}: cells.bin holds {raw.size} values, expected {n * len(names)}")
    a = {k: raw[i * n:(i + 1) * n] for i, k in enumerate(names)}
    extent = tuple(m["extent"])
    g = raster.FineGrid(extent, 10.0, m["cellSize"])
    if (g.nx, g.ny) != (m["nx"], m["ny"]):
        raise RuntimeError(f"{slug}: grid {g.nx}x{g.ny} does not match the bundle's {m['nx']}x{m['ny']}")
    blocks = load_blocks(cache_root / "census", str(m["placeFips"])[:2], m["crs"], extent)
    pop = blocks["pop"].to_numpy(float) * extent_share(blocks.geometry, extent)
    cell, block, frac = overlaps(g, list(blocks.geometry))
    dry = np.clip(1.0 - a["water"], 0.0, 1.0)
    new = place(n, cell, block, frac, pop, [a["floor_res"], a["floor_nonres"], a["road"], dry])
    city = a["city"] > 0.5
    before = m.get("residents", {}).get("fromBuildings", m["baseline"]["population"])
    a["pop0"][:] = new  # a view of `raw`
    tmp = root / "cells.bin.tmp"
    raw.tofile(tmp)
    tmp.replace(root / "cells.bin")

    total = round(float(new[city].sum()))
    m["baseline"]["population"] = total
    m["residents"] = {"source": "census2020", "blocks": len(blocks), "fromBuildings": before,
                      "unplacedByFloor": round(float(pop.sum() - new[a["floor_res"] > 0].sum()))}
    if "acs" in m:
        m["acs"].update(resident_summary({k: a[k] for k in ACS_FIELDS}, a["pop0"]))
    m.pop("censusShortfall", None)
    m.pop("calibrateByDefault", None)
    m["assumptions"]["baselineNote"] = NOTE
    if SOURCE not in m["sources"]:
        m["sources"].append(SOURCE)
    mf_path.write_text(json.dumps(m, indent=1))
    print(f"[census] {slug}: {total:,} residents in the city footprint from {len(blocks):,} blocks "
          f"(place count {m.get('census2020') or 0:,}; estimated from buildings {before:,}); "
          f"{m['residents']['unplacedByFloor']:,} in the study area placed without residential floor area")
    return m["residents"]


def main() -> None:
    from .cli import PRESETS, write_index

    ap = argparse.ArgumentParser(description="Set today's residents from 2020 Census blocks in existing city bundles")
    ap.add_argument("--city", choices=sorted(PRESETS), help="One preset city")
    ap.add_argument("--all", action="store_true", help="Every preset city")
    ap.add_argument("--out", default="web/public/data", type=Path)
    ap.add_argument("--cache", default=".cache", type=Path)
    a = ap.parse_args()
    failed = []
    for slug in list(PRESETS) if a.all else [a.city or "boulder"]:
        try:
            add_census(slug, a.out, a.cache)
        except Exception as e:  # noqa: BLE001 - report every city, leave a failed one untouched
            failed.append(slug)
            print(f"[census] {slug} FAILED: {type(e).__name__}: {e}")
    write_index(a.out)
    if failed:
        raise SystemExit(f"census step failed for: {', '.join(failed)}")


if __name__ == "__main__":
    main()
