"""Tables, recommendations and figures for the sensitivity analysis (called by analyze.py report)."""
import json
from pathlib import Path
from itertools import combinations

import matplotlib

matplotlib.use("Agg")
import matplotlib.pyplot as plt  # noqa: E402
import numpy as np  # noqa: E402
import pandas as pd  # noqa: E402

from analyze import (CITIES, DESC, FIG, HEAD, OUT, PLANS, Q_NOTICEABLE, RES, composite, inventory, morris_table,  # noqa: E402
                     noise_table, read_all)

HERE = Path(__file__).resolve().parent
CITY_COLOR = {"boulder": "#1b6ca8", "tempe": "#d9822b", "madison": "#2e8b57"}
PLAN_LABEL = {"repair": "Sprawl repair", "clean": "Clean slate", "growth": "Growth"}
# Directions a setting should push a metric (+1 up, -1 down); a response that goes the other way is a bug candidate.
EXPECT = [
    ("retreat.flood", "floodResidents", -1), ("retreat.fire", "fireResidents", -1), ("retreat.nuisance", "nuisanceResidents", -1),
    ("profile.green", "greenPerResident", +1), ("profile.intensity", "densityDuAc", +1),
    ("exposure.fireBuffer", "fireBufferedResidents", +1), ("targetFrac", "placed", +1),
    ("penalties.flood.weight", "floodResidents", -1), ("mitigation.reduction", "floodResidents", -1),
    ("exposure.noise", "noiseResidents", -1), ("maxStories", "placed", +1), ("profile.transit", "transitShare", +1),
    ("viewParks", "greenHa", +1), ("penalties.school.weight", "schoolHomes", -1), ("penalties.quasi.weight", "quasiNewHomes", -1),
]


def label(inv: pd.DataFrame, pid: str) -> str:
    return str(inv.set_index("id").loc[pid, "label"])


# --------------------------------------------------------------------------------------------------
# One-at-a-time sweeps
# --------------------------------------------------------------------------------------------------
def oat_table() -> tuple[pd.DataFrame, pd.DataFrame]:
    o = read_all("oat")
    # The street-layout settings were swept again with the street measure (oatstreet_*): the later rows replace the earlier ones.
    o = o.drop_duplicates(subset=["city", "plan", "profile", "param", "level", "zone"], keep="last")
    inv = inventory().set_index("id")
    o["kind"] = o.param.map(inv.kind)
    o["levelnum"] = pd.to_numeric(o.level, errors="coerce")
    # Pooled scale of every metric across the whole table (how far a metric moves in any sweep of its plan).
    scale = {(p, h): o[o.plan == p][h].std() for p in PLANS for h in HEAD if h in o}
    rows, curves = [], []
    for (city, plan, profile, param), g in o.groupby(["city", "plan", "profile", "param"]):
        g = g.sort_values("levelnum") if g.kind.iloc[0] == "num" else g
        ref = g[g.ref == 1].iloc[0]
        moved = g[g.ref == 0]
        inr = moved[moved.zone == "in"]
        r = {"city": city, "plan": plan, "profile": profile, "param": param, "kind": g.kind.iloc[0],
             "q_in_max": inr.q.max(), "q_in_med": inr.q.median(), "q_all_max": moved.q.max(),
             "q_beyond_max": moved[moved.zone.isin(["below", "above"])].q.max() if moved.zone.isin(["below", "above"]).any() else np.nan,
             "zone_in_max": inr.d_zoneChange.max(), "pop_in_max": inr.d_popTV.max(), "w1_in_max": inr.d_popW1.max(),
             "foot_in_max": inr.d_footprintJ.max(), "street_in_max": inr.d_street.max() if "d_street" in inr else np.nan}
        # Primary scalar: the headline metric that moves most (relative to its pooled spread) across the sweep.
        best, rng_best = None, 0.0
        for h in HEAD:
            if h not in g or not np.isfinite(scale.get((plan, h), np.nan)) or scale[(plan, h)] == 0:
                continue
            rg = (g[h].max() - g[h].min()) / scale[(plan, h)]
            if rg > rng_best:
                best, rng_best = h, rg
        r["primary"], r["primary_range"] = best, rng_best
        if g.kind.iloc[0] == "num" and best is not None and len(inr) >= 4:
            full = g.dropna(subset=["levelnum"])
            y = full[best].values
            x = full.levelnum.values
            zone = full.zone.values
            inside = np.isin(zone, ["in", "default"])
            yi, xi = y[inside], x[inside]
            span = yi.max() - yi.min()
            tot = y.max() - y.min()
            if span > 0 and len(yi) >= 5:
                half = xi >= xi.min() + 0.5 * (xi.max() - xi.min())
                lowh = xi <= xi.min() + 0.5 * (xi.max() - xi.min())
                r["flat_upper_half"] = float(np.ptp(yi[half]) <= 0.10 * span)
                r["flat_lower_half"] = float(np.ptp(yi[lowh]) <= 0.10 * span)
                r["still_rising_hi"] = float(abs(yi[-1] - yi[-2]) >= 0.10 * span)
                r["still_rising_lo"] = float(abs(yi[0] - yi[1]) >= 0.10 * span)
                above = y[zone == "above"]
                below = y[zone == "below"]
                r["beyond_hi_moves"] = float(len(above) > 0 and np.abs(above - yi[-1]).max() >= 0.15 * span)
                r["beyond_lo_moves"] = float(len(below) > 0 and np.abs(below - yi[0]).max() >= 0.15 * span)
                d = np.diff(yi)
                big = np.abs(d) >= 0.10 * span
                sgn = np.sign(d[big])
                r["reversals"] = int((np.diff(sgn) != 0).sum()) if len(sgn) > 1 else 0
                r["max_step_share"] = float(np.abs(d).max() / span)
        rows.append(r)
        for _, m in moved.iterrows():
            curves.append({"city": city, "plan": plan, "profile": profile, "param": param, "level": m.level, "levelnum": m.levelnum,
                           "zone": m.zone, "q": m.q, "d_zoneChange": m.d_zoneChange, "d_popTV": m.d_popTV, "d_footprintJ": m.d_footprintJ})
    t = pd.DataFrame(rows)
    t.to_csv(RES / "oat_summary.csv", index=False, float_format="%.4g")
    return t, pd.DataFrame(curves)


