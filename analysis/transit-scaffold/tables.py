#!/usr/bin/env python3
"""Turns results/scenarios.csv and results/dose.csv into the tables of REPORT.md (results/tables.md). Standard library only.

    python3 analysis/transit-scaffold/tables.py
"""
import csv
import statistics as st
from collections import defaultdict
from pathlib import Path

HERE = Path(__file__).parent / "results"


def load(name):
    with open(HERE / name) as f:
        rows = list(csv.DictReader(f))
    for r in rows:
        for k, v in r.items():
            if k not in ("city", "scenario", "mode", "generator"):
                r[k] = float(v) if v != "" else float("nan")
    return rows


S, D = load("scenarios.csv"), load("dose.csv")
by = {(r["city"], r["scenario"], r["generator"]): r for r in S}
cities = sorted({r["city"] for r in S})
with_f = [c for c in cities if by[(c, "base", "ot")]["hasFrequent"] == 1]
out = []


def md(header, rows, align=None):
    out.append("| " + " | ".join(header) + " |")
    out.append("|" + "|".join(["---"] + ["---:"] * (len(header) - 1)) + "|")
    for r in rows:
        out.append("| " + " | ".join(str(x) for x in r) + " |")
    out.append("")


pp = lambda v: f"{100 * v:+.1f}"
pct = lambda v: f"{100 * v:.1f}"
rel = lambda a, b: f"{100 * (b / a - 1):+.1f}" if a else "n/a"
mean = lambda xs: st.fmean(xs) if xs else float("nan")


def city_rows(base_s, new_s, gen, cols):
    rows, acc = [], defaultdict(list)
    for c in with_f:
        a, b = by[(c, base_s, gen)], by[(c, new_s, gen)]
        vals = cols(a, b)
        rows.append([c] + [v[0] for v in vals])
        for i, v in enumerate(vals):
            acc[i].append(v[1])
    return rows, [mean(acc[i]) for i in range(len(acc))]


# ---- 1. Siting, the app's default (activity clusters) -------------------------------------------------------
def cols1(a, b):
    return [
        (pct(a["frequentShare"]), a["frequentShare"]), (pct(b["frequentShare"]), b["frequentShare"]),
        (pct(a["newNearFrequent"]), a["newNearFrequent"]), (pct(b["newNearFrequent"]), b["newNearFrequent"]),
        (pct(b["retiered"]), b["retiered"]),
        (pp(b["walkShedShare"] - a["walkShedShare"]), b["walkShedShare"] - a["walkShedShare"]),
        (pp(b["nearGreenShare"] - a["nearGreenShare"]), b["nearGreenShare"] - a["nearGreenShare"]),
        (rel(a["hazard"], b["hazard"]), b["hazard"] / a["hazard"] - 1 if a["hazard"] else 0),
    ]


rows, m = city_rows("base", "siting", "ot", cols1)
rows.append(["**mean**", pct(m[0]), pct(m[1]), pct(m[2]), pct(m[3]), pct(m[4]), f"{100*m[5]:+.1f}", f"{100*m[6]:+.1f}", f"{100*m[7]:+.1f}"])
out.append("### Table 1. Siting at 0.6 on the app's default (centers from the activity clusters)\n")
md(["City", "Near frequent, base (%)", "with siting (%)", "New homes near frequent, base (%)", "with siting (%)", "Centers re-tiered (%)",
    "Walk to centers (pp)", "Green within walk (pp)", "Hazard exposure (%)"], rows)

# ---- 2. Siting where centers can move (terrain, blend) -----------------------------------------------------
for mode in ("terrain", "blend"):
    def cols2(a, b):
        return [
            (pct(a["frequentShare"]), a["frequentShare"]), (pct(b["frequentShare"]), b["frequentShare"]),
            (f"{b['movedKm']:.2f}", b["movedKm"]),
            (f"{a['centerWalkToFreq']:.0f}", a["centerWalkToFreq"]), (f"{b['centerWalkToFreq']:.0f}", b["centerWalkToFreq"]),
            (pp(b["walkShedShare"] - a["walkShedShare"]), b["walkShedShare"] - a["walkShedShare"]),
            (pp(b["nearGreenShare"] - a["nearGreenShare"]), b["nearGreenShare"] - a["nearGreenShare"]),
            (rel(a["greenPerResident"], b["greenPerResident"]), b["greenPerResident"] / a["greenPerResident"] - 1),
            (rel(a["hazard"], b["hazard"]), b["hazard"] / a["hazard"] - 1 if a["hazard"] else 0),
            (rel(a["km"], b["km"]), b["km"] / a["km"] - 1),
        ]
    rows, m = city_rows(mode, f"{mode}+siting", "ot", cols2)
    rows.append(["**mean**", pct(m[0]), pct(m[1]), f"{m[2]:.2f}", f"{m[3]:.0f}", f"{m[4]:.0f}", f"{100*m[5]:+.1f}", f"{100*m[6]:+.1f}", f"{100*m[7]:+.1f}", f"{100*m[8]:+.1f}", f"{100*m[9]:+.1f}"])
    out.append(f"### Table 2{'a' if mode == 'terrain' else 'b'}. Siting at 0.6 with centers sited by {mode} (optimal-transport network)\n")
    md(["City", "Near frequent, base (%)", "with siting (%)", "Centers moved (km)", "Center walk to frequent stop, base (m)", "with siting (m)",
        "Walk to centers (pp)", "Green within walk (pp)", "Green per resident (%)", "Hazard exposure (%)", "Line length (%)"], rows)

