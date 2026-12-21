"""Print the #167 report tables (markdown) from results/options.csv, city_populations.csv and census_2020.csv."""

from __future__ import annotations

import json
from pathlib import Path

import pandas as pd

RES = Path(__file__).resolve().parent / "results"
opt = pd.read_csv(RES / "options.csv")
pop = pd.read_csv(RES / "city_populations.csv")
cen = pd.read_csv(RES / "census_2020.csv", dtype={"placeFips": str}).set_index("slug")
OPTIONS = ["old", "new", "scale", "levels", "levels4", "rates", "region"]
FIXED = ("old", "new")
LABEL = {"old": "Pre-#157 defaults", "new": "#157 defaults", "scale": "#157 x one fitted constant",
         "levels": "Fitted levels (house, apartments, other)", "levels4": "Fitted levels, with `residential`",
         "rates": "Fitted m2 per resident (detached, attached)", "region": "#157 x one constant per Census region"}


def pct(x: float, signed: bool = False) -> str:
    return f"{x * 100:+.0f}%" if signed else f"{x * 100:.1f}%"


def table(head: list[str], rows: list[list[str]]) -> str:
    return "\n".join(["| " + " | ".join(head) + " |", "|" + "|".join("---" for _ in head) + "|",
                      *["| " + " | ".join(r) + " |" for r in rows]])


def name(slug: str) -> str:
    return slug.replace("-", " ").title()


def get(d: pd.DataFrame, option: str, scoring: str, cities: str) -> pd.Series:
    return d[(d["option"] == option) & (d["scoring"] == scoring) & (d["cities"] == cities)].iloc[0]


def full(r: pd.Series) -> str:
    return (f"{pct(r['mape'])} [{pct(r['mape_lo'])}, {pct(r['mape_hi'])}]; {pct(r['mean_signed'], True)}; "
            f"{name(r['worst_city'])} {pct(r['worst'], True)}")


def main() -> None:
    print("### Modeled population against the 2020 Census, by city\n")
    rows = []
    for _, r in pop.iterrows():
        c = r["census2020"]
        rows.append([name(r["slug"]), r["set"], f"{c:,.0f}", f"{r['old']:,.0f}", pct(r["old"] / c - 1, True),
                     f"{r['new']:,.0f}", pct(r["new"] / c - 1, True), f"{r['fill_new']:,.0f}",
                     pct(r["fill_new"] / c - 1, True), f"{r['tagged_share'] * 100:.0f}%",
                     f"{r['osm_share_of_res_buildings'] * 100:.0f}%"])
    print(table(["City", "Set", "Census 2020", "Pre-#157", "Error", "#157", "Error", "#157 + Overture fill", "Error",
                 "Residential buildings with a levels tag", "OSM share of residential buildings"], rows))

    for data, title in (("asbuilt", "OSM buildings (as the pipeline builds each city)"),
                        ("fill", "Overture footprints added where OSM has none, in every city")):
        d = opt[opt["data"] == data]
        print(f"\n### Options on {title}\n")
        rows = []
        for o in OPTIONS:
            fixed = o in FIXED
            rows.append([LABEL[o], full(get(d, o, "in_sample" if fixed else "loo", "tuning12")),
                         full(get(d, o, "train_tuning", "holdout10")), full(get(d, o, "loo", "all22")),
                         "(no fit)" if fixed else full(get(d, o, "in_sample", "all22"))])
        print(table(["Option", "Tuning 12 (leave one out)", "Hold-out 10 (fit on the 12)", "All 22 (leave one out)",
                     "All 22 (in-sample, not a test)"], rows))
        print("\nEach cell: mean absolute percentage error [95% bootstrap interval over cities]; mean signed error; "
              "worst city.\n")
        print("Cities more than 20% off (they would open calibrated):\n")
        rows = []
        for o in OPTIONS:
            fixed = o in FIXED
            n = [get(d, o, "in_sample" if fixed else "loo", "tuning12"), get(d, o, "train_tuning", "holdout10"),
                 get(d, o, "loo", "all22")]
            rows.append([LABEL[o], *[f"{int(r['n_over_20pct'])} of {int(r['n'])}" for r in n]])
        print(table(["Option", "Tuning 12", "Hold-out 10 (fit on the 12)", "All 22 (leave one out)"], rows))
        print("\nChange in MAPE against the #157 defaults, all 22 cities, leave one out (negative: better):\n")
        new = get(d, "new", "loo", "all22")
        rows = []
        for o in OPTIONS:
            if o == "new":
                continue
            r = get(d, o, "loo", "all22")
            rows.append([LABEL[o], f"{(r['mape'] - new['mape']) * 100:+.1f} points",
                         f"[{r['vs_new_lo'] * 100:+.1f}, {r['vs_new_hi'] * 100:+.1f}]"])
        print(table(["Option", "MAPE minus #157's", "95% interval (paired, over cities)"], rows))
        print("\nWithout New Haven (untagged building heights, #69), all 21 cities, leave one out:\n")
        rows = []
        for o in OPTIONS:
            r = get(d, o, "loo", "all21_noNH")
            rows.append([LABEL[o], f"{pct(r['mape'])} [{pct(r['mape_lo'])}, {pct(r['mape_hi'])}]", pct(r["mean_signed"], True),
                         f"{name(r['worst_city'])} {pct(r['worst'], True)}", f"{int(r['n_over_20pct'])} of {int(r['n'])}"])
        print(table(["Option", "MAPE [95%]", "Mean signed", "Worst", "Over 20%"], rows))

    print("\n### Fitted parameters (fit on all 22)\n")
    th = json.loads((RES / "options.json").read_text())
    rows = [[data, LABEL[o], ", ".join(f"{k} {x:.3g}" for k, x in v.items())]
            for data in ("asbuilt", "fill") for o, v in th[data]["theta"].items()]
    print(table(["Buildings", "Option", "Parameters"], rows))
    print("\n### Census counts\n")
    print(table(["City", "Place FIPS", "PL 94-171 count", "Pipeline count (NHGIS)"],
                [[name(s), r["placeFips"], f"{r['census2020_pl']:,}",
                  "" if pd.isna(r["census2020_pipeline"]) else f"{r['census2020_pipeline']:,.0f}"] for s, r in cen.iterrows()]))


if __name__ == "__main__":
    main()