def direction_checks(o: pd.DataFrame) -> pd.DataFrame:
    rows = []
    for param, metric, sign in EXPECT:
        for (city, plan, profile), g in o[(o.param == param) & (o.zone != "below") & (o.zone != "above")].groupby(["city", "plan", "profile"]):
            g = g.assign(x=pd.to_numeric(g.level, errors="coerce")).dropna(subset=["x"])
            if g.x.nunique() < 4 or g[metric].nunique() < 2:
                continue
            rho = g[["x", metric]].corr(method="spearman").iloc[0, 1]
            rows.append({"param": param, "metric": metric, "expected": sign, "city": city, "plan": plan, "profile": profile,
                         "spearman": rho, "wrong_way": bool(rho * sign < -0.3)})
    t = pd.DataFrame(rows)
    t.to_csv(RES / "direction_checks.csv", index=False, float_format="%.3g")
    return t


# --------------------------------------------------------------------------------------------------
# Sobol
# --------------------------------------------------------------------------------------------------
SOBOL_OUT = ["d_zoneChange", "d_popTV", "developedHa", "floodResidents", "greenPerResident", "walkShedShare", "imperviousShare", "densityDuAc"]


def sobol_indices(fa, fb, fab, boot=200, seed=0):
    """Saltelli (2010) first-order and Jansen total-effect estimators with a bootstrap over the N base points."""
    rng = np.random.default_rng(seed)
    n, k = fab.shape
    ok = np.isfinite(fa) & np.isfinite(fb) & np.isfinite(fab).all(axis=1)
    fa, fb, fab = fa[ok], fb[ok], fab[ok]
    n = len(fa)

    def est(ix):
        a, b, ab = fa[ix], fb[ix], fab[ix]
        var = np.var(np.concatenate([a, b]), ddof=1)
        if var <= 1e-12:
            return np.zeros(k), np.zeros(k)
        s1 = (b[:, None] * (ab - a[:, None])).mean(axis=0) / var
        st = 0.5 * ((a[:, None] - ab) ** 2).mean(axis=0) / var
        return s1, st

    s1, st = est(np.arange(n))
    bs1, bst = [], []
    for _ in range(boot):
        a, b = est(rng.integers(0, n, n))
        bs1.append(a)
        bst.append(b)
    ci = lambda arr: 1.96 * np.std(arr, axis=0)  # noqa: E731
    return s1, st, ci(bs1), ci(bst)


def sobol_table() -> pd.DataFrame:
    s = read_all("sobol")
    if s.empty:
        return s
    rows = []
    for (city, plan), g in s.groupby(["city", "plan"]):
        ids = (OUT / "sobol" / f"sobol_{city}_{plan}.params.txt").read_text().split()
        A = g[g.kind == "A"].sort_values("n")
        B = g[g.kind == "B"].sort_values("n")
        for out in SOBOL_OUT:
            if out not in g:
                continue
            fa, fb = A[out].values, B[out].values
            fab = np.column_stack([g[(g.kind == "AB") & (g.i == i)].sort_values("n")[out].values for i in range(len(ids))])
            s1, st, c1, ct = sobol_indices(fa, fb, fab)
            for i, pid in enumerate(ids):
                rows.append({"city": city, "plan": plan, "output": out, "param": pid, "S1": s1[i], "ST": st[i], "S1_ci": c1[i], "ST_ci": ct[i], "N": len(fa)})
    t = pd.DataFrame(rows)
    t.to_csv(RES / "sobol.csv", index=False, float_format="%.4g")
    return t


# --------------------------------------------------------------------------------------------------
# Two-way grids
# --------------------------------------------------------------------------------------------------
def pairs_table() -> tuple[pd.DataFrame, pd.DataFrame]:
    p = read_all("pairs")
    if p.empty:
        return p, p
    rows = []
    for (city, plan, a, b), g in p.groupby(["city", "plan", "a", "b"]):
        r = {"city": city, "plan": plan, "a": a, "b": b}
        for out in ["developedHa", "floodResidents", "walkShedShare", "greenPerResident", "densityDuAc", "placed", "d_popTV", "d_zoneChange"]:
            if out not in g:
                continue
            M = g.pivot(index="ia", columns="ib", values=out).values.astype(float)
            if not np.isfinite(M).all() or np.ptp(M) < 1e-9:
                r[f"int_{out}"] = 0.0
                r[f"range_{out}"] = float(np.ptp(M)) if np.isfinite(M).all() else np.nan
                continue
            add = M.mean(axis=1, keepdims=True) + M.mean(axis=0, keepdims=True) - M.mean()
            r[f"int_{out}"] = float(np.abs(M - add).max() / np.ptp(M))  # largest departure from additivity, share of the output's range
            r[f"range_{out}"] = float(np.ptp(M))
        rows.append(r)
    t = pd.DataFrame(rows)
    outs = [c for c in t if c.startswith("int_")]
    t["interaction"] = t[outs].drop(columns=[c for c in ["int_d_zoneChange", "int_d_popTV"] if c in t]).max(axis=1)
    t.to_csv(RES / "pairs.csv", index=False, float_format="%.3g")
    return t, p


# --------------------------------------------------------------------------------------------------
# Transit
# --------------------------------------------------------------------------------------------------
def transit_table() -> pd.DataFrame:
    t = read_all("transit")
    if t.empty:
        return t
    rows = []
    for (city, plan, param), g in t.groupby(["city", "plan", "param"]):
        ref = g[g.ref == 1].iloc[0]
        mv = g[(g.ref == 0)]
        inr = mv[mv.zone == "in"]
        r = {"city": city, "plan": plan, "param": param, "line_dist_max": inr.lineDist.max(), "line_dist_med": inr.lineDist.median(),
             "line_dist_beyond": mv[mv.zone.isin(["below", "above"])].lineDist.max() if mv.zone.isin(["below", "above"]).any() else np.nan}
        for k in ["km", "stops", "coverage", "travelMin", "connected", "vulnerability", "gini", "branching", "crosstownMin", "throughCore"]:
            vals = inr[k]
            r[f"d_{k}_max"] = float((vals - ref[k]).abs().max()) if len(vals) else np.nan
            r[f"ref_{k}"] = ref[k]
        # noticeable: lines move by a tenth, or coverage by 2 points, or trips by 5%
        r["noticeable"] = bool(r["line_dist_max"] >= 0.10 or r["d_coverage_max"] >= 0.02 or
                               (ref.travelMin > 0 and r["d_travelMin_max"] / ref.travelMin >= 0.05))
        rows.append(r)
    out = pd.DataFrame(rows)
    out.to_csv(RES / "transit_summary.csv", index=False, float_format="%.4g")
    return out


