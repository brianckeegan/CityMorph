"""Write results/agg/<slug>[-fill].json for each city: the sums `occ.population` needs (#167).

`<slug>.json` is the OSM-only building set, `<slug>-fill.json` adds Overture footprints where OSM has none (the
pipeline's `--fill-buildings overture`). The bundled New Haven and Baton Rouge are built with the fill, so for them
the "as built" file is `-fill`. Needs the OSM cache (CITYMORPH_OSM_CACHE), the bundles (CITYMORPH_BUNDLES for the
scratch ones) and, for the fill, ovfetch.py's cache. The check column compares the replay with the bundle's `pop0`
for the as-built set (the bundle only exists for cities built with the same code).

    python analysis/population/aggregate_all.py [slug ...]
"""

from __future__ import annotations

import sys

import occ
from cities import ALL, PRESET_FILL


def main() -> None:
    for s in sys.argv[1:] or ALL:
        for fill in (False, True):
            try:
                a = occ.aggregate(s, fill)
            except FileNotFoundError as e:
                print(f"[{s}] fill={fill}: {e}")
                continue
            occ.save(a)
            asbuilt = fill == (s in PRESET_FILL)
            new = occ.population(a, occ.NEW)
            note = f"  as built; bundle {a['bundle_pop0']:,.0f}" if asbuilt else ""
            print(f"[{s}] fill={fill}: NEW {new:,.0f} OLD {occ.population(a, occ.OLD):,.0f}{note}", flush=True)
            if asbuilt:
                assert abs(new - a["bundle_pop0"]) < 1.0, (s, new, a["bundle_pop0"])


if __name__ == "__main__":
    main()
