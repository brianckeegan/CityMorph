#!/usr/bin/env python3
"""Reads the CSVs the sweeps wrote to out/ and produces the tables (results/*.csv), figures (figures/*.png)
and the ranked table (results/ranked_table.md).

  analyze.py pick        choose the settings for the Sobol design, the two-way grids and the contact sheets
  analyze.py pairs-pick  choose the pairs for the two-way grids (after Sobol)
  analyze.py report      everything else
"""
import json
import sys
from itertools import combinations
from pathlib import Path

import numpy as np
import pandas as pd

HERE = Path(__file__).resolve().parent
OUT, RES, FIG = HERE / "out", HERE / "results", HERE / "figures"
RES.mkdir(exist_ok=True)
FIG.mkdir(exist_ok=True)

CITIES = ["boulder", "tempe", "madison"]
PLANS = ["repair", "clean", "growth"]
Q_NOTICEABLE = 1.0  # 1 = 2% of cells change zone or 1% of residents move
# Headline metrics, for the "totals" side of influence.
HEAD = ["developedHa", "greenPerResident", "floodResidents", "walkShedShare", "transitShare", "imperviousShare",
        "densityDuAc", "jobsPerHome", "placed", "nearGreenShare", "fireResidents", "nuisanceResidents"]
# Shape descriptors of the grown footprint, for the stochastic growth plan.
DESC = ["gyration", "compactness", "pieces", "largestPiece", "footprintCells", "fractalDim", "clusters"]


def inventory() -> pd.DataFrame:
    return pd.read_csv(RES / "inventory.csv")


def read_all(sub: str) -> pd.DataFrame:
    files = sorted((OUT / sub).glob("*.csv"))
    return pd.concat([pd.read_csv(f) for f in files], ignore_index=True) if files else pd.DataFrame()


# --------------------------------------------------------------------------------------------------
# Seed noise (growth)
# --------------------------------------------------------------------------------------------------
def noise_table() -> pd.DataFrame:
    n = read_all("noise")
    if n.empty:
        return n
    rows = []
    for (city, model), g in n.groupby(["city", "model"]):
        one = g[g.seedA == 1]
        r = {"city": city, "model": model, "pair_q": g.q.mean(), "pair_zoneChange": g.d_zoneChange.mean(),
             "pair_popTV": g.d_popTV.mean(), "pair_footprintJ": g.d_footprintJ.mean()}
        for d in DESC + HEAD:
            if d in one:
                r[f"sd_{d}"] = one[d].std(ddof=1)
                r[f"mean_{d}"] = one[d].mean()
        rows.append(r)
    t = pd.DataFrame(rows)
    t.to_csv(RES / "noise_floor.csv", index=False, float_format="%.4g")
    return t


SHARE = {"walkShedShare", "transitShare", "imperviousShare", "nearGreenShare"}


def tolerances() -> dict:
    """What counts as a noticeable change in a headline metric: 5% of its default value, with a floor
    (2 points for a share; half a percent of today's residents for a head count; half a percent of the
    developed land for hectares; 0.01 for the rest, which stops a zero default from making every change huge)."""
    o = read_all("oat")
    ref = o[(o.ref == 1) & (o.profile == "optimistic_courtyard_city")]
    tol = {}
    for (city, plan), g in ref.groupby(["city", "plan"]):
        pop = json.loads((HERE.parent.parent / "web" / "public" / "data" / city / "manifest.json").read_text())["baseline"]["population"]
        dev = g["developedHa"].median()
        for h in HEAD:
            if h not in g:
                continue
            if h in SHARE:
                floor = 0.02
            elif h.endswith("Residents") or h in ("placed", "population"):
                floor = 0.005 * pop
            elif h.endswith("Ha"):
                floor = 0.005 * dev
            else:
                floor = 0.01
            tol[(city, plan, h)] = max(0.05 * abs(g[h].median()), floor)
    return tol