# --------------------------------------------------------------------------------------------------
# Merge candidates: correlated response vectors
# --------------------------------------------------------------------------------------------------
def merge_candidates(inv: pd.DataFrame) -> pd.DataFrame:  # noqa: C901
    m = read_all("morris")
    m["model"] = m["model"].fillna("")
    xs = [f"x_{h}" for h in HEAD if f"x_{h}" in m] + [c for c in ["x_gyration", "x_compactness", "x_footprintCells", "x_nCenters", "x_openHa", "x_retreated"] if c in m]
    rows = []
    for plan in PLANS:
        g = m[m.plan == plan].copy()
        for c in xs:
            sd = g[c].abs().mean()
            g[c] = g[c] / (sd if sd else 1) / g.du  # signed elementary effect, scaled
        vec = g.groupby("param")[xs + ["q"]].mean()
        mu = g.groupby("param").q.mean()
        for a, b in combinations(vec.index, 2):
            if mu[a] < Q_NOTICEABLE or mu[b] < Q_NOTICEABLE:
                continue
            va, vb = vec.loc[a, xs].values, vec.loc[b, xs].values
            den = np.linalg.norm(va) * np.linalg.norm(vb)
            if den == 0:
                continue
            cs = float(va @ vb / den)
            if abs(cs) >= 0.9:
                rows.append({"plan": plan, "a": a, "b": b, "cosine": cs, "mu_q_a": mu[a], "mu_q_b": mu[b]})
    t = pd.DataFrame(rows).sort_values("cosine", key=abs, ascending=False) if rows else pd.DataFrame(columns=["plan", "a", "b", "cosine"])
    t.to_csv(RES / "merge_candidates.csv", index=False, float_format="%.3f")
    return t


# --------------------------------------------------------------------------------------------------
# Figures
# --------------------------------------------------------------------------------------------------
def fig_rank(agg: pd.DataFrame, inv: pd.DataFrame) -> None:
    lab = inv.set_index("id").label
    for plan in PLANS:
        g = agg[agg.plan == plan]
        col = "mu_c"
        piv = g.groupby(["param", "city"])[col].mean().unstack()
        piv["mean"] = piv.mean(axis=1)
        piv = piv.sort_values("mean", ascending=True).tail(30)
        fig, ax = plt.subplots(figsize=(7.5, 0.24 * len(piv) + 1.2))
        y = np.arange(len(piv))
        ax.barh(y, piv["mean"], color="#c9d6e2", height=0.7, label="mean of cities")
        for c in CITIES:
            if c in piv:
                ax.scatter(piv[c], y, s=16, color=CITY_COLOR[c], label=c, zorder=3)
        ax.set_yticks(y)
        ax.set_yticklabels([lab.get(p, p)[:46] for p in piv.index], fontsize=7)
        ax.axvline(1.0, color="k", lw=0.8, ls="--")
        ax.set_xscale("symlog", linthresh=0.1)
        ax.set_xlabel("Mean noticeability of a two-thirds-range move\n(dashed = 1: 2% of cells, 1% of residents or 5% of a total)", fontsize=7)
        ax.set_title(f"{PLAN_LABEL[plan]}: influence of each setting (Morris screening, top 30)", fontsize=9)
        ax.legend(fontsize=7, loc="lower right")
        fig.tight_layout()
        fig.savefig(FIG / f"rank_{plan}.png", dpi=90)
        plt.close(fig)


def fig_morris(m: pd.DataFrame, inv: pd.DataFrame) -> None:
    lab = inv.set_index("id").label
    for plan in PLANS:
        g = m[m.plan == plan]
        col = "mu_c"
        a = g.groupby("param").agg(mu=(col, "mean"), sd=("sd_c", "mean")).reset_index()
        fig, ax = plt.subplots(figsize=(5.6, 4.4))
        ax.scatter(a.mu, a.sd, s=14, color="#1b6ca8")
        for _, r in a.sort_values("mu", ascending=False).head(12).iterrows():
            ax.annotate(lab.get(r.param, r.param)[:28], (r.mu, r.sd), fontsize=6, xytext=(3, 2), textcoords="offset points")
        lim = max(a.mu.max(), a.sd.max()) * 1.05
        ax.plot([0, lim], [0, lim], color="gray", lw=0.7, ls=":")
        ax.set_xlabel("mu*  (mean noticeability of a two-thirds-range move)", fontsize=8)
        ax.set_ylabel("sigma (nonlinearity or interaction)", fontsize=8)
        ax.set_title(f"{PLAN_LABEL[plan]}: Morris mu* against sigma (dotted: sigma = mu*)", fontsize=8)
        fig.tight_layout()
        fig.savefig(FIG / f"morris_{plan}.png", dpi=90)
        plt.close(fig)


def fig_sweeps(curves: pd.DataFrame, agg: pd.DataFrame, inv: pd.DataFrame) -> None:
    lab = inv.set_index("id").label
    mn, mx = inv.set_index("id")["min"], inv.set_index("id")["max"]
    for plan in PLANS:
        comp = composite(agg, plan)
        c = curves[(curves.plan == plan) & (curves.profile == "optimistic_courtyard_city")]
        ids = [p for p in comp.index if p in set(c.param) and inv.set_index("id").loc[p, "kind"] == "num"][:12]
        if not ids:
            continue
        fig, axes = plt.subplots(3, 4, figsize=(11, 6.2))
        for ax, pid in zip(axes.ravel(), ids):
            for city in CITIES:
                g = c[(c.param == pid) & (c.city == city)].sort_values("levelnum")
                if len(g):
                    ax.plot(g.levelnum, g.q, "-o", ms=2.5, lw=1, color=CITY_COLOR[city], label=city)
            ax.axhline(1, color="k", lw=0.6, ls="--")
            if pd.notna(mn[pid]):
                ax.axvspan(mn[pid], mx[pid], color="#eef3f7", zorder=0)
            ax.set_yscale("symlog", linthresh=1)
            ax.set_title(lab.get(pid, pid)[:40], fontsize=7)
            ax.tick_params(labelsize=6)
        for ax in axes.ravel()[len(ids):]:
            ax.axis("off")
        axes.ravel()[0].legend(fontsize=6)
        fig.suptitle(f"{PLAN_LABEL[plan]}: noticeability of the change from the default (shaded = the control's range; dashed = noticeable)", fontsize=9)
        fig.tight_layout()
        fig.savefig(FIG / f"sweeps_{plan}.png", dpi=85)
        plt.close(fig)


