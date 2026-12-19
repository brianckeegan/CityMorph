"""Compare the OSM aerodrome distance field with the DOT aviation noise bands in each bundle.

The bundle holds both: ``d_airport_min`` (distance from the cell to the nearest OSM aerodrome with
a runway of 600 m or more, capped at 3000 m) and ``noise_av`` (lower bound in dB of the cell's
median 2020 DOT aviation noise band; the legend bands start at 45, 50, 55, 60, 70, 80, 90).
Usage: python airport.py
"""
import json

import numpy as np
from common import OUT, cities, load

RADII = [0, 250, 500, 1000, 1500, 2000, 2500]


def main():
    out = {}
    for slug in cities():
        m, f = load(slug)
        n_air = m["hazards"]["nuisances"]["airport"]
        d, nz = f["d_airport_min"], f["noise_av"]
        row = {"airports": n_air["count"], "names": n_air["names"], "cells": int(nz.size),
               "share_ge45": float((nz >= 45).mean()), "share_ge55": float((nz >= 55).mean()), "share_ge60": float((nz >= 60).mean()),
               "share_ge70": float((nz >= 70).mean())}
        for thr in (60, 70):
            truth = nz >= thr
            res = {}
            for r in RADII:
                buf = d <= r
                tp = int((buf & truth).sum())
                res[str(r)] = {"buffer_cells": int(buf.sum()),
                               "recall": tp / truth.sum() if truth.sum() else None,
                               "precision": tp / buf.sum() if buf.sum() else None}
            row[f"vs_{thr}dB"] = res
            row[f"noise_ge{thr}_cells"] = int(truth.sum())
            row[f"noise_ge{thr}_beyond_reach"] = int((truth & (d >= 3000)).sum())
            best = max(RADII, key=lambda r: (lambda b: (b & truth).sum() / max((b | truth).sum(), 1))(d <= r))
            row[f"best_iou_radius_{thr}dB"] = best
        out[slug] = row
        print(slug, n_air["count"], n_air["names"], row["share_ge60"], row["share_ge70"])
    (OUT / "airport.json").write_text(json.dumps(out, indent=1))


if __name__ == "__main__":
    main()
