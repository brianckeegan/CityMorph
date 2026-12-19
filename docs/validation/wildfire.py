"""Overlay recent fire perimeters on the wildfire hazard fields in a city bundle.

Perimeters: NIFC WFIGS Interagency Fire Perimeters (ArcGIS FeatureServer, public).
Usage: python wildfire.py   (writes wildfire.json next to this file)
"""
import json
import urllib.parse
import urllib.request

import geopandas as gpd
import numpy as np
from common import OUT, RAW, load
from rasterio.features import rasterize
from rasterio.transform import from_origin
from shapely.geometry import box

WFIGS = ("https://services3.arcgis.com/T4QMspbfLg3qTGWY/arcgis/rest/services/"
         "WFIGS_Interagency_Perimeters/FeatureServer/0/query")
WRC = ("https://imagery.geoplatform.gov/iipp/rest/services/Fire_Aviation/"
       "USFS_EDW_RMRS_WRC_CommunityWildfireRiskReductionZones4/ImageServer/exportImage")
ZONES = {0: "Minimal exposure", 1: "Indirect exposure", 2: "Direct exposure",
         3: "Wildfire transmission zone", 4: "Water / not applicable"}
FIRES = [  # slug, name filter, state, county, discovery year
    ("boulder", "Marshall", "US-CO", "Boulder", 2021),
    ("pasadena", "Eaton", "US-CA", "Los Angeles", 2025),
]


def get(url, **q):
    with urllib.request.urlopen(url + "?" + urllib.parse.urlencode(q), timeout=120) as r:
        return r.read()


def perimeter(name, state, county, year):
    path = RAW / f"perimeter_{name}_{year}.geojson"
    if not path.exists():
        where = (f"poly_IncidentName = '{name}' AND attr_POOState = '{state}' AND attr_POOCounty = '{county}' "
                 f"AND attr_FireDiscoveryDateTime >= DATE '{year}-01-01' "
                 f"AND attr_FireDiscoveryDateTime < DATE '{year + 1}-01-01'")
        path.write_bytes(get(WFIGS, where=where, outFields="*", outSR=4326, f="geojson"))
    g = gpd.read_file(path)
    assert len(g) >= 1, f"no perimeter for {name}"
    return g


def class_shares(weights, labels, names):
    tot = weights.sum()
    return {n: float(weights[labels == i].sum() / tot) for i, n in enumerate(names)}


