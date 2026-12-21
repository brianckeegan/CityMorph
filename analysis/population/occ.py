"""The occupancy model of `build.classify_buildings`, in a closed form that can be refit (#167).

The pipeline gives each residential building `footprint * levels / m2_per_resident`. `levels` is the tag
(`building:levels`, else `height / 3.3`) or a default by OSM building type, else 1.5. The rate is 48 m2 for an
attached type or 3+ levels, 28 m2 for a dormitory, 110 m2 otherwise. Those rules are linear in the footprint, so each
city reduces to a handful of sums (`aggregate`), and any set of defaults (`Theta`) gives the city's modeled
population in microseconds. `population(agg, OLD)` and `population(agg, NEW)` reproduce the pre-#157 and #157
pipelines; the bundle's `pop0` is the check.
"""

from __future__ import annotations

import json
import os
from dataclasses import dataclass
from pathlib import Path

import geopandas as gpd
import numpy as np
import pandas as pd
from citymorph_pipeline import build, overture
from lib import OSM_CACHE, load_bundle

HERE = Path(__file__).resolve().parent
OV_CACHE = Path(os.environ.get("CITYMORPH_OVERTURE_CACHE", Path(__file__).resolve().parents[2] / ".cache" / "population" / "overture"))
AGG_DIR = HERE / "results" / "agg"

FALLBACK_TYPES = {"house", "detached", "apartments", "residential"}  # types with their own parameter
ATTACHED_CORE = {"apartments", "terrace", "townhouse", "semidetached_house", "duplex"}


@dataclass(frozen=True)
class Theta:
    """Occupancy assumptions. Defaults are the #157 pipeline."""
    lv_house: float = 1.3       # `house`, `detached` without a levels tag
    lv_apt: float = 2.0         # `apartments`
    lv_res: float = 2.0         # `residential`
    lv_other: float = 1.5       # untyped (`yes`) and types with no default
    per_det: float = 110.0      # m2 of floor per resident, detached
    per_att: float = 48.0       # attached or 3+ levels
    per_dorm: float = 28.0
    res_attached: bool = False  # `building=residential` always attached (the pre-#157 rule)
    scale: float = 1.0          # multiplier on the result (a rate scale)


OLD = Theta(lv_house=1.6, lv_apt=3.0, res_attached=True)
NEW = Theta()


def tagged_levels(b: pd.DataFrame) -> pd.Series:
    """Levels from the tags alone (`building:levels`, else `height / 3.3`); NaN when neither parses."""
    def tag(name: str) -> pd.Series:
        return b[name].astype("string") if name in b else pd.Series(pd.NA, index=b.index, dtype="string")

    lv = pd.to_numeric(tag("building:levels").str.extract(r"([\d.]+)")[0], errors="coerce").astype(float)
    h = pd.to_numeric(tag("height").str.extract(r"([\d.]+)")[0], errors="coerce").astype(float)
    return lv.fillna(h / build.FLOOR_HEIGHT).clip(1, 30)


