"""Print the report tables (markdown) from results/*.json written by analyze.py."""

from __future__ import annotations

import json
import sys
from pathlib import Path

from lib import SLUGS

RES = Path(__file__).resolve().parent / "results"
SLUGS = sys.argv[1:] or SLUGS  # `python tables.py durham evanston ...` prints the same tables for other cities
R = {s: json.loads((RES / f"{s}.json").read_text()) for s in SLUGS}
BUILDING = [s for s in SLUGS if R[s]["building_level"]]


def pct(x: float) -> str:
    return f"{x * 100:+.0f}%"


def n(x: float) -> str:
    return f"{x:,.0f}"


def table(head: list[str], rows: list[list[str]]) -> str:
    out = ["| " + " | ".join(head) + " |", "|" + "|".join("---" for _ in head) + "|"]
    out += ["| " + " | ".join(r) + " |" for r in rows]
    return "\n".join(out)


print("### Census, model, mask\n")
print(table(["City", "Census 2020", "Modeled", "Model vs Census", "Mask km2", "Place km2", "Mask outside place km2",
             "Pop outside place", "Outside as % of Census"],
            [[R[s]["name"], n(R[s]["census2020"]), n(R[s]["modeled"]), pct(R[s]["modeled_over_census"]),
              f"{R[s]['mask_area_km2']:.1f}", f"{R[s]['place_area_km2_tiger_land_plus_water']:.1f}",
              f"{R[s]['mask_outside_place_km2']:.1f}", n(R[s]["pop_mask_outside_place_cellwise"]),
              f"{R[s]['pop_mask_outside_place_cellwise'] / R[s]['census2020'] * 100:.1f}%"] for s in SLUGS]))

print("\n### Group quarters and dormitories\n")
print(table(["City", "ACS group quarters", "GQ share of Census", "Modeled dormitory residents", "Dorm minus GQ"],
            [[R[s]["name"], n(R[s]["acs_gq"]), f"{R[s]['acs_gq'] / R[s]['census2020'] * 100:.1f}%",
              n(R[s]["dorm_residents_modeled"]), n(R[s]["dorm_residents_modeled"] - R[s]["acs_gq"])]
             for s in BUILDING]))

print("\n### Households and occupancy\n")
print(table(["City", "ACS households (place)", "Bundle households in place", "Census pop per household",
             "Household pop per household", "Modeled pop per household", "Residential floor m2 per household",
             "Modeled m2 per resident", "Implied m2 per household resident"],
            [[R[s]["name"], n(R[s]["acs_households"]), n(R[s]["bundle_hh_in_place_cellwise"]),
              f"{R[s]['census_pop_per_acs_hh']:.2f}", f"{R[s]['census_hhpop_per_acs_hh']:.2f}",
              f"{R[s]['modeled_pop_per_acs_hh']:.2f}",
              f"{R[s]['floor_res_per_acs_household_m2']:.0f}" if s in BUILDING else "-",
              f"{R[s]['modeled_m2_per_resident_mask']:.0f}", f"{R[s]['census_hh_m2_per_resident_mask']:.0f}"]
             for s in SLUGS]))

print("\n### Modeled residents by OSM tag (inside the mask)\n")
for s in BUILDING:
    print(f"\n{R[s]['name']}\n")
    print(table(["Tag group", "Buildings", "Floor share", "Residents", "Resident share", "m2 per resident",
                 "Median footprint m2"],
                [[t["group"], n(t["buildings"]), f"{t['floor_share'] * 100:.0f}%", n(t["residents"]),
                  f"{t['resident_share'] * 100:.0f}%", f"{t['m2_per_resident']:.0f}", f"{t['median_footprint_m2']:.0f}"]
                 for t in R[s]["by_tag"]]))

print("\n### Structure classes against ACS (B25033), inside the place\n")
print(table(["City", "Model sparse (110)", "ACS 1-unit + mobile", "Diff", "Model dense (48)", "ACS 2+ units", "Diff",
             "Model dorm", "ACS GQ", "Diff"],
            [[R[s]["name"], n(R[s]["model_sparse"]), n(R[s]["acs_pop_1unit"] + R[s]["acs_pop_mobile_other"]),
              n(R[s]["model_sparse_minus_1unit"]), n(R[s]["model_dense"]), n(R[s]["acs_pop_2to4"] + R[s]["acs_pop_5plus"]),
              n(R[s]["model_dense_minus_2plus"]), n(R[s]["model_dorm"]), n(R[s]["acs_gq"]), n(R[s]["model_dorm_minus_gq"])]
             for s in BUILDING]))

print("\n### Sensitivity of the modeled total inside the place (versus Census)\n")
keys = list(R[BUILDING[0]]["scenarios_place"])
print(table(["Assumption", *[R[s]["name"] for s in BUILDING], "Mean abs"],
            [[k, *[pct(R[s]["scenarios_place"][k] / R[s]["census2020"] - 1) for s in BUILDING],
              f"{sum(abs(R[s]['scenarios_place'][k] / R[s]['census2020'] - 1) for s in BUILDING) / len(BUILDING) * 100:.1f}%"]
             for k in keys]))