# ---- 3. The generators: prior and keep ---------------------------------------------------------------------
out.append("### Table 3. The three generators with the prior (0.8), with today's network kept, and all three options (siting 0.6 too; means over the 11 cities with frequent lines)\n")
rows = []
for g, gname in (("fourstep", "Four-step"), ("slime", "Slime mold"), ("ot", "Optimal transport")):
    for sc, label in (("base", "off"), ("prior", "prior 0.8"), ("keep", "keep"), ("all", "all three")):
        if sc == "all":
            # `all` also moves the centers; the network-only picture is prior + keep on the base plan, so the table reports it for completeness.
            pass
        rs = [by[(c, sc, g)] for c in with_f]
        reused = mean([r["reusedKm"] / r["km"] for r in rs])
        rows.append([gname, label, f"{mean([r['km'] for r in rs]):.1f}", f"{mean([r['reusedKm'] for r in rs]):.1f}", f"{mean([r['newKm'] for r in rs]):.1f}",
                     pct(reused), pct(mean([r["coverage"] for r in rs])), f"{mean([r['travelMin'] for r in rs]):.1f}", pct(mean([r["connected"] for r in rs]))])
md(["Generator", "Options", "Length (km)", "On frequent lines (km)", "New (km)", "On frequent lines (% of length)", "Residents near a stop (%)", "Center-to-center time (min)", "Centers joined (%)"], rows)
fk = mean([by[(c, "base", "ot")]["frequentKm"] for c in with_f])
out.append(f"Today's frequent lines inside the routing band average {fk:.1f} km per city.\n")

out.append("### Table 4. Optimal transport, per city: length, share on frequent lines, and today's frequent lines\n")
rows = []
for c in with_f:
    b, p, k = by[(c, "base", "ot")], by[(c, "prior", "ot")], by[(c, "keep", "ot")]
    rows.append([c, f"{b['frequentKm']:.1f}", f"{b['km']:.1f}", pct(b["reusedKm"] / b["km"]), f"{p['km']:.1f}", pct(p["reusedKm"] / p["km"]),
                 f"{k['km']:.1f}", pct(k["reusedKm"] / k["km"]), f"{k['newKm']:.1f}", pct(b["coverage"]), pct(k["coverage"])])
md(["City", "Frequent lines (km)", "Off: length (km)", "on frequent (%)", "Prior: length (km)", "on frequent (%)", "Keep: length (km)", "on frequent (%)", "Keep: new (km)",
    "Off: near a stop (%)", "Keep: near a stop (%)"], rows)

# ---- 4. Dose --------------------------------------------------------------------------------------------
out.append("### Table 5. Strength sweeps (means over the 11 cities; siting with centers sited by terrain, optimal-transport network; the prior in the default)\n")
rows = []
for kind, key in (("siting", "siting"), ("prior", "prior")):
    for x in (0, 0.25, 0.5, 0.75, 1):
        rs = [r for r in D if r["scenario"] == f"{kind}{x:g}" and r["generator"] == "ot"]
        if not rs:
            continue
        if kind == "siting":
            rows.append([f"siting {x:g}", pct(mean([r["frequentShare"] for r in rs])), f"{mean([r['movedKm'] for r in rs]):.2f}", f"{mean([r['centerWalkToFreq'] for r in rs]):.0f}",
                         pct(mean([r["walkShedShare"] for r in rs])), pct(mean([r["nearGreenShare"] for r in rs])), f"{mean([r['hazard'] for r in rs]):.0f}", f"{mean([r['km'] for r in rs]):.1f}", pct(mean([r["reusedKm"] / r["km"] for r in rs]))])
        else:
            rows.append([f"prior {x:g}", pct(mean([r["frequentShare"] for r in rs])), "0.00", f"{mean([r['centerWalkToFreq'] for r in rs]):.0f}",
                         pct(mean([r["walkShedShare"] for r in rs])), pct(mean([r["nearGreenShare"] for r in rs])), f"{mean([r['hazard'] for r in rs]):.0f}", f"{mean([r['km'] for r in rs]):.1f}", pct(mean([r["reusedKm"] / r["km"] for r in rs]))])
md(["Setting", "Near frequent (%)", "Centers moved (km)", "Center walk to frequent stop (m)", "Walk to centers (%)", "Green within walk (%)", "Hazard exposure (residents)", "Line length (km)", "On frequent lines (%)"], rows)

# ---- 5. All three together -------------------------------------------------------------------------------
out.append("### Table 6. All three together, centers sited by terrain (siting 0.6, prior 0.8, keep), optimal transport, against none\n")
rows = []
for c in with_f:
    a, b = by[(c, "terrain", "ot")], by[(c, "terrain+all", "ot")]
    rows.append([c, pct(a["frequentShare"]), pct(b["frequentShare"]), f"{b['movedKm']:.2f}", pct(a["walkShedShare"]), pct(b["walkShedShare"]), pct(a["nearGreenShare"]), pct(b["nearGreenShare"]),
                 rel(a["hazard"], b["hazard"]), f"{a['km']:.1f}", f"{b['km']:.1f}", f"{b['newKm']:.1f}", pct(b["reusedKm"] / b["km"])])
md(["City", "Near frequent, none (%)", "all (%)", "Centers moved (km)", "Walk to centers, none (%)", "all (%)", "Green within walk, none (%)", "all (%)", "Hazard (%)",
    "Length, none (km)", "all (km)", "New (km)", "On frequent lines (%)"], rows)

(HERE / "tables.md").write_text("\n".join(out))
print("\n".join(out))