def classified(slug: str, fill: bool) -> tuple[gpd.GeoDataFrame, dict, np.ndarray]:
    """The pipeline's classified buildings, the cell each falls in, and the bundle's city mask."""
    m, f = load_bundle(slug)
    mask = f["city"] > 0.5
    d = OSM_CACHE / slug
    bld = gpd.read_parquet(d / "osm_buildings.parquet").to_crs(m["crs"])
    lu = gpd.read_parquet(d / "osm_landuse.parquet").to_crs(m["crs"])
    if fill:
        ov = gpd.read_parquet(OV_CACHE / slug / f"overture_buildings_{overture.RELEASE}.parquet")
        bld, _ = overture.fill_buildings(bld, ov)
    b = build.classify_buildings(bld, lu)
    tag = tagged_levels(b)
    b["tagged"] = tag.notna()
    pts = b.geometry.representative_point()
    xmin, ymin = m["extent"][:2]
    col = ((pts.x - xmin) // m["cellSize"]).astype(int).to_numpy()
    row = ((pts.y - ymin) // m["cellSize"]).astype(int).to_numpy()
    ok = (col >= 0) & (col < m["nx"]) & (row >= 0) & (row < m["ny"])
    b = b[ok].copy()
    b["cell"] = row[ok] * m["nx"] + col[ok]
    b["in_mask"] = mask[b["cell"].to_numpy()]
    return b, f, mask


def aggregate(slug: str, fill: bool) -> dict:
    """Sums that rebuild the city's modeled population under any `Theta` (see `population`)."""
    b, f, mask = classified(slug, fill)
    r = b[(b["kind"] == "res") & b["in_mask"]]
    asbuilt = float(r["residents"].sum())
    t = r[r["tagged"]]
    u = r[~r["tagged"]]
    lv = t["levels"]
    dorm = t["building"] == "dormitory"
    att = (t["building"].isin(ATTACHED_CORE) | (lv >= 3)) & ~dorm
    resi_lt3 = (t["building"] == "residential") & (lv < 3) & ~dorm
    out = {
        "slug": slug, "fill": fill, "bundle_pop0": float(f["pop0"][mask].sum()), "pipeline_residents": asbuilt,
        "res_buildings": len(r), "tagged_share": float(r["tagged"].mean()),
        "T_det": float((t.loc[~dorm & ~att & ~resi_lt3, "footprint"] * lv[~dorm & ~att & ~resi_lt3]).sum()),
        "T_att": float((t.loc[att & ~resi_lt3, "footprint"] * lv[att & ~resi_lt3]).sum()),
        "T_dorm": float((t.loc[dorm, "footprint"] * lv[dorm]).sum()),
        "T_resi_lt3": float((t.loc[resi_lt3, "footprint"] * lv[resi_lt3]).sum()),
        "U": {k: float(v) for k, v in u.groupby("building")["footprint"].sum().items()},
    }
    return out


def _lv(ty: str, th: Theta) -> float:
    if ty in ("house", "detached"):
        return th.lv_house
    if ty == "apartments":
        return th.lv_apt
    if ty == "residential":
        return th.lv_res
    if ty == "dormitory":
        return build.DEFAULT_LEVELS["dormitory"]
    if ty in ("terrace", "townhouse"):
        return build.DEFAULT_LEVELS[ty]
    return th.lv_other


def population(a: dict, th: Theta) -> float:
    """Modeled residents inside the city mask under the occupancy assumptions `th`."""
    p = a["T_det"] / th.per_det + a["T_att"] / th.per_att + a["T_dorm"] / th.per_dorm
    p += a["T_resi_lt3"] / (th.per_att if th.res_attached else th.per_det)
    att_types = ATTACHED_CORE | ({"residential"} if th.res_attached else set())
    for ty, fp in a["U"].items():
        lv = float(np.clip(_lv(ty, th), 1, 30))
        if ty == "dormitory":
            per = th.per_dorm
        else:
            per = th.per_att if (ty in att_types or lv >= 3) else th.per_det
        p += fp * lv / per
    return p * th.scale


class Stack:
    """Several cities' aggregates as matrices, so a `Theta` is scored on all of them with two matrix products."""

    def __init__(self, aggs: list[dict]):
        self.slugs = [a["slug"] for a in aggs]
        self.types = sorted({t for a in aggs for t in a["U"]})
        self.T = np.array([[a["T_det"], a["T_att"], a["T_dorm"], a["T_resi_lt3"]] for a in aggs])
        self.U = np.array([[a["U"].get(t, 0.0) for t in self.types] for a in aggs])

    def population(self, th: Theta, rows: np.ndarray | None = None) -> np.ndarray:
        T, U = (self.T, self.U) if rows is None else (self.T[rows], self.U[rows])
        att_types = ATTACHED_CORE | ({"residential"} if th.res_attached else set())
        lv = np.clip([_lv(t, th) for t in self.types], 1, 30)
        core = np.array([t in att_types for t in self.types])
        dorm = np.array([t == "dormitory" for t in self.types])
        per = np.where(dorm, th.per_dorm, np.where(core | (lv >= 3), th.per_att, th.per_det))
        p = (T[:, 0] / th.per_det + T[:, 1] / th.per_att + T[:, 2] / th.per_dorm
             + T[:, 3] / (th.per_att if th.res_attached else th.per_det))
        return (p + U @ (lv / per)) * th.scale


def save(a: dict) -> None:
    AGG_DIR.mkdir(parents=True, exist_ok=True)
    (AGG_DIR / f"{a['slug']}{'-fill' if a['fill'] else ''}.json").write_text(json.dumps(a, indent=0))


def load(slug: str, fill: bool) -> dict:
    return json.loads((AGG_DIR / f"{slug}{'-fill' if fill else ''}.json").read_text())

