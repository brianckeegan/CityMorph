"""Diagnose why modeled population (`pop0`) differs from the 2020 Census in the 12 bundles (#157, step 1).

For each city this script
  1. compares the bundle's city mask (`city` > 0.5, the pipeline's definition) with the 2020 TIGER place, and splits
     `pop0` into inside and outside the place;
  2. reads the ACS 2019-2023 group-quarters population (B26001) and places it against the modeled dormitory residents;
  3. re-derives `pop0` from the cached OSM buildings with the pipeline's own `classify_buildings` (checked against the
     bundle) to split residents and residential floor area by OSM building tag, and compares modeled with implied
     residents per residential floor area;
  4. checks the bundle's ACS households (`acs_owner` + `acs_renter`) inside the place against the place's ACS count.

It changes no bundle, default or pipeline code. Usage (from the repository root):

    python analysis/population/analyze.py [slug ...]

Needs geopandas, rasterio, pyarrow, requests. Building-level steps need each city's `osm_buildings.parquet` and
`osm_landuse.parquet` (set CITYMORPH_OSM_CACHE to the folder holding `<slug>/`); without them only the cell-level
steps run. Results go to analysis/population/results/<slug>.json and summary.csv.
"""

from __future__ import annotations

import json
import sys

import geopandas as gpd
import numpy as np
import pandas as pd
import shapely
from citymorph_pipeline import build
from lib import (
    OSM_CACHE,
    SLUGS,
    acs_table,
    grid,
    load_bundle,
    place_fraction,
    place_polygon,
    state_places,
)

OUT = __import__("pathlib").Path(__file__).resolve().parent / "results"
OUT.mkdir(exist_ok=True)

TAG_GROUPS = {
    "house": "house/detached", "detached": "house/detached", "bungalow": "house/detached", "cabin": "house/detached",
    "static_caravan": "house/detached",
    "residential": "residential", "apartments": "apartments", "dormitory": "dormitory",
    "terrace": "attached other", "townhouse": "attached other", "semidetached_house": "attached other",
    "duplex": "attached other", "yes": "untyped (yes)",
}


def tag_group(b: pd.Series) -> pd.Series:
    return b.map(TAG_GROUPS).fillna("other")