def fig_sobol(s: pd.DataFrame, inv: pd.DataFrame) -> None:
    if s.empty:
        return
    lab = inv.set_index("id").label
    for plan in PLANS:
        g = s[(s.plan == plan) & (s.output == "d_zoneChange")]
        if g.empty:
            continue
        a = g.groupby("param")[["S1", "ST", "S1_ci", "ST_ci"]].mean().sort_values("ST")
        fig, ax = plt.subplots(figsize=(6.4, 0.3 * len(a) + 1.2))
        y = np.arange(len(a))
        ax.barh(y, a.ST.clip(lower=0), color="#c9d6e2", xerr=a.ST_ci, height=0.7, label="total (ST)", error_kw={"lw": 0.7})
        ax.barh(y, a.S1.clip(lower=0), color="#1b6ca8", height=0.4, label="first order (S1)")
        ax.set_yticks(y)
        ax.set_yticklabels([lab.get(p, p)[:42] for p in a.index], fontsize=7)
        ax.set_xlabel("Share of variance in the zone-change share (mean of cities; bars: 95% bootstrap CI)", fontsize=7)
        ax.set_title(f"{PLAN_LABEL[plan]}: Sobol indices", fontsize=9)
        ax.legend(fontsize=7)
        fig.tight_layout()
        fig.savefig(FIG / f"sobol_{plan}.png", dpi=90)
        plt.close(fig)


def fig_pairs(p: pd.DataFrame, pt: pd.DataFrame, inv: pd.DataFrame) -> None:
    if p.empty:
        return
    lab = inv.set_index("id").label
    for plan in PLANS:
        t = pt[(pt.plan == plan)].groupby(["a", "b"]).interaction.mean().sort_values(ascending=False).head(8)
        if t.empty:
            continue
        fig, axes = plt.subplots(2, 4, figsize=(11, 5.4))
        for ax, ((a, b), val) in zip(axes.ravel(), t.items()):
            g = p[(p.plan == plan) & (p.a == a) & (p.b == b) & (p.city == "boulder")]
            if g.empty:
                g = p[(p.plan == plan) & (p.a == a) & (p.b == b)]
                g = g[g.city == g.city.iloc[0]]
            M = g.pivot(index="ib", columns="ia", values="d_zoneChange")
            im = ax.imshow(M.values, origin="lower", cmap="viridis", aspect="auto")
            ax.set_xlabel(lab.get(a, a)[:30], fontsize=6)
            ax.set_ylabel(lab.get(b, b)[:30], fontsize=6)
            ax.set_xticks(range(M.shape[1]))
            ax.set_yticks(range(M.shape[0]))
            ax.set_xticklabels(g.groupby("ia").va.first().astype(str).str[:5], fontsize=5)
            ax.set_yticklabels(g.groupby("ib").vb.first().astype(str).str[:5], fontsize=5)
            ax.set_title(f"non-additivity {val:.2f}", fontsize=7)
            fig.colorbar(im, ax=ax, fraction=0.046, pad=0.02).ax.tick_params(labelsize=5)
        for ax in axes.ravel()[len(t):]:
            ax.axis("off")
        fig.suptitle(f"{PLAN_LABEL[plan]}: two-way sweeps of the strongest pairs (Boulder; colour: share of cells whose zone differs from the default)", fontsize=9)
        fig.tight_layout()
        fig.savefig(FIG / f"pairs_{plan}.png", dpi=85)
        plt.close(fig)


def fig_noise(nt: pd.DataFrame) -> None:
    if nt.empty:
        return
    fig, ax = plt.subplots(figsize=(5.4, 3.2))
    w = 0.25
    for k, c in enumerate(CITIES):
        g = nt[nt.city == c].set_index("model").reindex(["aggregation", "annealing", "gravity"])
        ax.bar(np.arange(3) + (k - 1) * w, g.pair_zoneChange, w, color=CITY_COLOR[c], label=c)
    ax.set_xticks(range(3))
    ax.set_xticklabels(["aggregation", "annealing", "gravity"])
    ax.axhline(0.02, color="k", ls="--", lw=0.8)
    ax.set_ylabel("Share of cells whose zone differs\nbetween two random seeds", fontsize=8)
    ax.set_title("Growth plan: seed-to-seed noise (dashed: the 2% threshold)", fontsize=8)
    ax.legend(fontsize=7)
    fig.tight_layout()
    fig.savefig(FIG / "growth_noise.png", dpi=90)
    plt.close(fig)


def fig_transit(tt: pd.DataFrame, inv: pd.DataFrame) -> None:
    if tt.empty:
        return
    lab = inv.set_index("id").label
    g = tt[tt.plan == "repair"].groupby("param").agg(line=("line_dist_max", "mean"), cov=("d_coverage_max", "mean"), trav=("d_travelMin_max", "mean")).sort_values("line")
    fig, axes = plt.subplots(1, 3, figsize=(10, 3.2), sharey=True)
    for ax, (col, ttl) in zip(axes, [("line", "Lines moved (share of line cells\nnot within 400 m of the default's)"), ("cov", "Change in residents within 400 m\nof a stop (share of residents)"), ("trav", "Change in center-to-center\ntrip time (min)")]):
        ax.barh(range(len(g)), g[col], color="#1b6ca8")
        ax.set_title(ttl, fontsize=7)
        ax.tick_params(labelsize=6)
    axes[0].set_yticks(range(len(g)))
    axes[0].set_yticklabels([lab.get(p, p)[:40] for p in g.index], fontsize=6)
    fig.suptitle("Transit network settings on a repaired city (largest change across each control's range; mean of cities)", fontsize=8)
    fig.tight_layout()
    fig.savefig(FIG / "transit.png", dpi=90)
    plt.close(fig)


ZONE_COLORS = ["#ffffff", "#2e7d32", "#8bc34a", "#fff3a0", "#ffc267", "#ef6c4d", "#a1244a"]


