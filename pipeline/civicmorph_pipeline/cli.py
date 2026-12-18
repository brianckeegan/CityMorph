"""Command line entry point: ``python -m civicmorph_pipeline --place "Boulder, Colorado, USA"``."""

from __future__ import annotations

import argparse
import re
from pathlib import Path

from .build import build

# City presets: Boulder's Blue Line (5,750 ft) limits city water service up the
# foothills; the protected view backdrop is the face of the Flatirons.
PRESETS = {
    "boulder": {"place": "Boulder, Colorado, USA", "blue_line_m": 1752.6, "backdrop_m": 2050.0,
                "margins": (6000, 1500, 1500, 1500)},
}


def main() -> None:
    ap = argparse.ArgumentParser(description="Build a CivicMorph city data bundle")
    ap.add_argument("--place", help="Place name for OSM geocoding (default: Boulder preset)")
    ap.add_argument("--slug", help="Output folder name")
    ap.add_argument("--out", default="web/public/data", type=Path)
    ap.add_argument("--cache", default=".cache", type=Path)
    ap.add_argument("--cell", default=100.0, type=float, help="Model grid cell size (m)")
    ap.add_argument("--blue-line", type=float, help="Elevation (m) above which development is barred")
    ap.add_argument("--backdrop", type=float, help="Elevation (m) of protected mountain backdrop")
    ap.add_argument("--margin", type=float, nargs=4, metavar=("W", "S", "E", "N"),
                    help="Extent margins around the city boundary (m)")
    a = ap.parse_args()
    preset = PRESETS["boulder"] if not a.place or a.slug == "boulder" else {}
    place = a.place or preset["place"]
    slug = a.slug or re.sub(r"[^a-z0-9]+", "-", place.split(",")[0].lower()).strip("-")
    build(
        place, slug, a.out, a.cache, a.cell,
        margins=tuple(a.margin) if a.margin else preset.get("margins", (2000, 2000, 2000, 2000)),
        blue_line_m=a.blue_line or preset.get("blue_line_m"),
        backdrop_m=a.backdrop or preset.get("backdrop_m"),
    )


if __name__ == "__main__":
    main()
