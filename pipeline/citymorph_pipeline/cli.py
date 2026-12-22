"""Command line entry point.

    python -m citymorph_pipeline                     # Boulder
    python -m citymorph_pipeline --city pasadena     # one preset
    python -m citymorph_pipeline --all               # every preset, then the index
    python -m citymorph_pipeline --place "Ithaca, New York, USA"
"""

from __future__ import annotations

import argparse
import json
import re
import traceback
from pathlib import Path

from .build import build

# Ten prebuilt cities, sampled from the similar-to-Boulder cohort in
# brianckeegan/charting-boulder (2025-06 Population/similar-boulder.json), chosen to vary
# in landform (mountain fronts, hills, river valleys, lakes, desert, a bay) and in sprawl
# pattern. ``view`` is the compass direction of a mountain backdrop worth protecting;
# margins (west, south, east, north, meters) widen the extent toward it. ``census2020``
# (NHGIS place time series, same repository) is shown for reference only: the model's
# baseline is always the OSM estimate.
PRESETS: dict[str, dict] = {
    # Boulder's Blue Line (5,750 ft) limits city water service up the foothills; the
    # protected view backdrop is the face of the Flatirons.
    "boulder": {"place": "Boulder, Colorado, USA", "state": "Colorado", "fips": "0807850", "census2020": 108250,
                "msa": "Boulder, CO MSA", "blue_line_m": 1752.6, "backdrop_m": 2050.0,
                "view": "W", "backdrop": "Flatirons", "margins": (6000, 1500, 1500, 1500)},
    "ann-arbor": {"place": "Ann Arbor, Michigan, USA", "state": "Michigan", "fips": "2603000", "census2020": 123851,
                  "msa": "Ann Arbor, MI MSA", "view": None, "margins": (2000, 2000, 2000, 2000)},
    "cambridge": {"place": "Cambridge, Massachusetts, USA", "state": "Massachusetts", "fips": "2511000", "census2020": 118403,
                  "msa": "Boston–Cambridge–Newton, MA–NH MSA", "view": None,
                  "margins": (1500, 1500, 1500, 1500)},
    "berkeley": {"place": "Berkeley, California, USA", "state": "California", "fips": "0606000", "census2020": 124321,
                 "msa": "San Francisco–Oakland–Berkeley, CA MSA", "view": "E", "backdrop": "Berkeley Hills",
                 "margins": (1500, 1500, 3000, 1500)},
    "madison": {"place": "Madison, Wisconsin, USA", "state": "Wisconsin", "fips": "5548000", "census2020": 269840,
                "msa": "Madison, WI MSA", "view": None, "margins": (2000, 2000, 2000, 2000)},
    # Chapel Hill: a compact Piedmont college town; creek floodplains, no mountain backdrop.
    "chapel-hill": {"place": "Chapel Hill, North Carolina, USA", "state": "North Carolina", "fips": "3711800",
                    "census2020": 61960, "msa": "Durham–Chapel Hill, NC MSA", "view": None,
                    "margins": (1500, 1500, 1500, 1500)},
    "pasadena": {"place": "Pasadena, California, USA", "state": "California", "fips": "0656000", "census2020": 138699,
                 "msa": "Los Angeles–Long Beach–Anaheim, CA MSA", "view": "N",
                 "backdrop": "San Gabriel Mountains", "margins": (2000, 1500, 2000, 5000)},
    "fort-collins": {"place": "Fort Collins, Colorado, USA", "state": "Colorado", "fips": "0827425", "census2020": 169810,
                     "msa": "Fort Collins, CO MSA", "view": "W", "backdrop": "Horsetooth foothills",
                     "margins": (5000, 1500, 1500, 1500)},
    "tempe": {"place": "Tempe, Arizona, USA", "state": "Arizona", "fips": "0473000", "census2020": 180587,
              "msa": "Phoenix–Mesa–Chandler, AZ MSA", "view": None, "margins": (1500, 1500, 1500, 1500)},
    "eugene": {"place": "Eugene, Oregon, USA", "state": "Oregon", "fips": "4123850", "census2020": 176654,
               "msa": "Eugene, OR MSA", "view": "S", "backdrop": "Spencer Butte & South Hills",
               "margins": (2000, 4000, 2000, 2000)},
    # Port cities, so seaport retreat can be exercised (none of the ten above has a port in OSM):
    # New Haven's harbor and the Port of New Haven; Baton Rouge's industrial Mississippi frontage
    # and the Port of Greater Baton Rouge (the west bank is across the river, hence the margin).
    "new-haven": {"place": "New Haven, Connecticut, USA", "state": "Connecticut", "fips": "0952000",
                  "census2020": 134023, "msa": "New Haven–Milford, CT MSA", "view": None,
                  "fill_buildings": "overture",
                  "margins": (1500, 2500, 1500, 1500)},
    "baton-rouge": {"place": "Baton Rouge, Louisiana, USA", "state": "Louisiana", "fips": "2205000",
                    "census2020": 227470, "msa": "Baton Rouge, LA MSA", "view": None,
                    "fill_buildings": "overture",
                    "margins": (3000, 1500, 1500, 3000)},
}