def fig_sheets() -> None:
    from matplotlib.colors import ListedColormap

    cmap = ListedColormap(ZONE_COLORS)
    for idx in sorted((OUT / "sheets").glob("index_*.json")):
        items = json.loads(idx.read_text())
        if not items:
            continue
        city, plan = items[0]["city"], items[0]["plan"]
        ncol = max(len(i["entries"]) for i in items)
        nx, ny = items[0]["nx"], items[0]["ny"]
        # crop to the cells that are ever zoned, so the thumbnails show the city and not the empty study area
        union = np.zeros((ny, nx), bool)
        loaded = []
        for it in items:
            zs = [np.fromfile(OUT / "sheets" / f"{e['file']}.zone", dtype=np.uint8).reshape(ny, nx) for e in it["entries"]]
            loaded.append(zs)
            for z in zs:
                union |= z > 0
        ys, xs = np.where(union)
        y0, y1, x0, x1 = ys.min(), ys.max() + 1, xs.min(), xs.max() + 1
        aspect = (y1 - y0) / (x1 - x0)
        w = 1.35
        fig, axes = plt.subplots(len(items), ncol, figsize=(w * ncol + 0.35, w * aspect * len(items) + 0.55), squeeze=False)
        for r, (it, zones) in enumerate(zip(items, loaded)):
            ref = next((z for z, e in zip(zones, it["entries"]) if e["v"] == it["def"]), zones[0])
            for c in range(ncol):
                ax = axes[r, c]
                ax.axis("off")
                if c >= len(zones):
                    continue
                ax.imshow(zones[c][y0:y1, x0:x1], origin="lower", cmap=cmap, vmin=0, vmax=6, interpolation="nearest")
                diff = (zones[c] != ref)[y0:y1, x0:x1]
                if diff.any():
                    over = np.zeros(diff.shape + (4,))
                    over[diff] = [0.85, 0.0, 0.85, 0.85]
                    ax.imshow(over, origin="lower", interpolation="nearest")
                v = it["entries"][c]["v"]
                tag = " (default)" if v == it["def"] else ""
                ax.set_title((f"{v:.3g}" if isinstance(v, (int, float)) and not isinstance(v, bool) else str(v)) + tag, fontsize=6, pad=1)
                if c == 0:
                    ax.text(-0.04, 0.5, it["label"][:28], transform=ax.transAxes, fontsize=6, rotation=90, va="center", ha="right")
        fig.suptitle(f"{city}, {PLAN_LABEL[plan]}: transect zones across each setting's range (magenta: cells whose zone differs from the default)", fontsize=6.5)
        fig.tight_layout(rect=(0.03, 0, 1, 0.975), h_pad=0.4, w_pad=0.2)
        fig.savefig(FIG / f"sheet_{city}_{plan}.png", dpi=80)
        plt.close(fig)


