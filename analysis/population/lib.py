"""Shared helpers for the population diagnosis (#157): bundle loader, Census place polygons, ACS tables.

Reads the bundles with the layout in docs/architecture/data-bundle.md (`cells.bin` is one float32 array of
nx*ny values per field, concatenated in `manifest.fields` order, row 0 at the south) and rasterizes with the
pipeline's own `FineGrid`, so a "cell" here is the same cell as in the app.
"""

from __future__ import annotations

import json
import os
import sys
import zipfile
from pathlib import Path

import geopandas as gpd
import numpy as np
import pandas as pd

HERE = Path(__file__).resolve().parent
REPO = HERE.parents[1]
sys.path.insert(0, str(REPO / "pipeline"))

from citymorph_pipeline import raster

# Bundles: the committed ones, and a scratch folder (set CITYMORPH_BUNDLES) for the cities built for #167.
DATA = REPO / "web" / "public" / "data"
SCRATCH = Path(os.environ["CITYMORPH_BUNDLES"]) if "CITYMORPH_BUNDLES" in os.environ else None
# Downloads (TIGER, ACS) live in a gitignored folder.
DL = REPO / ".cache" / "population"
# The pipeline's per-city OSM cache (osm_buildings.parquet, osm_landuse.parquet). Set CITYMORPH_OSM_CACHE
# to the folder that holds `<slug>/`; the default is the repository's own `.cache`.
OSM_CACHE = Path(os.environ.get("CITYMORPH_OSM_CACHE", REPO / ".cache"))

ACS_BASE = "https://www2.census.gov/programs-surveys/acs/summary_file/2023/table-based-SF/data/5YRData/"
TIGER_PLACE = "https://www2.census.gov/geo/tiger/TIGER2020/PLACE/tl_2020_{state}_place.zip"

SLUGS = ["pasadena", "eugene", "tempe", "chapel-hill", "madison", "berkeley",
         "new-haven", "baton-rouge", "ann-arbor", "boulder", "cambridge", "fort-collins"]


def bundle_dir(slug: str) -> Path:
    """The scratch bundle if there is one (a #167 city, or a rebuild), else the committed bundle."""
    if SCRATCH is not None and (SCRATCH / slug / "manifest.json").exists():
        return SCRATCH / slug
    return DATA / slug


def load_bundle(slug: str) -> tuple[dict, dict[str, np.ndarray]]:
    base = bundle_dir(slug)
    m = json.loads((base / "manifest.json").read_text())
    n = m["nx"] * m["ny"]
    raw = np.fromfile(base / "cells.bin", dtype="<f4")
    assert raw.size == n * len(m["fields"]), (slug, raw.size, n, len(m["fields"]))
    if "placeFips" not in m:  # a city built with `--place` (a #167 hold-out) carries no Census metadata
        from cities import census_for, fips

        m["placeFips"], m["census2020"] = fips(slug), census_for(slug)
    return m, {f: raw[k * n:(k + 1) * n] for k, f in enumerate(m["fields"])}


def grid(m: dict) -> raster.FineGrid:
    g = raster.FineGrid(tuple(m["extent"]), 10.0, m["cellSize"])
    assert (g.nx, g.ny) == (m["nx"], m["ny"])
    return g


def _download(url: str, dest: Path) -> Path:
    import requests

    if dest.exists() and dest.stat().st_size > 0:
        return dest
    dest.parent.mkdir(parents=True, exist_ok=True)
    with requests.get(url, stream=True, timeout=300) as r:
        r.raise_for_status()
        with open(dest, "wb") as fh:
            fh.writelines(r.iter_content(1 << 20))
    return dest


def state_places(m: dict) -> gpd.GeoDataFrame:
    """Every 2020 TIGER place (incorporated and CDP) in the bundle's state, in the bundle CRS."""
    state = m["placeFips"][:2]
    z = _download(TIGER_PLACE.format(state=state), DL / f"tl_2020_{state}_place.zip")
    return gpd.read_file(f"zip://{z}").to_crs(m["crs"])[["GEOID", "NAME", "geometry"]]


def place_polygon(m: dict) -> tuple[gpd.GeoDataFrame, dict]:
    """The 2020 TIGER place of the bundle, projected to the bundle CRS, with its land and water area (m2)."""
    fips = m["placeFips"]
    state = fips[:2]
    z = _download(TIGER_PLACE.format(state=state), DL / f"tl_2020_{state}_place.zip")
    with zipfile.ZipFile(z) as zf:
        shp = next(n for n in zf.namelist() if n.endswith(".shp"))
    gdf = gpd.read_file(f"zip://{z}!{shp}")
    row = gdf[gdf["GEOID"] == fips]
    assert len(row) == 1, fips
    info = {"name": row["NAME"].iloc[0], "aland": float(row["ALAND"].iloc[0]), "awater": float(row["AWATER"].iloc[0])}
    return row.to_crs(m["crs"])[["geometry"]].reset_index(drop=True), info


def place_fraction(m: dict, place: gpd.GeoDataFrame) -> np.ndarray:
    """Share of each bundle cell inside the Census place (cells in the bundle's south-first order)."""
    g = grid(m)
    return g.agg(g.mask(place))


def acs_table(table: str) -> pd.DataFrame:
    """A table-based ACS 2019-2023 5-year summary file, place rows only, indexed by the 7-digit place FIPS."""
    p = _download(f"{ACS_BASE}acsdt5y2023-{table}.dat", DL / f"acsdt5y2023-{table}.dat")
    chunks = []
    for ch in pd.read_csv(p, sep="|", dtype={"GEO_ID": str}, chunksize=200_000):
        ch = ch[ch["GEO_ID"].str.startswith("1600000US")]
        if len(ch):
            chunks.append(ch)
    df = pd.concat(chunks)
    df.index = df.pop("GEO_ID").str[len("1600000US"):]
    return df.apply(pd.to_numeric, errors="coerce")