def preset_meta(slug: str) -> dict:
    """Descriptive manifest fields for a preset city (no effect on the model)."""
    p = PRESETS[slug]
    return {"state": p["state"], "placeFips": p["fips"], "msa": p["msa"], "backdropName": p.get("backdrop"),
            "census2020": p.get("census2020")}


def build_preset(slug: str, out: Path, cache: Path, cell: float, fill_buildings: str | None = None) -> Path:
    from .census import add_census

    p = PRESETS[slug]
    meta = preset_meta(slug)
    path = build(p["place"], slug, out, cache, cell, margins=p["margins"], blue_line_m=p.get("blue_line_m"),
                 backdrop_m=p.get("backdrop_m"), view_direction=p.get("view"), meta=meta,
                 fill_buildings=fill_buildings or p.get("fill_buildings"))
    add_census(slug, out, cache)  # today's residents: 2020 Census blocks, not the estimate from buildings
    return path


def write_index(out: Path) -> Path:
    """cities.json: the prebuilt bundles the app can switch between, Boulder first."""
    cities = []
    order = list(PRESETS) + sorted(p.name for p in out.iterdir() if p.is_dir() and p.name not in PRESETS)
    for slug in order:
        mf = out / slug / "manifest.json"
        if not mf.exists():
            continue
        m = json.loads(mf.read_text())
        if slug in PRESETS and any(m.get(k) != v for k, v in preset_meta(slug).items()):
            m.update(preset_meta(slug))  # refresh descriptive fields without a rebuild
            mf.write_text(json.dumps(m, indent=1))
        cities.append({"slug": slug, "name": m["name"], "state": m.get("state"), "msa": m.get("msa"),
                       "population": m["baseline"]["population"], "census2020": m.get("census2020"),
                       "jobs": m["baseline"]["jobs"],
                       "cells": m["nx"] * m["ny"], "backdrop": m.get("backdropName")})
    path = out / "cities.json"
    path.write_text(json.dumps({"default": "boulder", "cities": cities}, indent=1))
    print(f"[index] {len(cities)} cities -> {path}")
    return path


def main() -> None:
    ap = argparse.ArgumentParser(description="Build City Morph city data bundles")
    ap.add_argument("--city", choices=sorted(PRESETS), help="Build one preset city")
    ap.add_argument("--all", action="store_true", help="Build every preset city, then the index")
    ap.add_argument("--index", action="store_true", help="Only rewrite cities.json")
    ap.add_argument("--place", help="Any other place name for OSM geocoding")
    ap.add_argument("--slug", help="Output folder name for --place")
    ap.add_argument("--out", default="web/public/data", type=Path)
    ap.add_argument("--cache", default=".cache", type=Path)
    ap.add_argument("--cell", default=100.0, type=float, help="Model grid cell size (m)")
    ap.add_argument("--blue-line", type=float, help="Elevation (m) above which development is barred")
    ap.add_argument("--backdrop", type=float, help="Elevation (m) of protected mountain backdrop")
    ap.add_argument("--view", choices=["W", "E", "N", "S"], help="Direction of the mountain backdrop")
    ap.add_argument("--fill-buildings", choices=["overture"],
                    help="Add Overture Maps footprints where OSM has no building (needs DuckDB)")
    ap.add_argument("--margin", type=float, nargs=4, metavar=("W", "S", "E", "N"),
                    help="Extent margins around the city boundary (m)")
    a = ap.parse_args()
    if a.index:
        write_index(a.out)
        return
    if a.all:
        for slug in PRESETS:
            try:
                build_preset(slug, a.out, a.cache, a.cell, a.fill_buildings)
            except Exception:  # noqa: BLE001 - keep going: one failed city should not sink the batch
                print(f"[build] {slug} FAILED")
                traceback.print_exc()
        write_index(a.out)
        return
    if a.place:
        slug = a.slug or re.sub(r"[^a-z0-9]+", "-", a.place.split(",")[0].lower()).strip("-")
        build(a.place, slug, a.out, a.cache, a.cell,
              margins=tuple(a.margin) if a.margin else (2000, 2000, 2000, 2000),
              blue_line_m=a.blue_line, backdrop_m=a.backdrop, view_direction=a.view,
              fill_buildings=a.fill_buildings)
    else:
        build_preset(a.city or "boulder", a.out, a.cache, a.cell, a.fill_buildings)
    write_index(a.out)


if __name__ == "__main__":
    main()