# --------------------------------------------------------------------------------------------------
# Recommendations
# --------------------------------------------------------------------------------------------------
def recommend(inv: pd.DataFrame, agg: pd.DataFrame, oat: pd.DataFrame, sob: pd.DataFrame, pairs: pd.DataFrame,
              merges: pd.DataFrame, dirs: pd.DataFrame, tt: pd.DataFrame) -> pd.DataFrame:
    rows = []
    invx = inv.set_index("id")
    comps = {p: composite(agg, p) for p in PLANS}
    ranks = {p: comps[p].rank(ascending=False, method="first") for p in PLANS}
    for pid, s in invx.iterrows():
        if s.layer != "land":
            continue
        plans = str(s.plans).split("|")
        r = {"param": pid, "label": s.label, "panel": s.panel, "kind": s.kind, "range": "", "default": s.default,
             "plans": ",".join(plans), "hidden_in_ui": s.hidden_in_ui if isinstance(s.hidden_in_ui, str) else ""}
        if s.kind == "num":
            r["range"] = f"{s['min']:g}-{s['max']:g} by {s['step']:g}"
        else:
            r["range"] = str(s.levels)
        notes, recs, inter = [], [], []
        mu, hit, rk = {}, {}, {}
        for plan in plans:
            g = agg[(agg.plan == plan) & (agg.param == pid)]
            if g.empty:
                continue
            col = "mu_c"
            mu[plan] = g[col].mean()
            hit[plan] = g.hit.mean()
            rk[plan] = int(ranks[plan].get(pid, np.nan)) if pid in ranks[plan] else None
            for c in CITIES:
                gc = g[g.city == c]
                r[f"mu_{plan}_{c}"] = gc[col].mean() if len(gc) else np.nan
            r[f"mu_{plan}"] = mu[plan]
            r[f"hit_{plan}"] = hit[plan]
            r[f"rank_{plan}"] = rk[plan]
            r[f"sd_{plan}"] = g.sd_c.mean()
        # Sobol per plan
        for plan in plans:
            sp_ = sob[(sob.param == pid) & (sob.plan == plan) & (sob.output == "d_zoneChange")] if len(sob) else sob
            if len(sp_):
                r[f"S1_{plan}"], r[f"ST_{plan}"] = sp_.S1.mean(), sp_.ST.mean()
                r[f"ST_ci_{plan}"] = sp_.ST_ci.mean()
            sq_ = sob[(sob.param == pid) & (sob.plan == plan) & (sob.output == "d_popTV")] if len(sob) else sob
            if len(sq_):
                r[f"S1p_{plan}"], r[f"STp_{plan}"] = sq_.S1.mean(), sq_.ST.mean()
        # one-at-a-time evidence
        og = oat[oat.param == pid]
        oqp = {p_: og[og.plan == p_].q_in_max.max() for p_ in plans} if len(og) else {}
        r["oat_q_in_max"] = og.q_in_max.max() if len(og) else np.nan
        r["oat_q_in_med"] = og.q_in_med.median() if len(og) else np.nan
        r["oat_cities_noticeable"] = ",".join(sorted(og[og.q_in_max >= Q_NOTICEABLE].city.unique())) if len(og) else ""
        # best influence over plans where it is visible in the interface
        vis = [p for p in plans if p not in str(r["hidden_in_ui"]).split("|")]
        best = max([mu.get(p, 0) for p in vis] or [0])
        best_all = max([mu.get(p, 0) for p in plans] or [0])
        r["influence"] = best_all
        # Sobol
        sg = sob[(sob.param == pid) & (sob.output == "d_zoneChange")] if len(sob) else sob
        if len(sg):
            r["S1"], r["ST"] = sg.S1.mean(), sg.ST.mean()
            r["ST_minus_S1"] = r["ST"] - r["S1"]
            r["sobol_plans"] = ",".join(sorted(sg.plan.unique()))
            sr = sg[sg.plan == "repair"]
            if len(sr) and sr.ST.mean() - sr.S1.mean() > 0.15 and sr.ST_ci.mean() < sr.ST.mean() - sr.S1.mean():
                inter.append("many (ST - S1 = %.2f)" % (sr.ST.mean() - sr.S1.mean()))
        # pair grids
        if len(pairs):
            pg = pairs[(pairs.a == pid) | (pairs.b == pid)].groupby(["a", "b"]).interaction.mean()
            for (a, b), v in pg.sort_values(ascending=False).head(3).items():
                if v >= 0.45:
                    inter.append(f"{label(inv, b if a == pid else a)} ({v:.2f})")
        # recommendation rules
        oat_sig = r["oat_q_in_max"] if np.isfinite(r["oat_q_in_max"]) else 0
        if s.has_control == 0:
            recs.append("No control: set only by profiles")
        if best_all < 0.5 and oat_sig < Q_NOTICEABLE:
            recs.append("Drop (fix at default)")
        elif best < 0.5 and best_all >= 0.5:
            recs.append("Acts where the interface hides it: show it or fix it")
        # response shape, from the sprawl-repair sweeps (the plan whose response is smooth enough to read)
        og = og[og.plan == "repair"] if len(og) else og
        if len(og) and "repair" in plans:
            def share(col):
                x = og[og.q_in_max >= Q_NOTICEABLE][col].dropna() if col in og else pd.Series(dtype=float)
                return x.mean() if len(x) else 0
            if share("flat_upper_half") >= 0.6:
                recs.append("Narrow: the upper half of the range changes little")
            if share("flat_lower_half") >= 0.6:
                recs.append("Narrow: the lower half of the range changes little")
            if share("still_rising_hi") * share("beyond_hi_moves") >= 0.4:
                recs.append("Expand: still changing past the maximum")
            if share("still_rising_lo") * share("beyond_lo_moves") >= 0.4:
                recs.append("Expand: still changing below the minimum")
            if share("reversals") >= 1:
                recs.append("Check: non-monotone response")
        if len(dirs):
            dd = dirs[(dirs.param == pid)]
            if len(dd) and dd.wrong_way.mean() > 0.5:
                recs.append("Fix a bug: moves %s the wrong way" % ", ".join(sorted(set(dd[dd.wrong_way].metric))))
        if len(merges):
            mm = merges[((merges.a == pid) | (merges.b == pid)) & (merges.cosine >= 0.9)]
            n_ = 0
            for _, m in mm.iterrows():
                other = m.b if m.a == pid else m.a
                if invx.loc[other, "panel"] == s.panel and invx.loc[other, "has_control"] == 1 and s.has_control == 1 and n_ < 2:
                    recs.append(f"Merge with {label(inv, other)} (response correlation {m.cosine:.2f}, {m.plan})")
                    n_ += 1
        if inter:
            recs.append("Couple")
        r["interactions"] = "; ".join(inter)
        r["flags"] = "; ".join(recs)
        # level for the staged interface (#78): by rank inside the plans where it is visible
        ranks_vis = [rk[p] for p in vis if rk.get(p)]
        top = min(ranks_vis) if ranks_vis else 99
        if best_all < 0.5 and oat_sig < Q_NOTICEABLE:
            lvl = "Drop"
        elif best < 0.5 and oat_sig < Q_NOTICEABLE:
            lvl = "Advanced"
        elif top <= 6 and best >= 1.0:
            lvl = "Beginner"
        elif top <= 18 and best >= 0.5:
            lvl = "Intermediate"
        else:
            lvl = "Advanced"
        r["level"] = lvl
        for plan in plans:
            m_, k_ = mu.get(plan), rk.get(plan)
            if m_ is None:
                continue
            if m_ < 0.5 and (oqp.get(plan, 0) if np.isfinite(oqp.get(plan, 0)) else 0) < Q_NOTICEABLE:
                r[f"level_{plan}"] = "Drop"
            elif k_ is not None and k_ <= 6 and m_ >= 2:
                r[f"level_{plan}"] = "Beginner"
            elif k_ is not None and k_ <= 20 and m_ >= 1:
                r[f"level_{plan}"] = "Intermediate"
            else:
                r[f"level_{plan}"] = "Advanced"
        rows.append(r)
    out = pd.DataFrame(rows).sort_values("influence", ascending=False)
    out.to_csv(RES / "ranked_parameters.csv", index=False, float_format="%.4g")
    return out


def main() -> None:
    inv = inventory()
    nt = noise_table()
    agg = morris_table()
    oat, curves = oat_table()
    dirs = direction_checks(read_all("oat"))
    sob = sobol_table()
    pr, praw = pairs_table()
    merges = merge_candidates(inv)
    tt = transit_table()
    agg.to_csv(RES / "morris_by_city.csv", index=False, float_format="%.4g")
    rec = recommend(inv, agg, oat, sob, pr, merges, dirs, tt)
    fig_rank(agg, inv)
    fig_morris(agg, inv)
    fig_sweeps(curves, agg, inv)
    fig_sobol(sob, inv)
    fig_pairs(praw, pr, inv)
    fig_noise(nt)
    fig_transit(tt, inv)
    fig_sheets()
    ga = gavg_table()
    rec.to_csv(RES / "ranked_parameters.csv", index=False, float_format="%.4g")
    tables = write_tables(rec, CURATED)
    for plan, t in tables.items():
        (RES / f"ranked_table_{plan}.md").write_text(t + "\n")
    assemble(tables, ga)


