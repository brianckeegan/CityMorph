"""Compare occupancy defaults on the 12 tuning cities and the 10 held-out cities (#167, tasks 2 and 3).

Options (all give modeled residents inside the city mask, as `baseline.population` does):

  old       the pre-#157 defaults (house/detached 1.6 levels, apartments 3.0, `residential` always attached)
  new       the #157 defaults (house/detached 1.3, apartments 2.0, `residential` attached at 3+ levels)
  scale     #157 times one fitted constant (the same as scaling both m2-per-resident rates)
  levels    fitted default levels for house/detached, apartments and untyped/other, rates as built
  levels4   as levels, plus `residential`
  rates     fitted m2 per resident, detached and attached, levels as built
  region    #157 times one fitted constant per Census region

Each is run on two building sets: "asbuilt" (OSM, plus Overture footprints for the cities the pipeline fills) and
"fill" (Overture footprints added where OSM has none, in every city).

Fitted options minimize the mean absolute percentage error over the cities they are fit on. Each is scored three ways:
in-sample (fit on all 22), leave-one-city-out (fit on the other 21, predict the one), and train-on-tuning
(fit on the 12 bundled cities, predict the 10 held out). Only the last two say anything about new cities.

    python analysis/population/compare.py
"""

from __future__ import annotations

import json
from dataclasses import replace
from pathlib import Path

import numpy as np
import occ
import pandas as pd
from cities import ALL, HOLD, PRESET_FILL, TUNING, census_table, region
from scipy.optimize import differential_evolution

RES = Path(__file__).resolve().parent / "results"
RNG = np.random.default_rng(167)
IDX = {s: i for i, s in enumerate(ALL)}

# name -> (free fields of Theta, bounds)
FITS: dict[str, tuple[list[str], list[tuple[float, float]]]] = {
    "scale": (["scale"], [(0.3, 2.5)]),
    "levels": (["lv_house", "lv_apt", "lv_other"], [(1.0, 3.0), (1.0, 6.0), (1.0, 3.5)]),
    "levels4": (["lv_house", "lv_apt", "lv_res", "lv_other"], [(1.0, 3.0), (1.0, 6.0), (1.0, 4.0), (1.0, 3.5)]),
    "rates": (["per_det", "per_att"], [(50.0, 250.0), (20.0, 100.0)]),
}
OPTIONS = ["old", "new", *FITS, "region"]


class Data:
    def __init__(self, fill_all: bool):
        self.stack = occ.Stack([occ.load(s, fill_all or s in PRESET_FILL) for s in ALL])
        self.census = census_table().set_index("slug")["census2020_pl"].astype(float).reindex(ALL).to_numpy()

    def err(self, th: occ.Theta, slugs: list[str]) -> np.ndarray:
        rows = np.array([IDX[s] for s in slugs])
        return self.stack.population(th, rows) / self.census[rows] - 1


def fit(d: Data, name: str, slugs: list[str]) -> occ.Theta:
    fields, bounds = FITS[name]
    if name == "scale":  # one parameter: a grid, then a fine grid, is exact enough and deterministic
        grid = np.linspace(*bounds[0], 2201)
        best = grid[int(np.argmin([np.abs(d.err(replace(occ.NEW, scale=k), slugs)).mean() for k in grid]))]
        return replace(occ.NEW, scale=float(best))

    def obj(x: np.ndarray) -> float:
        return float(np.abs(d.err(replace(occ.NEW, **dict(zip(fields, x, strict=True))), slugs)).mean())

    r = differential_evolution(obj, bounds, seed=167, tol=1e-10, maxiter=250, popsize=20, polish=False)
    return replace(occ.NEW, **dict(zip(fields, (float(v) for v in r.x), strict=True)))


def regional(d: Data, slugs: list[str]) -> dict[str, float]:
    return {rg: fit(d, "scale", [s for s in slugs if region(s) == rg]).scale for rg in sorted({region(s) for s in slugs})}


def predict(d: Data, name: str, train: list[str], target: str) -> float:
    """Signed relative error for `target` of the option fit on `train`."""
    if name == "old":
        th = occ.OLD
    elif name == "new":
        th = occ.NEW
    elif name == "region":
        ks = regional(d, train)
        th = replace(occ.NEW, scale=ks[region(target)] if region(target) in ks else fit(d, "scale", train).scale)
    else:
        th = fit(d, name, train)
    return float(d.err(th, [target])[0])


