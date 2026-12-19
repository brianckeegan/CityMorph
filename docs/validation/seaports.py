"""Seaports and river ports in each bundle's extent (OSM ``landuse=port`` / ``industrial=port``).

Reads the manifest's nuisance counts and the ``d_port_min`` field (distance to the nearest port
polygon, capped at 3000 m) for each city, plus the share of cells within 500 m and 1000 m of one
and the residents there.  Usage: python seaports.py
"""
import json

import numpy as np
from common import OUT, cities, load


def main():
    out = {}
    for slug in cities():
        m, f = load(slug)
        d, pop = f["d_port_min"], f["pop0"]
        city = f["city"] > 0.5
        row = {"ports": m["hazards"]["nuisances"]["port"]["count"],
               "names": m["hazards"]["nuisances"]["port"]["names"],
               "cells_within_500m": int(((d <= 500)).sum()), "cells_within_1000m": int(((d <= 1000)).sum()),
               "residents_within_500m": float(pop[city & (d <= 500)].sum()),
               "residents_within_1000m": float(pop[city & (d <= 1000)].sum()),
               "baseline_residents": float(pop[city].sum()),
               "airports": m["hazards"]["nuisances"]["airport"]["count"]}
        out[slug] = row
        print(slug, json.dumps(row))
    (OUT / "seaports.json").write_text(json.dumps(out, indent=1))
    assert np.isfinite(sum(r["residents_within_500m"] for r in out.values()))


if __name__ == "__main__":
    main()