def main():
    results = {}
    for slug, name, state, county, year in FIRES:
        m, f = load(slug)
        per = perimeter(name, state, county, year)
        crs = m["crs"]
        xmin, ymin, xmax, ymax = m["extent"]
        poly = per.to_crs(crs)
        info = {"perimeter_records": len(per), "perimeter_category": sorted(set(per["poly_FeatureCategory"])),
                "perimeter_acres": float(per["poly_GISAcres"].sum()),
                "discovery": str(per["attr_FireDiscoveryDateTime"].iloc[0])}
        poly_in = poly.geometry.union_all()
        info["fraction_of_perimeter_inside_extent"] = float(poly_in.intersection(box(*m["extent"])).area / poly_in.area)
        # burned fraction per 100 m cell via a 10 m raster
        sub = 10
        nx, ny = m["nx"], m["ny"]
        r = rasterize([(poly_in, 1)], out_shape=(ny * 100 // sub, nx * 100 // sub),
                      transform=from_origin(xmin, ymax, sub, sub), fill=0, dtype="uint8")
        k = 100 // sub
        burned = np.flipud(r.reshape(ny, k, nx, k).mean(axis=(1, 3)))  # row 0 = south
        valid = np.isfinite(f["fire_bp"])
        # --- bundle classes: direct / transmission / other (fractions per cell are exact shares) ---
        direct, trans = f["fire_direct"], f["fire_wild"]
        other = np.clip(1 - direct - trans, 0, 1)
        tab = {}
        for label, w in (("Direct exposure", direct), ("Wildfire transmission zone", trans),
                         ("Indirect, minimal or water", other)):
            tab[label] = {"burned_share": float((burned * w).sum() / burned.sum()),
                          "extent_share": float(w.sum() / w.size)}
        info["zone_shares"] = tab
        # --- burn probability index: classes by percentile of the whole extent ---
        for fld in ("fire_bp", "fire_rps"):
            v = f[fld]
            q = np.percentile(v, [70, 90])
            cls = np.digitize(v, q)  # 0 = bottom 70 %, 1 = next 20 %, 2 = top 10 %
            names = ["Lowest 70% of cells", "Next 20%", "Top 10% of cells"]
            t = {}
            for i, n in enumerate(names):
                t[n] = {"burned_share": float(burned[cls == i].sum() / burned.sum()),
                        "extent_share": float((cls == i).mean())}
            info[fld + "_percentile_classes"] = t
            info[fld + "_mean_burned_vs_extent"] = [float((burned * v).sum() / burned.sum()), float(v.mean())]
        # --- structures: footprint centroids inside the perimeter, class of their cell ---
        b = json.loads((DATA_PATH(slug) / "buildings.json").read_text())
        co = np.array(b["coords"]).reshape(-1, 2)
        starts = np.array(b["starts"] + [len(b["coords"]) // 2])
        cx = np.add.reduceat(co[:, 0], starts[:-1]) / np.diff(starts)
        cy = np.add.reduceat(co[:, 1], starts[:-1]) / np.diff(starts)
        kind = np.array(b["kind"])
        ix = np.clip((cx // 100).astype(int), 0, nx - 1)
        iy = np.clip((cy // 100).astype(int), 0, ny - 1)
        pts = gpd.GeoSeries(gpd.points_from_xy(cx + xmin, cy + ymin), crs=crs)
        inside = pts.within(poly_in).to_numpy()
        cell_cls = np.where(direct[iy, ix] >= np.maximum(trans[iy, ix], other[iy, ix]), 0,
                            np.where(trans[iy, ix] >= other[iy, ix], 1, 2))
        names = ["Direct exposure", "Wildfire transmission zone", "Indirect, minimal or water"]
        st = {"all_structures_in_extent": int(len(kind)), "structures_in_perimeter": int(inside.sum()),
              "residential_in_perimeter": int((inside & (kind == 0)).sum())}
        for sel, lab in ((inside, "burned_structures"), (inside & (kind == 0), "burned_residential")):
            st[lab] = {n: float((cell_cls[sel] == i).mean()) for i, n in enumerate(names)}
        st["all_structures"] = {n: float((cell_cls == i).mean()) for i, n in enumerate(names)}
        st["residential_all"] = {n: float((cell_cls[kind == 0] == i).mean()) for i, n in enumerate(names)}
        info["structures"] = st
        # --- residents (baseline estimate) in burned cells ---
        pop = f["pop0"]
        info["baseline_residents_in_burned_cells"] = float((burned * pop).sum())
        # --- raw 30 m four-class zones inside the perimeter (not the 100 m bundle) ---
        info["raw_30m_zones"] = raw_zones(poly_in.intersection(box(*m["extent"])), crs, slug, name, year)
        results[f"{name} ({slug}, {year})"] = info
        print(json.dumps({name: info}, indent=1)[:4000])
    (OUT / "wildfire.json").write_text(json.dumps(results, indent=1))


def DATA_PATH(slug):
    from common import DATA
    return DATA / slug


def raw_zones(geom, crs, slug, name, year):
    """Four-class zones read straight from the service at 30 m, counted inside the perimeter."""
    from io import BytesIO

    from rasterio.io import MemoryFile
    epsg = int(crs.split(":")[1])
    x0, y0, x1, y1 = geom.bounds
    x0, y0 = np.floor(x0 / 30) * 30, np.floor(y0 / 30) * 30
    w, h = int(np.ceil((x1 - x0) / 30)), int(np.ceil((y1 - y0) / 30))
    path = RAW / f"zones30_{slug}_{year}.tif"
    if not path.exists():
        path.write_bytes(get(WRC, bbox=f"{x0},{y0},{x0 + 30 * w},{y0 + 30 * h}", bboxSR=epsg, imageSR=epsg,
                             size=f"{w},{h}", format="tiff", interpolation="RSP_NearestNeighbor", f="image"))
    with MemoryFile(path.read_bytes()) as mem, mem.open() as ds:
        z = ds.read(1)
    mask = rasterize([(geom, 1)], out_shape=z.shape, transform=from_origin(x0, y0 + 30 * h, 30, 30), fill=0,
                     dtype="uint8").astype(bool)
    vals, cnt = np.unique(z[mask], return_counts=True)
    burned = {ZONES.get(int(v), str(v)): float(c / cnt.sum()) for v, c in zip(vals, cnt, strict=True)}
    vals, cnt = np.unique(z, return_counts=True)
    whole = {ZONES.get(int(v), str(v)): float(c / cnt.sum()) for v, c in zip(vals, cnt, strict=True)}
    return {"burned_share": burned, "bbox_share": whole, "burned_pixels": int(mask.sum())}


if __name__ == "__main__":
    main()