def evaluate(fill_all: bool) -> dict:
    d = Data(fill_all)
    out: dict = {"errors": {}, "theta": {}}
    for n in OPTIONS:
        if n == "region":
            out["theta"][n] = regional(d, ALL)
        elif n in FITS:
            th = fit(d, n, ALL)
            out["theta"][n] = {k: getattr(th, k) for k in FITS[n][0]}
        e_in = {s: predict(d, n, ALL, s) for s in ALL}
        fixed = n in ("old", "new")
        e_loo = e_in if fixed else {s: predict(d, n, [t for t in ALL if t != s], s) for s in ALL}
        e_trn = {s: e_in[s] for s in HOLD} if fixed else {s: predict(d, n, TUNING, s) for s in HOLD}
        out["errors"][n] = {"in_sample": e_in, "loo": e_loo, "train_tuning": e_trn}
        print(f"  {'fill' if fill_all else 'asbuilt'} {n}: done", flush=True)
    return out


def metrics(e: dict[str, float], slugs: list[str]) -> dict[str, float | str | int]:
    v = np.array([e[s] for s in slugs])
    k = int(np.abs(v).argmax())
    return {"n": len(slugs), "mape": float(np.abs(v).mean()), "mean_signed": float(v.mean()),
            "median_abs": float(np.median(np.abs(v))), "worst_city": slugs[k], "worst": float(v[k]),
            "n_over_20pct": int((np.abs(v) > 0.20).sum())}


def boot(e: dict[str, float], slugs: list[str], ref: dict[str, float] | None = None, n: int = 4000) -> list[float]:
    """95% percentile bootstrap interval, over cities, of the MAPE (or of its difference from `ref`'s)."""
    v = np.abs(np.array([e[s] for s in slugs]))
    if ref is not None:
        v = v - np.abs(np.array([ref[s] for s in slugs]))
    m = v[RNG.integers(0, len(v), (n, len(v)))].mean(axis=1)
    return [float(np.percentile(m, 2.5)), float(np.percentile(m, 97.5))]


def main() -> None:
    result = {"asbuilt": evaluate(False), "fill": evaluate(True)}
    rows = []
    for variant, res in result.items():
        for opt, modes in res["errors"].items():
            for mode, e in modes.items():
                # New Haven is a known outlier (untagged building heights, #69): the "no NH" sets leave it out.
                for label, slugs in (("tuning12", TUNING), ("holdout10", HOLD), ("all22", ALL),
                                     ("tuning11_noNH", [s for s in TUNING if s != "new-haven"]),
                                     ("all21_noNH", [s for s in ALL if s != "new-haven"])):
                    if mode == "train_tuning" and label != "holdout10":
                        continue
                    ref = res["errors"]["new"][mode]
                    lo, hi = boot(e, slugs)
                    dlo, dhi = boot(e, slugs, ref)
                    rows.append({"data": variant, "option": opt, "scoring": mode, "cities": label,
                                 **metrics(e, slugs), "mape_lo": lo, "mape_hi": hi, "vs_new_lo": dlo, "vs_new_hi": dhi})
    pd.DataFrame(rows).to_csv(RES / "options.csv", index=False)
    (RES / "options.json").write_text(json.dumps(result, indent=1))
    cen = census_table().set_index("slug")["census2020_pl"]
    per = []
    for s in ALL:
        a, af = occ.load(s, s in PRESET_FILL), occ.load(s, True)
        per.append({"slug": s, "set": "tuning" if s in TUNING else "holdout", "census2020": int(cen[s]),
                    "old": occ.population(a, occ.OLD), "new": occ.population(a, occ.NEW),
                    "fill_old": occ.population(af, occ.OLD), "fill_new": occ.population(af, occ.NEW),
                    "tagged_share": a["tagged_share"], "as_built_uses_fill": s in PRESET_FILL,
                    "res_buildings": a["res_buildings"], "res_buildings_fill": af["res_buildings"],
                    "osm_share_of_res_buildings": a["res_buildings"] / af["res_buildings"]})
    pd.DataFrame(per).round({"old": 0, "new": 0, "fill_old": 0, "fill_new": 0, "tagged_share": 3, "osm_share_of_res_buildings": 3}).to_csv(
        RES / "city_populations.csv", index=False)


if __name__ == "__main__":
    main()
