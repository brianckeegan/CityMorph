"""Optional building-footprint gap fill from Overture Maps (``--fill-buildings overture``).

OpenStreetMap building coverage is uneven: Baton Rouge maps about 20,000 buildings where Overture
holds some 160,000 more, contributed by Esri Community Maps (parish and county data) and
Microsoft ML Buildings. The fill adds an Overture footprint only where OpenStreetMap has no building
there; OSM buildings are never replaced or altered.

The Overture parquet files are read in place over HTTPS with DuckDB (row-group statistics on the
``bbox`` column keep the download to a few megabytes), then cached as one small parquet file per city.
DuckDB is an optional dependency: ``pip install "civicmorph-pipeline[overture]"``.
"""

from __future__ import annotations

import json
import re
from pathlib import Path

import geopandas as gpd
import numpy as np
import pandas as pd
import shapely

# Overture keeps only the last few monthly releases online, so this pin eventually has to move;
# a city already cached keeps its footprints (the file name carries the release).
RELEASE = "2026-11-18.0"
BUCKET = "https://overturemaps-us-west-2.s3.amazonaws.com/"
PREFIX = f"release/{RELEASE}/theme=buildings/type=building/"

# An Overture footprint is dropped when more than this share of its area already holds an OSM building.
MAX_OVERLAP = 0.10

# Overture ``class`` values that mean the same as the OSM ``building`` tag of that name.
KNOWN_CLASSES = {
    "house", "detached", "residential", "apartments", "semidetached_house", "terrace", "dormitory",
    "bungalow", "duplex", "cabin", "townhouse", "static_caravan", "commercial", "retail", "office",
    "industrial", "warehouse", "university", "school", "hospital", "church", "hotel", "public",
    "garage", "garages", "shed", "roof", "carport", "hut", "greenhouse", "ruins", "construction",
    "parking", "transformer_tower", "storage_tank", "silo", "kiosk", "bridge", "toilets", "service",
}


def _list_files() -> list[str]:
    import requests

    keys: list[str] = []
    token = None
    while True:
        url = f"{BUCKET}?list-type=2&prefix={PREFIX}" + (f"&continuation-token={token}" if token else "")
        r = requests.get(url, timeout=60)
        r.raise_for_status()
        keys += re.findall(r"<Key>([^<]+\.parquet)</Key>", r.text)
        m = re.search(r"<NextContinuationToken>([^<]+)</NextContinuationToken>", r.text)
        if not m:
            return [BUCKET + k for k in keys]
        token = m.group(1)


def query_rows(bounds: tuple[float, float, float, float], cache: Path) -> pd.DataFrame:
    """Overture building rows whose bbox meets ``bounds`` (west, south, east, north, degrees)."""
    try:
        import duckdb
    except ImportError as e:  # pragma: no cover - depends on the environment
        raise RuntimeError("--fill-buildings needs DuckDB: pip install 'civicmorph-pipeline[overture]'") from e
    listing = cache / f"overture_files_{RELEASE}.json"
    if listing.exists():
        files = json.loads(listing.read_text())
    else:
        files = _list_files()
        if not files:
            raise RuntimeError(f"Overture release {RELEASE} is no longer online; update overture.RELEASE")
        listing.write_text(json.dumps(files))
    w, s, e, n = bounds
    con = duckdb.connect()
    con.execute("install httpfs; load httpfs")
    # The geometry column is native GEOMETRY in recent DuckDB and WKB bytes in older ones.
    for geom in ("ST_AsWKB(geometry)", "geometry"):
        try:
            return con.execute(
                f"select {geom} as wkb, class, height, num_floors, sources[1].dataset as dataset, "
                f"sources[1].license as license from read_parquet(?) "
                f"where bbox.xmax >= ? and bbox.xmin <= ? and bbox.ymax >= ? and bbox.ymin <= ?",
                [files, w, e, s, n]).df()
        except duckdb.Error:
            if geom == "geometry":
                raise
    raise AssertionError("unreachable")


def rows_to_gdf(rows: pd.DataFrame, crs: str) -> gpd.GeoDataFrame:
    """OSM-shaped building rows (``building``, ``building:levels``, ``height``) in the study CRS."""
    geom = shapely.from_wkb(rows["wkb"].map(bytes).to_numpy()) if len(rows) else np.array([], dtype=object)
    cls = rows["class"].astype("string").str.lower() if len(rows) else pd.Series([], dtype="string")
    gdf = gpd.GeoDataFrame({
        "building": cls.where(cls.isin(KNOWN_CLASSES), "yes").fillna("yes").astype("string").to_numpy(),
        "building:levels": pd.to_numeric(rows["num_floors"]).round().astype("Int64").astype("string").to_numpy() if len(rows) else [],
        "height": rows["height"].astype("string").to_numpy() if len(rows) else [],
        "dataset": rows["dataset"].astype("string").to_numpy() if len(rows) else [],
        "license": rows["license"].astype("string").to_numpy() if len(rows) else [],
    }, geometry=geom, crs=4326)
    gdf = gdf[gdf.geometry.geom_type.isin(("Polygon", "MultiPolygon"))]
    return gdf.to_crs(crs).reset_index(drop=True)


def fetch_buildings(area, cache: Path) -> gpd.GeoDataFrame:
    """Overture footprints over the study extent, projected, cached under ``cache``."""
    path = cache / f"overture_buildings_{RELEASE}.parquet"
    if path.exists():
        return gpd.read_parquet(path)
    gdf = rows_to_gdf(query_rows(tuple(area.extent_wgs84.bounds), cache), area.crs)
    gdf = gdf[gdf.intersects(area.extent_gdf.geometry.iloc[0])].reset_index(drop=True)
    gdf.to_parquet(path)
    return gdf


def fill_gaps(osm: gpd.GeoDataFrame, overture: gpd.GeoDataFrame,
              max_overlap: float = MAX_OVERLAP) -> gpd.GeoDataFrame:
    """The Overture footprints that add a building: not from OSM itself (already in ``osm``) and with
    at most ``max_overlap`` of their area covered by an OSM building."""
    ov = overture[overture["dataset"].ne("OpenStreetMap").fillna(True)].reset_index(drop=True)
    if not len(ov) or not len(osm):
        return ov
    ov_idx, osm_idx = osm.sindex.query(ov.geometry.to_numpy(), predicate="intersects")
    covered = np.zeros(len(ov))
    if len(ov_idx):
        inter = shapely.area(shapely.intersection(ov.geometry.to_numpy()[ov_idx], osm.geometry.to_numpy()[osm_idx]))
        np.add.at(covered, ov_idx, inter)
    share = covered / np.maximum(ov.geometry.area.to_numpy(), 1e-9)
    return ov[share <= max_overlap].reset_index(drop=True)


def fill_buildings(osm: gpd.GeoDataFrame, overture: gpd.GeoDataFrame) -> tuple[gpd.GeoDataFrame, dict]:
    """``osm`` plus the Overture buildings it lacks, and a manifest record of what was added."""
    add = fill_gaps(osm, overture)
    cols = [c for c in osm.columns if c in add.columns]
    out = pd.concat([osm, add[cols]], ignore_index=True) if len(add) else osm
    out = gpd.GeoDataFrame(out, geometry="geometry", crs=osm.crs)
    info = {"source": "Overture Maps buildings", "release": RELEASE, "osmBuildings": len(osm), "added": len(add),
            "datasets": sorted({f"{d} ({lic})" for d, lic in zip(add["dataset"], add["license"], strict=True)})
            if len(add) else []}
    return out, info