# What the numbers say, setting by setting, in words (checked against the sweep curves; see REPORT.md).
CURATED = {
    "targetFrac": "Keep. Total residents placed is the plainest lever; beyond 2x today the plan cannot fit them (shortfall)",
    "growthMode": "Keep as a two-way choice (fit a target, or fill to capacity); it swaps which of the other controls matters",
    "calibrateCensus": "Keep as a switch; it rescales today's residents (Tempe 273,547 to 235,587), so every share moves",
    "profile.intensity": "Re-range: the effect is at 0.3 to 1.0 and it flattens above about 1.25, because a 25% growth target already fits; couple it with the target (it matters when the target is large)",
    "maxStories": "Narrow to 2-10: 10, 11 and 12 give identical maps; 2 to 5 carries the effect",
    "profile.green": "Weak on the map; acts mainly on green per resident (about +3% in growth). Keep for a park-oriented scenario, or merge into it",
    "profile.streetConversion": "Drop: no noticeable effect anywhere in its range (spatial q at most about 1)",
    "profile.terrainSensitivity": "Keep, and rename for what it does (how much slope, creeks and hilltops repel building). It overlaps the individual weights below",
    "profile.transit": "Keep, but it changes zones only slightly (spatial q 2-4 at the extremes) and leaves the transit share unchanged in Boulder",
    "regionalCores": "Merge: the three center counts give the same response (correlation 0.997 to 1.00) and the data holds only a limited number of candidate centers",
    "townCenters": "Merge into one 'Number of centers' control; the effect is small (zones change by at most about 3%, totals unchanged)",
    "neighborhoodCenters": "Merge (above); it saturates at 14 in Boulder (17 centers exist in total; 16 and 28 give identical results)",
    "centerSiting": "Keep at Advanced: a three-way choice with a small effect on the map",
    "penalties.flood.weight": "Keep (Intermediate); acts on new homes in the floodplain; couple with the buffer",
    "penalties.flood.buffer": "Couple with the flood weight (acts only when the weight is above 0)",
    "penalties.stream.weight": "Drop or merge with the setback: weak on its own; interacts with the buffer",
    "penalties.stream.buffer": "Keep at Advanced; effect rises through the whole range in Boulder and Madison",
    "penalties.lake.weight": "Merge with the shoreline setback (one 'protect water edges' control)",
    "penalties.lake.buffer": "Madison-heavy; check whether the upper end is still changing before narrowing",
    "penalties.slope.weight": "Couple with the threshold: a weight of 0 turns the threshold off",
    "penalties.slope.buffer": "Interacts with the weight; the weight 0 setting turns it off",
    "penalties.hilltop.weight": "Drop: no noticeable effect anywhere",
    "penalties.hilltop.buffer": "Narrow candidate: see the sweep plot for where the response ends",
    "penalties.quasi.weight": "Merge with the nuisance weight, or drop: weak effect",
    "penalties.quasi.buffer": "Advanced: weak map effect",
    "penalties.school.weight": "Keep as a switch (protected at 1, off at 0); intermediate values give nothing extra",
    "penalties.views.weight": "Replace with a switch: below 0.5 nothing changes; Boulder only (no view targets elsewhere)",
    "penalties.fire.weight": "Surface it or fix it: no control, yet it ranks among the strongest settings in every plan",
    "penalties.nuisance.weight": "Surface it or fix it: no control, yet it moves a large share of cells; merge with the nuisance buffers and retreat share",
    "blueLine.enabled": "Keep as a switch where the city has a Blue Line (Boulder only); it changes under 0.1% of cells",
    "viewParks": "Drop or redesign: 0 to 20 parks add about 15 ha of green (1%); each park is a single 100 m cell",
    "natural.floodway": "Merge the two 'natural by default' switches into one; each has a small effect",
    "natural.prominence": "Merge with the floodway switch (above)",
    "exposure.flood": "Keep (it sets which flood zone every flood setting means); large where the 500-year zone is wide (Tempe), none in Madison",
    "exposure.fire": "Keep; the strongest wildfire switch. On a clean slate or in growth in Boulder, 'plus directly exposed' removes most of the buildable land",
    "exposure.fireBuffer": "Keep; rises steadily to 1,500 m, and beyond about 1,750 m the plan cannot fit its target (shortfall): re-range to 0-1,500 m",
    "exposure.nuisance.industry": "Keep, and merge the six nuisance buffers into one control with a kind picker; industry alone carries most of the effect; default is off",
    "exposure.nuisance.airport": "Merge into the single nuisance buffer",
    "exposure.nuisance.port": "Merge (no ports in these cities)",
    "exposure.nuisance.landfill": "Merge into the single nuisance buffer",
    "exposure.nuisance.wastewater": "Merge into the single nuisance buffer",
    "exposure.nuisance.power": "Merge into the single nuisance buffer (response correlation 0.93 with industry)",
    "exposure.noise": "Replace with discrete noise bands: the response is step-like (in Madison 10 to 40 dB give identical results, 70 dB and up none)",
    "retreat.flood": "Keep; moves residents out of the flood zone nearly in proportion; hidden for clean slate and growth",
    "retreat.fire": "Keep; same pattern as flood retreat, in Madison and Boulder",
    "retreat.nuisance": "Keep; among the strongest in repair; merge its share with the nuisance buffer so they are one control",
    "mitigation.measure": "Keep at Advanced, and couple with the reduction: measure only acts when the reduction is above 0",
    "mitigation.reduction": "Keep at Advanced; Tempe is where it matters (500-year plain)",
    "mitigation.penalty": "Merge into the reduction or drop: non-monotone and weak outside Tempe",
    "mitigation.leveeFails": "Drop from the main panel: shows only in one metric",
    "mitigation.fillOrder": "Drop: small change in flood residents and no zone change",
    "clean.keepInfrastructure": "Keep at Advanced (airports, seaports)",
    "clean.jobsPerHome": "Keep at Advanced (clean slate only); moves jobs and the non-residential floor area",
    "clean.localBus": "Keep as a switch: transit share falls from 0.91 to 0.42 with no change to the map (Boulder)",
    "clean.localStopSpacing": "Drop: changes the transit share by a few points across the range and no zones",
    "clean.pattern": "Keep, but judge it by the streets: rotated, terrain and superblock leave zones unchanged and redraw the streets",
    "clean.bearing": "Keep with the street pattern (no zone effect; streets move)",
    "clean.irregularity": "Keep with the Voronoi pattern (no zone effect)",
    "clean.blockHa": "Keep with the street pattern",
    "clean.arterial": "Keep with the superblock pattern (no zone effect)",
    "growth.model": "Keep: the three models grow different cities (footprint shape differs well beyond seed noise)",
    "growth.seeds": "Keep: the number of seeds is the most reliable of the growth settings (detectable in every city)",
    "growth.directedness": "Keep with the aggregation model; one seed cannot show it, but averaged over 8 seeds it is detectable in all three cities",
    "growth.stick": "Keep with the aggregation model (detectable in all cities when seed-averaged); interacts with directedness, so consider one combined control",
    "growth.coupling": "Keep with the annealing model (detectable when seed-averaged); interacts with temperature",
    "growth.temperature": "Keep with the annealing model (detectable when seed-averaged); interacts with coupling",
    "growth.gravity": "Keep with the gravity model (detectable when seed-averaged)",
    "growth.spring": "Keep with the gravity model (detectable when seed-averaged)",
}

