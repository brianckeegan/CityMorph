"""The cities of the #167 comparison: 12 bundled (tuning) and 10 held out, with 2020 Census counts from the PL file.

`python cities.py` writes results/census_2020.csv: every city's place FIPS, the Census count read from the PL 94-171
file (census.py) and the count the pipeline carries (`PRESETS[...]["census2020"]`, NHGIS), so any difference shows.
"""

from __future__ import annotations

from pathlib import Path

import census
import pandas as pd
from citymorph_pipeline.cli import PRESETS

# slug -> (set, place FIPS, Census region, Overpass place name). Presets take FIPS and place from PRESETS.
HOLDOUT = {
    "durham": ("3719000", "South", "Durham, North Carolina, USA"),
    "evanston": ("1724582", "Midwest", "Evanston, Illinois, USA"),
    "oak-park": ("1754885", "Midwest", "Oak Park, Illinois, USA"),
    "somerville": ("2562535", "Northeast", "Somerville, Massachusetts, USA"),
    "bloomington": ("1805860", "Midwest", "Bloomington, Indiana, USA"),
    "des-moines": ("1921000", "Midwest", "Des Moines, Iowa, USA"),
    "dayton": ("3921000", "Midwest", "Dayton, Ohio, USA"),
    "chattanooga": ("4714000", "South", "Chattanooga, Tennessee, USA"),
    "providence": ("4459000", "Northeast", "Providence, Rhode Island, USA"),
    "plano": ("4858016", "South", "Plano, Texas, USA"),
}
REGION = {"boulder": "West", "ann-arbor": "Midwest", "cambridge": "Northeast", "berkeley": "West",
          "madison": "Midwest", "chapel-hill": "South", "pasadena": "West", "fort-collins": "West",
          "tempe": "West", "eugene": "West", "new-haven": "Northeast", "baton-rouge": "South"}
TUNING = list(PRESETS)
HOLD = list(HOLDOUT)
ALL = TUNING + HOLD
# Presets whose pipeline build adds Overture footprints (the bundles were built that way).
PRESET_FILL = {s for s, p in PRESETS.items() if p.get("fill_buildings")}


def fips(slug: str) -> str:
    return PRESETS[slug]["fips"] if slug in PRESETS else HOLDOUT[slug][0]


def census_for(slug: str) -> int:
    f = fips(slug)
    return census.place_counts(f[:2])[f][1]


def region(slug: str) -> str:
    return REGION[slug] if slug in REGION else HOLDOUT[slug][1]


def census_table() -> pd.DataFrame:
    rows = []
    cache: dict[str, dict] = {}
    for s in ALL:
        f = fips(s)
        pc = cache.setdefault(f[:2], census.place_counts(f[:2]))
        name, n = pc[f]
        rows.append({"slug": s, "set": "tuning" if s in PRESETS else "holdout", "region": region(s), "placeFips": f,
                     "place": name, "census2020_pl": n,
                     "census2020_pipeline": PRESETS[s]["census2020"] if s in PRESETS else None})
    df = pd.DataFrame(rows)
    df["pipeline_minus_pl"] = df["census2020_pipeline"] - df["census2020_pl"]
    return df


if __name__ == "__main__":
    df = census_table()
    out = Path(__file__).resolve().parent / "results" / "census_2020.csv"
    df.to_csv(out, index=False)
    print(df.to_string())
