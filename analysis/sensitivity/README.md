# Sensitivity analysis of the City Morph settings (issue #82)

This folder measures how much each user-facing setting changes the built environment, headlessly (Node, no
browser), on the real city bundles in `web/public/data/`. The findings, ranked table, plots and
recommendations are in [`REPORT.md`](REPORT.md).

## Rerun everything

```
bash analysis/sensitivity/run.sh
```

It takes about an hour on four cores (`JOBS=8 bash ...` to use more) and needs Node 22 (`web/` dependencies
are installed with `npm ci` if missing; `tsx` is fetched by `npx`). Python 3 with the packages in
`requirements.txt` makes the tables and plots (the script builds `analysis/sensitivity/.venv` with `uv` or
`venv`). Stages can be run alone: `STAGES=A` sweeps, `STAGES=B` the designs that need A's ranking (Sobol,
two-way grids, contact sheets), `STAGES=C` tables and figures. `CITIES="boulder"` limits the cities.
Everything is seeded; the same code gives the same numbers.

## What runs

| Piece | File | What it does |
| --- | --- | --- |
| Inventory | `lib/inventory.ts`, `inventory.ts` | Every setting with its range, step, default, plans and how to write it into `Params`; `results/inventory.csv`. `web/tests/sensitivityInventory.test.ts` fails when a slider in `web/src/ui/controls.ts` is added, removed or re-ranged without this list following. |
| Loader | `lib/load.ts` | Node version of the bundle loader (`web/src/data/load.ts` needs a browser). |
| Measures | `lib/measure.ts` | Spatial distances between two runs (zone change, footprint Jaccard, resident-map total variation and sliced earth mover's distance, centroid shift, centers), footprint shape, headline metrics, transit line overlap. |
| Sweeps | `sweep.ts` | One job per stage: `oat` (one-at-a-time), `morris` (screening), `sobol`, `pairs` (two-way grids), `noise` (growth seeds), `transit`, `sheets` (maps for contact sheets). |
| Analysis | `analyze.py`, `report.py` | Morris mu*/sigma, Sobol S1/ST with bootstrap intervals, two-way non-additivity, response correlations, the rule-based recommendations, figures. |

Outputs: `results/` (small CSV tables, committed), `figures/` (PNG, committed), `out/` (raw per-run CSVs and
maps; git-ignored, a few tens of megabytes).

## Method in brief

- **Cities.** Boulder (mountains, floodplains, view corridors, the Blue Line), Tempe (flat, desert, 500-year
  floodplain), Madison (largest, lakes).
- **Profiles.** Sprawl repair under *Courtyard city* (the default), *Compact and low-carbon* and *Safe
  ground*; clean slate and growth under the first two. Each starts from `applyProfile(defaultParams(...))`.
- **One-at-a-time.** Each setting takes 7 to 9 values across its control's range, plus values beyond the
  range where the code accepts them and the default, with everything else at the profile's values. A setting
  that only acts in some state (a levee that fails, the rotation of a rotated grid) is swept with that state
  set first (the "context" column of the inventory); the reference run has the same context.
- **Screening.** Morris elementary effects on a 4-level grid (step two thirds of the range), 10 to 12
  trajectories per city and plan. Categories are ordered levels. Each step compares the two runs it joins, so
  influence is *mean noticeability of a two-thirds-range move*.
- **Variance.** Sobol first-order (S1) and total (ST) indices for the 15 most influential settings per plan
  (Saltelli sampling on a quasi-random sequence, N = 192 / 80 / 96 base points for repair / clean / growth,
  other settings at the profile's values), with 95% bootstrap intervals; per city, then averaged.
- **Two-way grids.** 5 x 5 grids for the top pairs and for pairs the model's structure suggests.
- **Noticeable.** One unit of "noticeability" is the larger of (share of cells whose transect zone changes) /
  2% and (share of residents in a different 500 m block) / 1%. The growth plan is random, so its
  noise floor is the same measure between two seeds, and its influence is the shift of the grown footprint's
  shape in seed-to-seed standard deviations.
- **Transit.** Network generators are deterministic. Their settings are swept on a repaired and on a
  clean-slate city; the measure is the share of line cells that moved (200 m raster, 400 m tolerance) plus
  coverage and trip time.