# Suggested level for the staged interface (#78), from the evidence plus how plainly a setting can be explained.
CURATED_LEVEL = {
    "Beginner": ["targetFrac", "maxStories"],
    "Intermediate": ["profile.intensity", "profile.terrainSensitivity", "profile.green", "profile.transit", "retreat.flood", "retreat.fire",
                     "retreat.nuisance", "exposure.flood", "exposure.fire", "exposure.nuisance.industry", "growthMode", "calibrateCensus",
                     "mitigation.reduction", "clean.keepInfrastructure", "clean.pattern", "clean.localBus", "growth.model", "growth.seeds"],
}


def curated_level(pid: str, auto: str) -> str:
    for lvl, ids in CURATED_LEVEL.items():
        if pid in ids:
            return lvl
    return auto


def fmt_range(r: pd.Series) -> str:
    return f"{r['range']} ({r['default']})"


def write_tables(rec: pd.DataFrame, curated: dict) -> dict:
    """Markdown ranked tables, one per plan, keyed by plan."""
    tables = {}
    for plan in PLANS:
        g = rec[rec[f"mu_{plan}"].notna()].sort_values(f"mu_{plan}", ascending=False)
        lines = ["| # | Setting | Range (default) | Influence mu*: Boulder / Tempe / Madison | Noticeable in | Sobol S1 / ST | Interacts with | Recommendation | Level for #78 |",
                 "| ---: | --- | --- | --- | ---: | --- | --- | --- | --- |"]
        for i, (_, r) in enumerate(g.iterrows(), 1):
            hidden = plan in str(r["hidden_in_ui"]).split("|")
            name = r["label"] + (" *(hidden in the UI for this plan)*" if hidden else "")
            f = lambda c: "n/a" if pd.isna(r.get(f"mu_{plan}_{c}")) else f"{r[f'mu_{plan}_{c}']:.2g}"  # noqa: E731
            st = "" if pd.isna(r.get(f"ST_{plan}")) else f"zones {r[f'S1_{plan}']:.2f} / {r[f'ST_{plan}']:.2f}; residents {r[f'S1p_{plan}']:.2f} / {r[f'STp_{plan}']:.2f}"
            note = curated.get(r["param"], "")
            flags = r["flags"] if isinstance(r["flags"], str) else ""
            text = "; ".join(x for x in [note, flags] if x)
            auto = r.get(f"level_{plan}", "")
            lvl = auto if auto == "Drop" else curated_level(r["param"], auto)
            lines.append(f"| {i} | {name} | {fmt_range(r)} | {f('boulder')} / {f('tempe')} / {f('madison')} | {100 * r[f'hit_{plan}']:.0f}% | {st} | {r['interactions'] if isinstance(r['interactions'], str) else ''} | {text} | {lvl} |")
        tables[plan] = "\n".join(lines)
    return tables


GAVG_DESC = ["gyration", "compactness", "pieces", "largestPiece", "footprintCells", "fractalDim", "floodResidents", "walkShedShare"]


def gavg_table() -> pd.DataFrame:
    """Growth settings averaged over seeds: a one-way ANOVA of each footprint descriptor across the setting's values.
    A setting is detectable when a descriptor differs across its values by more than the seed-to-seed spread
    (Bonferroni over the descriptors tested)."""
    from scipy.stats import f_oneway

    g = read_all("gavg")
    if g.empty:
        return g
    rows = []
    for (city, model, param), x in g.groupby(["city", "model", "param"]):
        best_p, best_eta, best_d = 1.0, 0.0, ""
        zs = []
        for d in GAVG_DESC:
            if d not in x:
                continue
            groups = [v[d].dropna().values for _, v in x.groupby("level")]
            if len(groups) < 2 or min(len(v) for v in groups) < 3 or np.allclose(np.concatenate(groups).std(), 0):
                continue
            try:
                f, p = f_oneway(*groups)
            except Exception:
                continue
            allv = np.concatenate(groups)
            ssb = sum(len(v) * (v.mean() - allv.mean()) ** 2 for v in groups)
            eta = ssb / ((allv - allv.mean()) ** 2).sum()
            sw = np.sqrt(np.mean([v.var(ddof=1) for v in groups]))
            zs.append((max(v.mean() for v in groups) - min(v.mean() for v in groups)) / sw if sw > 0 else 0)
            if p < best_p:
                best_p, best_eta, best_d = p, eta, d
        nd = len(zs)
        rows.append({"city": city, "model": model, "param": param, "p_adj": min(1.0, best_p * max(nd, 1)), "eta2": best_eta, "descriptor": best_d,
                     "range_in_sd": float(np.mean(zs)) if zs else 0.0})
    t = pd.DataFrame(rows)
    t["detectable"] = t.p_adj < 0.05
    t.to_csv(RES / "growth_seed_averaged.csv", index=False, float_format="%.3g")
    return t


def assemble(tables: dict, ga: pd.DataFrame) -> None:
    """Fill the {{TABLE:plan}} and {{GAVG}} markers of REPORT.template.md."""
    tpl = (HERE / "REPORT.template.md").read_text()
    for plan, t in tables.items():
        tpl = tpl.replace("{{TABLE:" + plan + "}}", t)
    if not ga.empty:
        p = ga.assign(d=ga.detectable.map({True: "yes", False: "no"})).pivot_table(index=["model", "param"], columns="city", values="d", aggfunc="first").reset_index()
        tpl = tpl.replace("{{GAVG}}", "\n".join(["| " + " | ".join(map(str, p.columns)) + " |", "| " + " | ".join("---" for _ in p.columns) + " |"] + ["| " + " | ".join(map(str, r)) + " |" for r in p.itertuples(index=False)]))
    (HERE / "REPORT.md").write_text(tpl)