def morris_table() -> pd.DataFrame:
    m = read_all("morris")
    if m.empty:
        return m
    m["model"] = m["model"].fillna("")
    nt = noise_table()
    tol = tolerances()
    sd = {}
    if not nt.empty:
        for _, r in nt.iterrows():
            for d in DESC + HEAD:
                v = r.get(f"sd_{d}")
                mean = abs(r.get(f"mean_{d}", 0) or 0)
                # a floor on the spread: a shape measure that happens to be identical across seeds must not make every change infinite
                sd[(r.city, r.model, d)] = max(v if v == v else 0, 0.02 * mean, 1e-3)
    isg = (m.plan == "growth").values
    # z: shift of the footprint shape in seed-to-seed spreads (growth only); a noticeable change is 2
    z = np.zeros(len(m))
    cnt = np.zeros(len(m))
    for d in DESC:
        c = f"x_{d}"
        if c not in m:
            continue
        s = np.array([sd.get((ci, mo, d), np.nan) for ci, mo in zip(m.city, m.model)])
        v = np.minimum(m[c].abs().values / s, 100)
        ok = np.isfinite(v) & isg
        z[ok] += v[ok]
        cnt[ok] += 1
    m["z"] = np.where(cnt > 0, z / np.maximum(cnt, 1), np.nan)
    # qm: the largest change in a headline metric, in units of what counts as noticeable (growth: at least two seed spreads)
    qm = np.zeros(len(m))
    for h in HEAD:
        c = f"x_{h}"
        if c not in m:
            continue
        t = np.array([tol.get((ci, pl, h), np.nan) for ci, pl in zip(m.city, m.plan)])
        t = np.where(isg, np.fmax(t, 2 * np.array([sd.get((ci, mo, h), 0.0) if np.isfinite(sd.get((ci, mo, h), 0.0)) else 0.0 for ci, mo in zip(m.city, m.model)])), t)
        v = np.minimum(np.nan_to_num(m[c].abs().values / t), 100)
        qm = np.maximum(qm, v)
    m["qm"] = qm
    # the spatial measure is not meaningful against seed noise: growth uses the shape z score instead
    m["qs"] = np.where(isg, np.nan_to_num(m["z"].values) / 2.0, m["q"].values)
    m["qc"] = np.maximum(m["qs"], m["qm"])
    keys = ["city", "plan", "model", "param"]
    agg = m.groupby(keys).agg(
        mu_c=("qc", "mean"), sd_c=("qc", "std"), hit=("qc", lambda s: (s >= Q_NOTICEABLE).mean()),
        mu_s=("qs", "mean"), mu_m=("qm", "mean"), mu_q=("q", "mean"), sd_q=("q", "std"),
        mu_zone=("d_zoneChange", "mean"), mu_pop=("d_popTV", "mean"), mu_foot=("d_footprintJ", "mean"),
        steps=("qc", "size")).reset_index()
    agg.to_csv(OUT / "morris_by_city.csv", index=False)
    return agg


def composite(agg: pd.DataFrame, plan: str) -> pd.Series:
    """Influence of each setting on the built environment for one plan: mean noticeability over cities (and growth models)."""
    return agg[agg.plan == plan].groupby("param")["mu_c"].mean().sort_values(ascending=False)


def pick() -> None:
    agg = morris_table()
    inv = inventory().set_index("id")
    for plan in PLANS:
        comp = composite(agg, plan)
        comp = comp[[p for p in comp.index if inv.loc[p, "layer"] == "land"]]
        top = list(comp.index[:15])
        if plan == "growth" and "growth.model" not in top:
            top = top[:14] + ["growth.model"]
        (OUT / f"sobol_params_{plan}.txt").write_text("\n".join(top) + "\n")
        sheets = list(comp.index[:7])
        for extra in (["clean.pattern"] if plan == "clean" else ["growth.model"] if plan == "growth" else ["mitigation.measure"]):
            if extra not in sheets:
                sheets.append(extra)
        (OUT / f"sheets_{plan}.txt").write_text("\n".join(sheets) + "\n")
    print("picked", {p: (OUT / f"sobol_params_{p}.txt").read_text().split()[:4] for p in PLANS})


FIXED_PAIRS = {
    "repair": [("penalties.flood.weight", "penalties.flood.buffer"), ("penalties.stream.weight", "penalties.stream.buffer"),
               ("penalties.slope.weight", "penalties.slope.buffer"), ("maxStories", "profile.intensity"),
               ("profile.green", "profile.intensity"), ("targetFrac", "profile.intensity"), ("targetFrac", "maxStories"),
               ("mitigation.measure", "mitigation.reduction"), ("retreat.flood", "exposure.flood"),
               ("retreat.fire", "exposure.fireBuffer"), ("retreat.nuisance", "exposure.nuisance.industry"),
               ("regionalCores", "townCenters"), ("townCenters", "neighborhoodCenters"), ("centerSiting", "neighborhoodCenters")],
    "clean": [("clean.pattern", "clean.blockHa"), ("maxStories", "profile.intensity"), ("targetFrac", "profile.intensity"),
              ("clean.jobsPerHome", "profile.intensity"), ("penalties.flood.weight", "penalties.flood.buffer"),
              ("mitigation.measure", "mitigation.reduction"), ("profile.green", "profile.intensity")],
    "growth": [("growth.temperature", "growth.coupling"), ("growth.gravity", "growth.spring"), ("growth.directedness", "growth.stick"),
               ("targetFrac", "profile.intensity"), ("profile.green", "profile.intensity"), ("growth.model", "growth.seeds")],
}


def pairs_pick() -> None:
    agg = morris_table()
    inv = inventory().set_index("id")
    for plan in PLANS:
        comp = composite(agg, plan)
        comp = comp[[p for p in comp.index if inv.loc[p, "layer"] == "land" and not (plan == "growth" and isinstance(inv.loc[p, "context"], str))]]
        top = list(comp.index[:6])
        pairs = [f"{a}:{b}" for a, b in combinations(top, 2)]
        for a, b in FIXED_PAIRS[plan]:
            if f"{a}:{b}" not in pairs and f"{b}:{a}" not in pairs:
                pairs.append(f"{a}:{b}")
        (OUT / f"pairs_{plan}.txt").write_text("\n".join(pairs) + "\n")
    print("pairs picked")


if __name__ == "__main__":
    cmd = sys.argv[1] if len(sys.argv) > 1 else "report"
    if cmd == "pick":
        pick()
    elif cmd == "pairs-pick":
        pairs_pick()
    elif cmd == "report":
        from report import main as report_main  # noqa: E402

        report_main()