def reproduce(slug: str, m: dict, f: dict) -> gpd.GeoDataFrame | None:
    """The pipeline's classified buildings, with the cell each falls in; None when the OSM cache is missing."""
    d = OSM_CACHE / slug
    pb, pl = d / "osm_buildings.parquet", d / "osm_landuse.parquet"
    if not (pb.exists() and pl.exists()):
        return None
    if m.get("buildingFill"):
        return None  # Overture gap-fill is not replayed here
    bld = gpd.read_parquet(pb).to_crs(m["crs"])
    lu = gpd.read_parquet(pl).to_crs(m["crs"])
    b = build.classify_buildings(bld, lu)
    pts = b.geometry.representative_point()
    xmin, ymin = m["extent"][:2]
    cell = m["cellSize"]
    col = ((pts.x - xmin) // cell).astype(int).to_numpy()
    row = ((pts.y - ymin) // cell).astype(int).to_numpy()
    ok = (col >= 0) & (col < m["nx"]) & (row >= 0) & (row < m["ny"])
    b = b[ok].copy()
    b["cell"] = row[ok] * m["nx"] + col[ok]
    b["px"], b["py"] = pts.x.to_numpy()[ok], pts.y.to_numpy()[ok]
    pop = np.bincount(b["cell"], weights=b["residents"], minlength=m["nx"] * m["ny"])
    err = np.abs(pop - f["pop0"]).max()
    print(f"  [{slug}] re-derived pop0 max abs cell error {err:.3f}; total {pop.sum():.0f} vs bundle {f['pop0'].sum():.0f}")
    b.attrs["repro_err"] = float(err)
    return b


def city_report(slug: str, acs: dict[str, pd.DataFrame]) -> dict:
    m, f = load_bundle(slug)
    place, pinfo = place_polygon(m)
    pf = place_fraction(m, place)
    city = f["city"]
    mask = city > 0.5
    cell_km2 = (m["cellSize"] / 1000) ** 2
    pop0, floor = f["pop0"].astype(np.float64), f["floor_res"].astype(np.float64)
    census = m["census2020"]
    fips = m["placeFips"]
    r: dict = {"slug": slug, "name": m["name"], "placeFips": fips, "census2020": census, "calibrateByDefault": m.get("calibrateByDefault")}
    r["modeled"] = float(pop0[mask].sum())
    r["manifest_population"] = m["baseline"]["population"]
    r["modeled_over_census"] = r["modeled"] / census - 1

    # ---- 1. mask against place -------------------------------------------------------------------
    r["place_area_km2_tiger_land_plus_water"] = (pinfo["aland"] + pinfo["awater"]) / 1e6
    r["place_land_km2"] = pinfo["aland"] / 1e6
    r["place_area_km2_projected"] = float(place.area.iloc[0] / 1e6)
    r["mask_area_km2"] = float(mask.sum() * cell_km2)
    r["mask_area_km2_soft"] = float(city.sum() * cell_km2)  # sum of `city` fractions
    r["place_in_extent_km2"] = float(pf.sum() * cell_km2)
    inside = np.where(mask, pf, 0.0)
    r["mask_in_place_km2"] = float(inside.sum() * cell_km2)
    r["mask_outside_place_km2"] = r["mask_area_km2"] - r["mask_in_place_km2"]
    r["place_outside_mask_km2"] = float((pf * ~mask).sum() * cell_km2)
    r["pop_mask_in_place_cellwise"] = float((pop0 * inside).sum())
    r["pop_mask_outside_place_cellwise"] = r["modeled"] - r["pop_mask_in_place_cellwise"]
    r["pop_place_not_in_mask_cellwise"] = float((pop0 * pf * ~mask).sum())
    r["floor_res_mask_m2"] = float(floor[mask].sum())
    # which other 2020 places (or none) the outside-place mask cells fall in
    out_cells = np.nonzero(mask & (pf < 0.5))[0]
    cx, cy = grid(m).cell_centers()
    pts = gpd.GeoDataFrame(geometry=gpd.points_from_xy(cx[out_cells], cy[out_cells]), crs=m["crs"])
    pts["pop0"] = pop0[out_cells]
    hit = gpd.sjoin(pts, state_places(m), how="left")
    hit = hit[~hit.index.duplicated()]
    r["outside_cells_by_place"] = {
        str(k): {"cells": int(v["n"]), "pop0": float(v["pop"])}
        for k, v in hit.assign(NAME=hit["NAME"].fillna("(no 2020 place)")).groupby("NAME")
        .agg(n=("pop0", "size"), pop=("pop0", "sum")).sort_values("pop", ascending=False).head(6).iterrows()}

    # ---- 2. ACS place totals, group quarters ------------------------------------------------------
    r["acs_pop"] = float(acs["b01003"].loc[fips, "B01003_E001"])
    r["acs_gq"] = float(acs["b26001"].loc[fips, "B26001_E001"])
    r["acs_gq_moe"] = float(acs["b26001"].loc[fips, "B26001_M001"])
    r["acs_housing_units"] = float(acs["b25001"].loc[fips, "B25001_E001"])
    r["acs_households"] = float(acs["b25003"].loc[fips, "B25003_E001"])
    r["acs_avg_hh_size"] = float(acs["b25010"].loc[fips, "B25010_E001"])
    r["household_pop"] = census - r["acs_gq"]  # Census population less ACS group quarters (a proxy)

    # ---- 4. bundle ACS households ---------------------------------------------------------------
    # Cities built with `--place` have no ACS fields until `python -m citymorph_pipeline.acs` has run on them.
    hh = (f["acs_owner"] + f["acs_renter"]).astype(np.float64) if "acs_owner" in f else np.full(len(pop0), np.nan)
    r["bundle_hh_in_place_cellwise"] = float((hh * pf).sum())
    r["bundle_hh_in_mask"] = float(hh[mask].sum())
    r["bundle_hh_in_mask_in_place"] = float((hh * inside).sum())
    r["bundle_hh_vs_acs_place"] = r["bundle_hh_in_place_cellwise"] / r["acs_households"] - 1
    r["pop_in_place_cellwise"] = float((pop0 * pf).sum())
    r["modeled_pop_per_acs_hh"] = r["pop_in_place_cellwise"] / r["acs_households"]
    r["census_pop_per_acs_hh"] = census / r["acs_households"]
    r["census_hhpop_per_acs_hh"] = r["household_pop"] / r["acs_households"]
    r["modeled_pop_per_bundle_hh_mask"] = r["modeled"] / max(r["bundle_hh_in_mask"], 1)

    # ---- 3. occupancy: per residential floor area ---------------------------------------------
    r["modeled_m2_per_resident_mask"] = r["floor_res_mask_m2"] / r["modeled"]
    r["census_m2_per_resident_mask"] = r["floor_res_mask_m2"] / census
    r["census_hh_m2_per_resident_mask"] = r["floor_res_mask_m2"] / r["household_pop"]

    b = reproduce(slug, m, f)
    r["building_level"] = b is not None
    if b is None:
        return r
    r["repro_max_cell_error"] = b.attrs["repro_err"]
    b["in_mask"] = mask[b["cell"].to_numpy()]
    b["in_place"] = shapely.contains_xy(place.geometry.iloc[0], b["px"].to_numpy(), b["py"].to_numpy())
    mb = b[b["in_mask"]]
    r["pop_mask_in_place_exact"] = float(mb.loc[mb["in_place"], "residents"].sum())
    r["pop_mask_outside_place_exact"] = float(mb.loc[~mb["in_place"], "residents"].sum())
    pb = b[b["in_place"]]
    r["pop_place_exact"] = float(pb["residents"].sum())
    r["pop_place_not_in_mask_exact"] = float(pb.loc[~pb["in_mask"], "residents"].sum())
    r["floor_res_place_m2"] = float(pb.loc[pb["kind"] == "res", "floor"].sum())
    r["modeled_m2_per_resident_place"] = r["floor_res_place_m2"] / r["pop_place_exact"]
    r["census_m2_per_resident_place"] = r["floor_res_place_m2"] / census
    r["census_hh_m2_per_resident_place"] = r["floor_res_place_m2"] / r["household_pop"]

    # by OSM building tag, inside the mask
    res = mb[mb["kind"] == "res"].copy()
    res["group"] = tag_group(res["building"])
    res["attached"] = res["building"].isin(build.ATTACHED) | (res["levels"] >= 3)
    tot_pop, tot_floor = res["residents"].sum(), res["floor"].sum()
    rows = []
    for grp, d in res.groupby("group"):
        rows.append({"group": grp, "buildings": len(d), "floor_m2": float(d["floor"].sum()),
                     "floor_share": float(d["floor"].sum() / tot_floor), "residents": float(d["residents"].sum()),
                     "resident_share": float(d["residents"].sum() / tot_pop),
                     "m2_per_resident": float(d["floor"].sum() / max(d["residents"].sum(), 1e-9)),
                     "median_footprint_m2": float(d["footprint"].median()), "mean_levels": float(d["levels"].mean()),
                     "residents_per_building": float(d["residents"].sum() / len(d))})
    r["by_tag"] = sorted(rows, key=lambda x: -x["residents"])
    dorm = res[res["building"] == "dormitory"]
    r["dorm_residents_modeled"] = float(dorm["residents"].sum())
    r["dorm_buildings"] = len(dorm)
    # untyped buildings counted as homes: split by the rule that admitted them
    yes = res[res["building"] == "yes"]
    r["untyped_res_buildings"] = len(yes)
    r["untyped_res_residents"] = float(yes["residents"].sum())
    r["untyped_res_share_of_pop"] = float(yes["residents"].sum() / tot_pop)
    r["untyped_res_median_footprint"] = float(yes["footprint"].median()) if len(yes) else 0.0
    # Buildings with 3+ levels (default or tagged) all take the dense 48 m2/resident
    r["share_pop_attached_rate"] = float(res.loc[res["attached"] & (res["building"] != "dormitory"), "residents"].sum() / tot_pop)

    # ---- structure classes against ACS population by units in structure (B25033) --------------------
    r.update(structure_split(pb[pb["kind"] == "res"], acs["b25033"].loc[fips], r["acs_gq"]))
    # ---- what each assumption would change, inside the Census place ----------------------------------
    r["scenarios_place"] = scenario_table(pb[pb["kind"] == "res"])
    r["explicit_levels_share_res"] = float((res["building:levels"].notna() | res["height"].notna()).mean()) \
        if "building:levels" in res and "height" in res else None
    r["floor_res_per_acs_household_m2"] = r["floor_res_place_m2"] / r["acs_households"]
    return r


def structure_split(res: pd.DataFrame, t33: pd.Series, gq: float) -> dict:
    """Model residents by the rate the pipeline gave each building (sparse 110, dense 48, dorm 28) against the
    ACS population in occupied housing units by units in structure: one unit (detached or attached), 2-4, 5+."""
    dorm = res["building"] == "dormitory"
    dense = (res["building"].isin(build.ATTACHED) | (res["levels"] >= 3)) & ~dorm
    sparse = ~dense & ~dorm
    one = t33["B25033_E003"] + t33["B25033_E009"]
    two_four = t33["B25033_E004"] + t33["B25033_E010"]
    five = t33["B25033_E005"] + t33["B25033_E011"]
    other = t33["B25033_E006"] + t33["B25033_E007"] + t33["B25033_E012"] + t33["B25033_E013"]
    out = {"acs_hhpop": float(t33["B25033_E001"]), "acs_pop_1unit": float(one), "acs_pop_2to4": float(two_four),
           "acs_pop_5plus": float(five), "acs_pop_mobile_other": float(other),
           "model_sparse": float(res.loc[sparse, "residents"].sum()), "model_dense": float(res.loc[dense, "residents"].sum()),
           "model_dorm": float(res.loc[dorm, "residents"].sum()),
           "floor_sparse_m2": float(res.loc[sparse, "floor"].sum()), "floor_dense_m2": float(res.loc[dense, "floor"].sum()),
           "floor_dorm_m2": float(res.loc[dorm, "floor"].sum())}
    out["model_sparse_minus_1unit"] = out["model_sparse"] - one - other
    out["model_dense_minus_2plus"] = out["model_dense"] - two_four - five
    out["model_dorm_minus_gq"] = out["model_dorm"] - gq
    return out


def residents(res: pd.DataFrame, *, residential_attached: bool = True, apt_levels: float | None = None,
              house_levels: float | None = None, untyped_levels: float | None = None, min_house_fp: float = 0.0,
              rates: dict | None = None) -> float:
    """Total residents of classified residential buildings under alternative assumptions (all else as built)."""
    rates = rates or build.M2_PER_RESIDENT
    tagged = (res["building:levels"].notna() | res["height"].notna()) if "building:levels" in res else pd.Series(False, index=res.index)
    lv = res["levels"].copy()
    if apt_levels is not None:
        lv = lv.where(tagged | (res["building"] != "apartments"), apt_levels)
    if house_levels is not None:
        lv = lv.where(tagged | ~res["building"].isin(["house", "detached"]), house_levels)
    if untyped_levels is not None:
        lv = lv.where(tagged | (res["building"] != "yes"), untyped_levels)
    floor = res["footprint"] * lv
    att = set(build.ATTACHED) - ({"residential"} if not residential_attached else set())
    dense = (res["building"].isin(att) | (lv >= 3)) & (res["building"] != "dormitory")
    per = np.where(res["building"] == "dormitory", rates["dormitory"], np.where(dense, rates["attached"], rates["detached"]))
    n = floor / per
    if min_house_fp:
        n = n.where(~(res["building"].isin(["house", "detached"]) & (res["footprint"] < min_house_fp)), 0.0)
    return float(n.sum())


def scenario_table(res: pd.DataFrame) -> dict[str, float]:
    return {
        "as built": residents(res),
        "residential tag at the detached rate": residents(res, residential_attached=False),
        "apartments default 2 levels": residents(res, apt_levels=2.0),
        "house default 1.3 levels": residents(res, house_levels=1.3),
        "untyped default 1.2 levels": residents(res, untyped_levels=1.2),
        "untyped default 2.0 levels": residents(res, untyped_levels=2.0),
        "houses under 50 m2 hold no one": residents(res, min_house_fp=50.0),
        "detached 130 m2 / attached 60 m2": residents(res, rates={"detached": 130.0, "attached": 60.0, "dormitory": 28.0}),
        "combined: residential detached, apartments 2 levels, houses 1.3": residents(
            res, residential_attached=False, apt_levels=2.0, house_levels=1.3),
        "combined, plus untyped 1.2 levels": residents(
            res, residential_attached=False, apt_levels=2.0, house_levels=1.3, untyped_levels=1.2),
    }


def main() -> None:
    slugs = sys.argv[1:] or SLUGS
    summary = "summary.csv" if not sys.argv[1:] else "summary-extra.csv"  # keep the 12-city table when run on others
    acs = {t: acs_table(t) for t in ("b01003", "b26001", "b25001", "b25003", "b25010", "b25033")}
    out = []
    for s in slugs:
        print(f"[{s}]")
        r = city_report(s, acs)
        (OUT / f"{s}.json").write_text(json.dumps(r, indent=1))
        out.append({k: v for k, v in r.items() if not isinstance(v, (dict, list))})
    pd.DataFrame(out).to_csv(OUT / summary, index=False)


if __name__ == "__main__":
    main()
