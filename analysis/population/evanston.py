"""Why is Evanston, IL so far under its 2020 Census count? (#167, task 1)

Candidate causes, each tested with numbers (the modeled population is `pop0` inside the bundle's city mask):

  1. the city mask against the Census place (TIGER 2020);
  2. a border mismatch with Chicago and Skokie: modeled people in mask cells outside the place, and place buildings in
     cells outside the mask;
  3. OSM building coverage, by replaying the pipeline with Overture footprints added where OSM has none, and by
     counting buildings and footprint area against ACS housing units;
  4. levels tags (how many residential buildings carry one) and the default levels, through `occ.population`;
  5. group quarters (Northwestern): modeled dormitory residents against the ACS group-quarters count.

Usage: CITYMORPH_BUNDLES=<scratch bundles> CITYMORPH_OSM_CACHE=<cache> python analysis/population/evanston.py
Writes results/evanston_causes.json.
"""

from __future__ import annotations

import json
from pathlib import Path

import geopandas as gpd
import numpy as np
import occ
import shapely
from citymorph_pipeline import build, overture
from lib import acs_table, load_bundle, place_fraction, place_polygon

OUT = Path(__file__).resolve().parent / "results"
SLUG = "evanston"
CENSUS = 78110  # PL 94-171, see cities.py


def main() -> None:
    m, f = load_bundle(SLUG)
    m["placeFips"] = "1724582"
    place, info = place_polygon(m)
    poly = place.geometry.iloc[0]
    pf = place_fraction(m, place)
    mask = f["city"] > 0.5
    cell_km2 = (m["cellSize"] / 1000) ** 2
    r: dict = {"census2020": CENSUS, "tiger_land_km2": info["aland"] / 1e6, "tiger_water_km2": info["awater"] / 1e6}

    # --- 1 and 2: mask and border ---------------------------------------------------------------
    r["mask_km2"] = float(mask.sum() * cell_km2)
    r["mask_in_place_km2"] = float(np.where(mask, pf, 0).sum() * cell_km2)
    r["place_outside_mask_km2"] = float((pf * ~mask).sum() * cell_km2)
    r["mask_outside_place_km2"] = r["mask_km2"] - r["mask_in_place_km2"]

    out: dict[bool, dict] = {}
    for fill in (False, True):
        b, _, _ = occ.classified(SLUG, fill)
        pts = b.geometry.representative_point()
        b["in_place"] = shapely.contains_xy(poly, pts.x.to_numpy(), pts.y.to_numpy())
        res = b[b["kind"] == "res"]
        rm, rp = res[res["in_mask"]], res[res["in_place"]]
        # a Chicago-side example: residents in mask cells that lie outside the place
        o = {
            "res_buildings_in_place": len(rp), "buildings_in_place": int(b["in_place"].sum()),
            "footprint_km2_in_place": float(b.loc[b["in_place"], "footprint"].sum() / 1e6),
            "residents_mask": float(rm["residents"].sum()),
            "residents_place": float(rp["residents"].sum()),
            "residents_mask_outside_place": float(rm.loc[~rm["in_place"], "residents"].sum()),
            "residents_place_outside_mask": float(rp.loc[~rp["in_mask"], "residents"].sum()),
            "tagged_levels_share_res_in_place": float(rp["tagged"].mean()),
            "by_type_in_place": {k: {"buildings": int(v["n"]), "residents": float(v["pop"])}
                                 for k, v in rp.groupby("building").agg(n=("residents", "size"), pop=("residents", "sum"))
                                 .sort_values("pop", ascending=False).head(8).iterrows()},
        }
        a = occ.aggregate(SLUG, fill)
        o["pop_new"], o["pop_old"] = occ.population(a, occ.NEW), occ.population(a, occ.OLD)
        o["sensitivity"] = {
            "untyped (and other) default 2.0 levels": occ.population(a, occ.Theta(lv_other=2.0)),
            "untyped default 1.0 level": occ.population(a, occ.Theta(lv_other=1.0)),
            "house 1.6 levels, apartments 3.0": occ.population(a, occ.Theta(lv_house=1.6, lv_apt=3.0)),
            "attached rate 40 m2 (detached 110)": occ.population(a, occ.Theta(per_att=40.0)),
            "detached rate 90 m2 (attached 48)": occ.population(a, occ.Theta(per_det=90.0)),
        }
        out[fill] = o
    r["osm_only"], r["with_overture"] = out[False], out[True]
    ov = gpd.read_parquet(occ.OV_CACHE / SLUG / f"overture_buildings_{overture.RELEASE}.parquet")
    r["overture_footprints_in_extent"] = len(ov)
    r["overture_from_osm"] = int((ov["dataset"] == "OpenStreetMap").sum())
    r["overture_by_dataset"] = {k: int(v) for k, v in ov["dataset"].value_counts().items()}
    bld = gpd.read_parquet(occ.OSM_CACHE / SLUG / "osm_buildings.parquet")
    r["osm_buildings_in_extent"] = len(bld)
    r["osm_levels_tag_share_all_buildings"] = float(bld["building:levels"].notna().mean())

    # --- 3 and 5: ACS counts ----------------------------------------------------------------------
    fips = m["placeFips"]
    acs = {t: acs_table(t) for t in ("b01003", "b26001", "b25001", "b25003", "b25010", "b25033")}
    r["acs_pop"] = float(acs["b01003"].loc[fips, "B01003_E001"])
    r["acs_gq"] = float(acs["b26001"].loc[fips, "B26001_E001"])
    r["acs_gq_moe"] = float(acs["b26001"].loc[fips, "B26001_M001"])
    r["acs_housing_units"] = float(acs["b25001"].loc[fips, "B25001_E001"])
    r["acs_households"] = float(acs["b25003"].loc[fips, "B25003_E001"])
    t33 = acs["b25033"].loc[fips]
    r["acs_pop_1unit_mobile"] = float(t33["B25033_E003"] + t33["B25033_E009"] + t33["B25033_E006"] + t33["B25033_E007"]
                                      + t33["B25033_E012"] + t33["B25033_E013"])
    r["acs_pop_2plus_units"] = float(t33["B25033_E004"] + t33["B25033_E010"] + t33["B25033_E005"] + t33["B25033_E011"])
    for key in ("osm_only", "with_overture"):
        o = r[key]
        o["res_buildings_per_housing_unit"] = o["res_buildings_in_place"] / r["acs_housing_units"]
    # dorm and class split of the filled model, inside the place
    for fill, key in ((False, "osm_only"), (True, "with_overture")):
        b, _, _ = occ.classified(SLUG, fill)
        pts = b.geometry.representative_point()
        inp = shapely.contains_xy(poly, pts.x.to_numpy(), pts.y.to_numpy())
        rp = b[(b["kind"] == "res") & inp]
        dorm = rp["building"] == "dormitory"
        dense = (rp["building"].isin(build.ATTACHED) | (rp["levels"] >= 3)) & ~dorm
        r[key]["dorm_residents"] = float(rp.loc[dorm, "residents"].sum())
        r[key]["dense_residents"] = float(rp.loc[dense, "residents"].sum())
        r[key]["sparse_residents"] = float(rp.loc[~dense & ~dorm, "residents"].sum())
    (OUT / "evanston_causes.json").write_text(json.dumps(r, indent=1))
    print(json.dumps(r, indent=1))


if __name__ == "__main__":
    main()
