"""FEMA NFHL coverage per city: share of the extent with a mapped flood zone, by zone class.

Reads every NFHL "Flood Hazard Zones" polygon (layer 28, including minimal-hazard X) over each
bundle extent, rasterizes it on the bundle grid, and compares with the bundle's flood fields.
Also reports effective dates of the FIRM panels (layer 3).  Usage: python flood.py
"""
import json
import time

import geopandas as gpd
import numpy as np
import requests
from common import OUT, RAW, cities, load
from rasterio.features import rasterize
from rasterio.transform import from_origin
from shapely.geometry import box

NFHL = "https://hazards.fema.gov/arcgis/rest/services/public/NFHL/MapServer/"


def query(layer, env, fields, geometry=True, offset_deg=0.0003):
    feats, off, page = [], 0, 500
    while True:
        p = {"where": "1=1", "geometry": ",".join(map(str, env)), "geometryType": "esriGeometryEnvelope",
             "inSR": 4326, "outSR": 4326, "spatialRel": "esriSpatialRelIntersects", "outFields": fields,
             "returnGeometry": str(geometry).lower(), "f": "geojson", "resultOffset": off,
             "resultRecordCount": page}
        if geometry:
            p["maxAllowableOffset"] = offset_deg
        for attempt in range(5):
            try:
                r = requests.get(NFHL + f"{layer}/query", params=p, timeout=300)
                r.raise_for_status()
                got = r.json().get("features", [])
                break
            except (requests.RequestException, ValueError):
                if attempt == 4:
                    raise
                time.sleep(5 * (attempt + 1))
        feats += got
        if len(got) < page:
            return feats
        off += len(got)


def tiles(b, dx=0.06, dy=0.05):
    x0, y0, x1, y1 = b
    nx, ny = max(1, int(np.ceil((x1 - x0) / dx))), max(1, int(np.ceil((y1 - y0) / dy)))
    return [(x0 + (x1 - x0) * i / nx, y0 + (y1 - y0) * j / ny, x0 + (x1 - x0) * (i + 1) / nx,
             y0 + (y1 - y0) * (j + 1) / ny) for i in range(nx) for j in range(ny)]


def zones(slug, m):
    path = RAW / f"nfhl_all_{slug}.parquet"
    if path.exists():
        return gpd.read_parquet(path)
    b = gpd.GeoSeries([box(*m["extent"])], crs=m["crs"]).to_crs(4326).total_bounds
    feats = []
    for t in tiles(b):
        feats += query(28, t, "FLD_ZONE,ZONE_SUBTY,SFHA_TF,STUDY_TYP,DFIRM_ID")
    if not feats:
        g = gpd.GeoDataFrame({"FLD_ZONE": []}, geometry=[], crs=4326)
    else:
        g = gpd.GeoDataFrame.from_features(feats, crs=4326)
    g = g.to_crs(m["crs"])
    g["geometry"] = g.geometry.make_valid()
    g.to_parquet(path)
    return g


def panels(slug, m):
    b = gpd.GeoSeries([box(*m["extent"])], crs=m["crs"]).to_crs(4326).total_bounds
    feats = query(3, tuple(b), "FIRM_PAN,PANEL_TYP,EFF_DATE,PNP_REASON", geometry=False)
    return [f["properties"] for f in feats]


def main():
    out = {}
    for slug in cities():
        m, f = load(slug)
        g = zones(slug, m)
        nx, ny = m["nx"], m["ny"]
        x0, y0, x1, y1 = m["extent"]
        tr = from_origin(x0, y1, 100, 100)
        z = (g["FLD_ZONE"].fillna("").str.upper() if len(g) else g.get("FLD_ZONE"))
        sub = (g["ZONE_SUBTY"].fillna("").str.upper() if len(g) else z)
        unstudied = z.isin(["D", "AREA NOT INCLUDED"]) | sub.str.contains("NOT INCLUDED") if len(g) else z
        mapped = g[~unstudied] if len(g) else g
        mk = lambda gg: (rasterize([(s, 1) for s in gg.geometry if not s.is_empty], out_shape=(ny, nx), transform=tr,  # noqa: E731
                                   fill=0, dtype="uint8", all_touched=False) if len(gg) else np.zeros((ny, nx), "uint8"))
        covered = np.flipud(mk(mapped)).astype(bool)
        d_only = np.flipud(mk(g[unstudied])).astype(bool) if len(g) else np.zeros((ny, nx), bool)
        sfha100 = (f["flood_fw"] + f["flood_100"]) > 0.5
        any_haz = ((f["flood_fw"] + f["flood_100"] + f["flood_500"]) > 0.5)
        pans = panels(slug, m)
        eff = sorted({int(p["EFF_DATE"]) for p in pans if p.get("EFF_DATE") and p["EFF_DATE"] > 0})
        out[slug] = {
            "extent_km2": float(nx * ny * 0.01),
            "mapped_share": float(covered.mean()),
            "unmapped_share": float(1 - covered.mean()),
            "zone_d_or_not_included_share": float(d_only.mean()),
            "hazard_cell_share_100yr_or_floodway": float(sfha100.mean()),
            "hazard_cell_share_any_incl_500yr": float(any_haz.mean()),
            "hazard_cells_outside_mapped": int((any_haz & ~covered).sum()),
            "baseline_residents_unmapped_share": float(f["pop0"][~covered].sum() / f["pop0"].sum()),
            "baseline_residents_in_100yr_or_floodway_share": float(f["pop0"][sfha100].sum() / f["pop0"].sum()),
            "polygons": int(len(g)),
            "panel_types": sorted({p["PANEL_TYP"] for p in pans}),
            "panels_outside_study_area": int(sum(1 for p in pans if p.get("PNP_REASON") == "OUTSIDE STUDY AREA")),
            "panel_effective_years": sorted({int(1970 + e / 31556952000) for e in eff}),
        }
        print(slug, json.dumps(out[slug]))
    (OUT / "flood.json").write_text(json.dumps(out, indent=1))


if __name__ == "__main__":
    main()
