# City Morph settings: which ones matter?

> **Before Census residents.** These results were measured while today's residents were estimated from building footprints.
> Since #175 they are 2020 Census block counts, and the *Calibrate to Census* switch listed below is gone. The sweep has not
> been rerun.

Sensitivity analysis of every user-facing setting (issue #82). It feeds the simplification work (#78) and the three-model growth cleanup (#83).
This file is generated: edit `REPORT.template.md` and run `analyze.py report` (see `README.md`). Raw numbers are in `results/`, plots in `figures/`.

> **Snapshot.** These results were computed on the code as of commit `077e5b8` (after #83 and #84). Later
> changes to transit routing (#85, #90), growth-plan hubs (#93) and the four-step budget (#94) are not
> reflected in section 7 or in the transit rows; land-use results are unaffected. Rerun with
> `bash analysis/sensitivity/run.sh` (about 75 minutes on 4 cores) to refresh.

## 1. Summary

- **A handful of land-exclusion settings decide most of what the map looks like.** In all three plans the strongest are the industry buffer, the nuisance retreat share, terrain sensitivity, the wildfire extent, the wildfire weight and buffer, the flood extent (very large in Tempe, near zero in Madison), intensity, and the growth mode. In growth, the target size is first.
- **Most settings do nothing noticeable.** About one in five of the 68 settings scores below 2 on the influence scale (under about twice the noticeable threshold) in every plan (the "noticeable" line used throughout).
- **Several controls respond identically and should become one.** The three center counts have a response correlation of 0.997 to 1.00; the industry and power buffers are at 0.93 to 0.97.
- **Some ranges waste the slider.** Maximum stories is flat above 10; intensity is flat above about 1.25 and does its work below 0.6; the wildfire buffer keeps changing to 1,500 m and then the plan cannot fit its target; the noise slider is a staircase.
- **Two of the strongest settings have no control at all** (the wildfire and nuisance weights, set only by profiles).
- **Bugs found:** see section 8.
- **Growth models are noisy.** One seed cannot tell a growth setting from seed noise. Averaged over 8 seeds every growth setting is detectable in all three cities (section 6), so they are real but need the seed-averaging that the interface already offers.

## 2. How to read this

*Method.* The model runs headlessly in Node on the real data bundles for Boulder, Tempe and Madison. Plans: sprawl repair, clean slate, growth (clean slate and growth under two profiles; repair under three).

1. **One-at-a-time sweeps** (`results/oat_summary.csv`): each setting across 7 to 11 values plus beyond-range values, everything else at the profile's value.
2. **Morris screening** (`results/morris_by_city.csv`): 4 levels, 12 trajectories for repair and 10 for clean slate and growth, per city. The influence number mu* is the mean over steps of the larger of two noticeability scores: spatial (cells that change zone, or residents who move block to block, as a multiple of the noticeable threshold of 2% and 1%) and metric (largest headline-metric change as a multiple of a tolerance of 5% of the default value, with floors). One unit means "just noticeable"; values are capped at 100.
3. **Sobol indices** (`results/sobol.csv`) for the 15 settings that ranked highest in each plan, per city, then averaged: S1 is the setting alone, ST includes its interactions. ST minus S1 is the interaction share. Outputs are the share of cells that change zone and the share of residents who move; S1 for clean slate and growth has very wide confidence intervals, so use ST there.
4. **Two-way sweeps** (`results/pairs.csv`): 5 by 5 grids for pairs that looked like they interact; the interaction index is how far the grid is from the sum of the two single-setting effects.
5. **Growth noise.** Twelve seeds for each of the three growth models in each city (`results/noise_floor.csv`) set the seed-to-seed spread. Growth settings are judged against it (section 6).
6. **Transit** (`results/transit_summary.csv`): each network setting swept alone; the network is deterministic.

*Hit rate* ("Noticeable in") is the share of Morris steps that changed the map or a headline metric by more than the noticeable threshold.
*Level for #78* is a suggestion for the staged interface: Beginner, Intermediate, Advanced, or Drop. Settings hidden in the UI for a plan are marked.
A setting that is not listed in a plan's table does not apply there.

Caveats: distance-to-default outputs measure change, not good or bad; categorical settings are treated as ordered in Morris screening; street-layout settings were swept one at a time and not in Morris (they redraw streets and rarely change zones); Boulder is the only city with a Blue Line and view corridors, so settings for those are Boulder-only evidence; the clean slate is hypersensitive (almost any land-affecting change re-lays the whole lattice, so influence is high and spiky there).

## 3. Sprawl repair: every setting, ranked

| # | Setting | Range (default) | Influence mu*: Boulder / Tempe / Madison | Noticeable in | Sobol S1 / ST | Interacts with | Recommendation | Level for #78 |
| ---: | --- | --- | --- | ---: | --- | --- | --- | --- |
| 1 | Industry buffer | 0-1000 by 50 (0) | 33 / 58 / 54 | 100% | zones -0.02 / 0.03; residents 0.34 / 0.24 | Intensity (0.49); Retreat share, nuisances (0.47) | Keep, and merge the six nuisance buffers into one control with a kind picker; industry alone carries most of the effect; default is off; Expand: still changing past the maximum; Merge with Power plant buffer (response correlation 0.97, growth); Merge with Power plant buffer (response correlation 0.93, repair); Couple | Intermediate |
| 2 | Retreat share, nuisances | 0-1 by 0.05 (0) | 21 / 71 / 45 | 100% | zones 0.00 / 0.00; residents 0.25 / 0.22 | Industry buffer (0.47) | Keep; among the strongest in repair; merge its share with the nuisance buffer so they are one control; Merge with Keep airports and seaports (response correlation 0.95, clean); Couple | Intermediate |
| 3 | Terrain sensitivity | 0.5-1.5 by 0.05 (1) | 24 / 35 / 42 | 100% | zones 0.23 / 0.53; residents 0.08 / 0.03 | many (ST - S1 = 0.31); Wildfire land: weight (no control) (0.51); Fire buffer (0.48) | Keep, and rename for what it does (how much slope, creeks and hilltops repel building). It overlaps the individual weights below; Narrow: the upper half of the range changes little; Expand: still changing below the minimum; Couple | Intermediate |
| 4 | Wildfire extent | wildland|exposed (wildland) | 41 / 17 / 38 | 100% | zones 0.02 / 0.12; residents 0.07 / 0.06 |  | Keep; the strongest wildfire switch. On a clean slate or in growth in Boulder, 'plus directly exposed' removes most of the buildable land | Intermediate |
| 5 | Flood extent | floodway|100yr|500yr (floodway) | 8.7 / 81 / 0.19 | 50% | zones 0.00 / 0.00; residents 0.06 / 0.11 |  | Keep (it sets which flood zone every flood setting means); large where the 500-year zone is wide (Tempe), none in Madison | Intermediate |
| 6 | Intensity | 0.6-1.6 by 0.05 (1.1) | 34 / 10 / 33 | 72% | zones 0.00 / 0.00; residents -0.01 / 0.05 | Industry buffer (0.49) | Re-range: the effect is at 0.3 to 1.0 and it flattens above about 1.25, because a 25% growth target already fits; couple it with the target (it matters when the target is large); Expand: still changing below the minimum; Couple | Intermediate |
| 7 | Wildfire land: weight (no control) | 0-1 by 0.05 (0.6) | 19 / 11 / 47 | 86% | zones 0.20 / 0.54; residents 0.03 / 0.12 | many (ST - S1 = 0.34); Fire buffer (0.54); Terrain sensitivity (0.51); Nuisance land: weight (no control) (0.48) | Surface it or fix it: no control, yet it ranks among the strongest settings in every plan; No control: set only by profiles; Couple | Intermediate |
| 8 | Growth mode | target|buildout (target) | 25 / 17 / 31 | 42% | zones 0.00 / 0.00; residents 0.23 / 0.46 |  | Keep as a two-way choice (fit a target, or fill to capacity); it swaps which of the other controls matters | Intermediate |
| 9 | Fire buffer | 0-2000 by 50 (400) | 35 / 7.2 / 20 | 61% | zones 0.03 / 0.13; residents -0.05 / 0.06 | Wildfire land: weight (no control) (0.54); Terrain sensitivity (0.48) | Keep; rises steadily to 1,500 m, and beyond about 1,750 m the plan cannot fit its target (shortfall): re-range to 0-1,500 m; Couple | Intermediate |
| 10 | Mitigation measure | channel|levee|detention|fill|restoration (channel) | 2.7 / 45 / 1.1 | 58% | zones 0.01 / 0.01; residents 0.06 / 0.06 | Floodplain reduction (0.52) | Keep at Advanced, and couple with the reduction: measure only acts when the reduction is above 0; Couple | Intermediate |
| 11 | Floodplain reduction | 0-1 by 0.05 (0) | 6 / 38 / 1.1 | 69% | zones 0.00 / 0.01; residents 0.01 / 0.03 | Mitigation measure (0.52) | Keep at Advanced; Tempe is where it matters (500-year plain); Couple | Intermediate |
| 12 | Retreat share, floods | 0-1 by 0.05 (0.25) | 8.2 / 32 / 1 | 56% | zones 0.00 / 0.00; residents 0.05 / 0.14 |  | Keep; moves residents out of the flood zone nearly in proportion; hidden for clean slate and growth | Intermediate |
| 13 | Nuisance land: weight (no control) | 0-1 by 0.05 (0.6) | 12 / 5.6 / 23 | 72% | zones 0.08 / 0.12; residents -0.01 / 0.00 | Wildfire land: weight (no control) (0.48) | Surface it or fix it: no control, yet it moves a large share of cells; merge with the nuisance buffers and retreat share; No control: set only by profiles; Narrow: the upper half of the range changes little; Couple | Intermediate |
| 14 | Calibrate to Census | false|true (false) | 1.5 / 34 / 3.8 | 94% | zones 0.00 / 0.00; residents 0.01 / 0.00 |  | Keep as a switch; it rescales today's residents (Tempe 273,547 to 235,587), so every share moves | Intermediate |
| 15 | Transit emphasis | 0.6-1.6 by 0.05 (1.1) | 8.5 / 8.5 / 17 | 94% | zones -0.00 / 0.01; residents 0.01 / 0.01 |  | Keep, but it changes zones only slightly (spatial q 2-4 at the extremes) and leaves the transit share unchanged in Boulder; Expand: still changing below the minimum | Intermediate |
| 16 | Floodplains: weight | 0-1 by 0.05 (0.9) | 15 / 13 / 1 | 61% |  |  | Keep (Intermediate); acts on new homes in the floodplain; couple with the buffer | Intermediate |
| 17 | New residents to welcome (share of today) | 0-2 by 0.1 (0.25) | 20 / 1.2 / 6.4 | 28% |  |  | Keep. Total residents placed is the plainest lever; beyond 2x today the plan cannot fit them (shortfall) | Beginner |
| 18 | Height limit (stories) | 2-12 by 1 (5) | 2.3 / 6.9 / 17 | 50% |  |  | Narrow to 2-10: 10, 11 and 12 give identical maps; 2 to 5 carries the effect; Narrow: the upper half of the range changes little; Expand: still changing below the minimum | Beginner |
| 19 | Retreat share, wildfire | 0-1 by 0.05 (0) | 4.2 / 3.3 / 18 | 64% |  |  | Keep; same pattern as flood retreat, in Madison and Boulder | Intermediate |
| 20 | Power plant buffer | 0-1000 by 50 (300) | 8.4 / 6.2 / 8.2 | 67% |  |  | Merge into the single nuisance buffer (response correlation 0.93 with industry); Expand: still changing past the maximum; Merge with Industry buffer (response correlation 0.97, growth); Merge with Industry buffer (response correlation 0.93, repair) | Intermediate |
| 21 | Aviation noise at or above (dB) | 0-80 by 5 (60) | 0 / 9 / 3.5 | 50% |  |  | Replace with discrete noise bands: the response is step-like (in Madison 10 to 40 dB give identical results, 70 dB and up none); Check: non-monotone response | Advanced |
| 22 | Steep slopes: threshold | 5-30 by 1 (15) | 6.3 / 0.88 / 5.2 | 47% |  | Steep slopes: weight (0.59) | Interacts with the weight; the weight 0 setting turns it off; Narrow: the upper half of the range changes little; Expand: still changing below the minimum; Merge with Hilltops: prominence threshold (response correlation 0.91, clean); Couple | Advanced |
| 23 | Hilltops: prominence threshold | 3-40 by 1 (12) | 6.2 / 0.46 / 5.7 | 53% |  |  | Narrow candidate: see the sweep plot for where the response ends; Narrow: the upper half of the range changes little; Expand: still changing below the minimum; Merge with Steep slopes: threshold (response correlation 0.91, clean) | Advanced |
| 24 | Lakes: setback | 0-250 by 5 (50) | 2.9 / 0.95 / 7.5 | 58% |  |  | Madison-heavy; check whether the upper end is still changing before narrowing; Expand: still changing past the maximum | Advanced |
| 25 | Steep slopes: weight | 0-1 by 0.05 (0.7) | 4.7 / 0.3 / 5.6 | 31% |  | Steep slopes: threshold (0.59) | Couple with the threshold: a weight of 0 turns the threshold off; Couple | Advanced |
| 26 | Site centers by | activity|terrain|blend (activity) | 5.2 / 1.9 / 2.9 | 78% |  |  | Keep at Advanced: a three-way choice with a small effect on the map | Advanced |
| 27 | Lakes: weight | 0-1 by 0.05 (0.8) | 2.2 / 1.6 / 6.2 | 36% |  |  | Merge with the shoreline setback (one 'protect water edges' control) | Advanced |
| 28 | Town centers | 0-6 by 1 (3) | 4.5 / 1.6 / 3.7 | 72% |  | Regional urban cores (0.57); Neighborhood centers (0.51) | Merge into one 'Number of centers' control; the effect is small (zones change by at most about 3%, totals unchanged); Expand: still changing past the maximum; Merge with Neighborhood centers (response correlation 1.00, repair); Merge with Regional urban cores (response correlation 1.00, repair); Couple | Advanced |
| 29 | Residual-risk penalty | 0-1 by 0.05 (0.25) | 1.2 / 8.1 / 0.11 | 25% |  |  | Merge into the reduction or drop: non-monotone and weak outside Tempe | Advanced |
| 30 | Floodplains: offset | 0-200 by 10 (30) | 6.7 / 0.77 / 1.9 | 50% |  |  | Couple with the flood weight (acts only when the weight is above 0); Expand: still changing past the maximum | Advanced |
| 31 | Green budget | 0.5-2 by 0.05 (1.05) | 3.9 / 1.5 / 2.9 | 56% |  |  | Weak on the map; acts mainly on green per resident (about +3% in growth). Keep for a park-oriented scenario, or merge into it; Expand: still changing past the maximum | Intermediate |
| 32 | School grounds: weight | 0-1 by 0.05 (1) | 1.8 / 2 / 2.8 | 61% |  |  | Keep as a switch (protected at 1, off at 0); intermediate values give nothing extra | Advanced |
| 33 | Neighborhood centers | 0-16 by 1 (8) | 3.6 / 1 / 1.8 | 75% |  | Town centers (0.51) | Merge (above); it saturates at 14 in Boulder (17 centers exist in total; 16 and 28 give identical results); Merge with Town centers (response correlation 1.00, repair); Merge with Regional urban cores (response correlation 1.00, repair); Couple | Advanced |
| 34 | Creeks: setback | 0-200 by 5 (30) | 2.9 / 0.11 / 2.2 | 42% |  | Creeks: weight (0.49) | Keep at Advanced; effect rises through the whole range in Boulder and Madison; Check: non-monotone response; Couple | Advanced |
| 35 | Airport buffer | 0-1000 by 50 (300) | 2 / 0.0046 / 3.1 | 50% |  |  | Merge into the single nuisance buffer; Expand: still changing past the maximum | Advanced |
| 36 | Street conversion | 0.6-1.6 by 0.05 (1) | 2.1 / 0.68 / 2.3 | 39% |  |  | Drop: no noticeable effect anywhere in its range (spatial q at most about 1) | Advanced |
| 37 | Regional urban cores | 0-2 by 1 (1) | 2.7 / 0.97 / 1.3 | 42% |  | Town centers (0.57) | Merge: the three center counts give the same response (correlation 0.997 to 1.00) and the data holds only a limited number of candidate centers; Merge with Town centers (response correlation 1.00, repair); Merge with Neighborhood centers (response correlation 1.00, repair); Couple | Advanced |
| 38 | Natural by default: prominences | false|true (true) | 1.7 / 0.14 / 3.1 | 19% |  |  | Merge with the floodway switch (above) | Advanced |
| 39 | Hospitals and stations: buffer | 0-500 by 25 (150) | 2.4 / 1.1 / 0.85 | 47% |  |  | Advanced: weak map effect; Expand: still changing past the maximum; Check: non-monotone response | Advanced |
| 40 | Wastewater buffer | 0-1000 by 50 (300) | 0.00021 / 3.1 / 0.72 | 39% |  |  | Merge into the single nuisance buffer; Expand: still changing past the maximum; Merge with Industry buffer (response correlation 0.91, growth) | Advanced |
| 41 | Hospitals and stations: weight | 0-1 by 0.05 (0.3) | 1.4 / 0.38 / 1.3 | 36% |  |  | Merge with the nuisance weight, or drop: weak effect | Advanced |
| 42 | Landfill buffer | 0-1000 by 50 (500) | 0 / 0 / 2.8 | 28% |  |  | Merge into the single nuisance buffer | Advanced |
| 43 | Creeks: weight | 0-1 by 0.05 (0.8) | 1.7 / 0.025 / 1.1 | 28% |  | Creeks: setback (0.49) | Drop or merge with the setback: weak on its own; interacts with the buffer; Couple | Advanced |
| 44 | Natural by default: floodways | false|true (true) | 2 / 0.41 / 0.2 | 33% |  |  | Merge the two 'natural by default' switches into one; each has a small effect | Advanced |
| 45 | View corridors: weight | 0-1 by 0.05 (1) | 0.38 / n/a / n/a | 8% |  |  | Replace with a switch: below 0.5 nothing changes; Boulder only (no view targets elsewhere) | Drop |
| 46 | Hilltops: weight | 0-1 by 0.05 (0.5) | 0.71 / 0.0036 / 0.0075 | 11% |  |  | Drop: no noticeable effect anywhere | Drop |
| 47 | Which land to raise (fill) | populated|farthest (populated) | 0.48 / 0 / 0.11 | 3% |  |  | Drop: small change in flood residents and no zone change | Advanced |
| 48 | Blue Line: no development above | false|true (true) | 0.089 / n/a / n/a | 0% |  |  | Keep as a switch where the city has a Blue Line (Boulder only); it changes under 0.1% of cells | Drop |
| 49 | Public view parks | 0-20 by 1 (4) | 0.21 / 0 / 0 | 0% |  |  | Drop or redesign: 0 to 20 parks add about 15 ha of green (1%); each park is a single 100 m cell; Drop (fix at default) | Drop |
| 50 | Levee fails | false|true (false) | 0 / 0 / 0.11 | 0% |  |  | Drop from the main panel: shows only in one metric | Advanced |

![Repair ranking](figures/rank_repair.png)
![Repair Morris](figures/morris_repair.png)
![Repair sweeps](figures/sweeps_repair.png)
![Repair Sobol](figures/sobol_repair.png)
![Repair interactions](figures/pairs_repair.png)

## 4. Clean slate: every setting, ranked

| # | Setting | Range (default) | Influence mu*: Boulder / Tempe / Madison | Noticeable in | Sobol S1 / ST | Interacts with | Recommendation | Level for #78 |
| ---: | --- | --- | --- | ---: | --- | --- | --- | --- |
| 1 | Growth mode | target|buildout (target) | 57 / 43 / 75 | 77% | zones 0.10 / 0.04; residents 0.06 / 0.08 |  | Keep as a two-way choice (fit a target, or fill to capacity); it swaps which of the other controls matters | Intermediate |
| 2 | Industry buffer | 0-1000 by 50 (0) | 39 / 48 / 74 | 83% | zones 0.09 / 0.05; residents 0.10 / 0.05 | Intensity (0.49); Retreat share, nuisances (0.47) | Keep, and merge the six nuisance buffers into one control with a kind picker; industry alone carries most of the effect; default is off; Expand: still changing past the maximum; Merge with Power plant buffer (response correlation 0.97, growth); Merge with Power plant buffer (response correlation 0.93, repair); Couple | Intermediate |
| 3 | Intensity | 0.6-1.6 by 0.05 (1.1) | 26 / 43 / 85 | 90% | zones -0.09 / 0.02; residents -0.03 / 0.00 | Industry buffer (0.49) | Re-range: the effect is at 0.3 to 1.0 and it flattens above about 1.25, because a 25% growth target already fits; couple it with the target (it matters when the target is large); Expand: still changing below the minimum; Couple | Intermediate |
| 4 | Wildfire extent | wildland|exposed (wildland) | 59 / 31 / 63 | 73% | zones -0.42 / 0.32; residents -0.02 / 0.24 |  | Keep; the strongest wildfire switch. On a clean slate or in growth in Boulder, 'plus directly exposed' removes most of the buildable land | Intermediate |
| 5 | Terrain sensitivity | 0.5-1.5 by 0.05 (1) | 26 / 66 / 61 | 90% | zones -0.55 / 0.29; residents -0.16 / 0.17 | many (ST - S1 = 0.31); Wildfire land: weight (no control) (0.51); Fire buffer (0.48) | Keep, and rename for what it does (how much slope, creeks and hilltops repel building). It overlaps the individual weights below; Narrow: the upper half of the range changes little; Expand: still changing below the minimum; Couple | Intermediate |
| 6 | Wildfire land: weight (no control) | 0-1 by 0.05 (0.6) | 44 / 25 / 71 | 70% | zones -0.38 / 0.45; residents -0.18 / 0.36 | many (ST - S1 = 0.34); Fire buffer (0.54); Terrain sensitivity (0.51); Nuisance land: weight (no control) (0.48) | Surface it or fix it: no control, yet it ranks among the strongest settings in every plan; No control: set only by profiles; Couple | Beginner |
| 7 | Fire buffer | 0-2000 by 50 (400) | 32 / 30 / 55 | 73% | zones 0.24 / 0.14; residents -0.11 / 0.15 | Wildfire land: weight (no control) (0.54); Terrain sensitivity (0.48) | Keep; rises steadily to 1,500 m, and beyond about 1,750 m the plan cannot fit its target (shortfall): re-range to 0-1,500 m; Couple | Intermediate |
| 8 | Steep slopes: threshold | 5-30 by 1 (15) | 27 / 4.5 / 51 | 87% | zones 0.13 / 0.01; residents 0.03 / 0.00 | Steep slopes: weight (0.59) | Interacts with the weight; the weight 0 setting turns it off; Narrow: the upper half of the range changes little; Expand: still changing below the minimum; Merge with Hilltops: prominence threshold (response correlation 0.91, clean); Couple | Intermediate |
| 9 | Flood extent | floodway|100yr|500yr (floodway) | 7.8 / 70 / 0.39 | 43% | zones 0.08 / 0.20; residents 0.11 / 0.21 |  | Keep (it sets which flood zone every flood setting means); large where the 500-year zone is wide (Tempe), none in Madison | Intermediate |
| 10 | Retreat share, nuisances *(hidden in the UI for this plan)* | 0-1 by 0.05 (0) | 22 / 11 / 31 | 40% | zones 0.01 / 0.00; residents 0.00 / 0.00 | Industry buffer (0.47) | Keep; among the strongest in repair; merge its share with the nuisance buffer so they are one control; Merge with Keep airports and seaports (response correlation 0.95, clean); Couple | Intermediate |
| 11 | New residents to welcome (share of today) | 0-2 by 0.1 (0.25) | 26 / 21 / 16 | 27% | zones -0.07 / 0.01; residents -0.01 / 0.00 |  | Keep. Total residents placed is the plainest lever; beyond 2x today the plan cannot fit them (shortfall) | Beginner |
| 12 | Hilltops: prominence threshold | 3-40 by 1 (12) | 19 / 2.2 / 39 | 70% | zones -0.10 / 0.03; residents -0.03 / 0.02 |  | Narrow candidate: see the sweep plot for where the response ends; Narrow: the upper half of the range changes little; Expand: still changing below the minimum; Merge with Steep slopes: threshold (response correlation 0.91, clean) | Intermediate |
| 13 | Nuisance land: weight (no control) | 0-1 by 0.05 (0.6) | 12 / 24 / 19 | 70% | zones 0.37 / 0.08; residents -0.01 / 0.00 | Wildfire land: weight (no control) (0.48) | Surface it or fix it: no control, yet it moves a large share of cells; merge with the nuisance buffers and retreat share; No control: set only by profiles; Narrow: the upper half of the range changes little; Couple | Intermediate |
| 14 | Retreat share, wildfire *(hidden in the UI for this plan)* | 0-1 by 0.05 (0) | 15 / 0.068 / 38 | 27% | zones -0.17 / 0.11; residents -0.02 / 0.00 |  | Keep; same pattern as flood retreat, in Madison and Boulder | Intermediate |
| 15 | Lakes: setback | 0-250 by 5 (50) | 9 / 7.7 / 35 | 77% | zones -0.08 / 0.04; residents -0.03 / 0.00 |  | Madison-heavy; check whether the upper end is still changing before narrowing; Expand: still changing past the maximum | Intermediate |
| 16 | Floodplains: offset | 0-200 by 10 (30) | 25 / 6.7 / 19 | 73% |  |  | Couple with the flood weight (acts only when the weight is above 0); Expand: still changing past the maximum | Intermediate |
| 17 | Floodplains: weight | 0-1 by 0.05 (0.9) | 14 / 26 / 8 | 70% |  |  | Keep (Intermediate); acts on new homes in the floodplain; couple with the buffer | Intermediate |
| 18 | Jobs to plan (0.7 = today’s jobs) | 0.7-2 by 0.1 (0.7) | 9.2 / 8.7 / 25 | 53% |  |  | Keep at Advanced (clean slate only); moves jobs and the non-residential floor area | Intermediate |
| 19 | Height limit (stories) | 2-12 by 1 (5) | 4.7 / 11 / 24 | 63% |  |  | Narrow to 2-10: 10, 11 and 12 give identical maps; 2 to 5 carries the effect; Narrow: the upper half of the range changes little; Expand: still changing below the minimum | Beginner |
| 20 | Retreat share, floods *(hidden in the UI for this plan)* | 0-1 by 0.05 (0.25) | 8.4 / 30 / 0.66 | 27% |  |  | Keep; moves residents out of the flood zone nearly in proportion; hidden for clean slate and growth | Intermediate |
| 21 | Floodplain reduction | 0-1 by 0.05 (0) | 4 / 27 / 0.39 | 33% |  | Mitigation measure (0.52) | Keep at Advanced; Tempe is where it matters (500-year plain); Couple | Intermediate |
| 22 | Neighborhood bus routes | false|true (true) | 8.8 / 8.2 / 11 | 73% |  |  | Keep as a switch: transit share falls from 0.91 to 0.42 with no change to the map (Boulder) | Intermediate |
| 23 | Keep airports and seaports | false|true (true) | 3.6 / 1.4 / 21 | 53% |  |  | Keep at Advanced (airports, seaports); Merge with Retreat share, nuisances (response correlation 0.95, clean) | Intermediate |
| 24 | Lakes: weight | 0-1 by 0.05 (0.8) | 4.5 / 1.9 / 20 | 47% |  |  | Merge with the shoreline setback (one 'protect water edges' control) | Advanced |
| 25 | Residual-risk penalty | 0-1 by 0.05 (0.25) | 3.2 / 20 / 2.2 | 37% |  |  | Merge into the reduction or drop: non-monotone and weak outside Tempe | Advanced |
| 26 | Calibrate to Census | false|true (false) | 3.7 / 14 / 7.1 | 100% |  |  | Keep as a switch; it rescales today's residents (Tempe 273,547 to 235,587), so every share moves | Intermediate |
| 27 | Mitigation measure | channel|levee|detention|fill|restoration (channel) | 3.9 / 18 / 1.9 | 40% |  | Floodplain reduction (0.52) | Keep at Advanced, and couple with the reduction: measure only acts when the reduction is above 0; Couple | Advanced |
| 28 | Hospitals and stations: weight | 0-1 by 0.05 (0.3) | 13 / 4.6 / 4.4 | 40% |  |  | Merge with the nuisance weight, or drop: weak effect | Advanced |
| 29 | Aviation noise at or above (dB) | 0-80 by 5 (60) | 0 / 4.3 / 16 | 27% |  |  | Replace with discrete noise bands: the response is step-like (in Madison 10 to 40 dB give identical results, 70 dB and up none); Check: non-monotone response | Advanced |
| 30 | Power plant buffer | 0-1000 by 50 (300) | 3.6 / 5 / 11 | 60% |  |  | Merge into the single nuisance buffer (response correlation 0.93 with industry); Expand: still changing past the maximum; Merge with Industry buffer (response correlation 0.97, growth); Merge with Industry buffer (response correlation 0.93, repair) | Advanced |
| 31 | Steep slopes: weight | 0-1 by 0.05 (0.7) | 1.4 / 1.1 / 17 | 20% |  | Steep slopes: threshold (0.59) | Couple with the threshold: a weight of 0 turns the threshold off; Couple | Advanced |
| 32 | Block size | 0.5-2 by 0.1 (1) | 14 / 0.81 / 2.4 | 47% |  |  | Keep with the street pattern | Advanced |
| 33 | Street pattern | square|rotated|hex|triangular|voronoi|terrain|superblock (square) | 2.5 / 2.9 / 11 | 47% |  |  | Keep, but judge it by the streets: rotated, terrain and superblock leave zones unchanged and redraw the streets | Intermediate |
| 34 | School grounds: weight | 0-1 by 0.05 (1) | 3.4 / 4.1 / 7.9 | 73% |  |  | Keep as a switch (protected at 1, off at 0); intermediate values give nothing extra | Advanced |
| 35 | Creeks: setback | 0-200 by 5 (30) | 12 / 0.48 / 2.7 | 53% |  | Creeks: weight (0.49) | Keep at Advanced; effect rises through the whole range in Boulder and Madison; Check: non-monotone response; Couple | Advanced |
| 36 | Creeks: weight | 0-1 by 0.05 (0.8) | 7.1 / 0.67 / 4.5 | 40% |  | Creeks: setback (0.49) | Drop or merge with the setback: weak on its own; interacts with the buffer; Couple | Advanced |
| 37 | Green budget | 0.5-2 by 0.05 (1.05) | 2.3 / 4.2 / 2.8 | 63% |  |  | Weak on the map; acts mainly on green per resident (about +3% in growth). Keep for a park-oriented scenario, or merge into it; Expand: still changing past the maximum | Intermediate |
| 38 | Hospitals and stations: buffer | 0-500 by 25 (150) | 2.4 / 2.8 / 4.1 | 53% |  |  | Advanced: weak map effect; Expand: still changing past the maximum; Check: non-monotone response | Advanced |
| 39 | Wastewater buffer | 0-1000 by 50 (300) | 0 / 5.9 / 0.33 | 27% |  |  | Merge into the single nuisance buffer; Expand: still changing past the maximum; Merge with Industry buffer (response correlation 0.91, growth) | Advanced |
| 40 | Landfill buffer | 0-1000 by 50 (500) | 0 / 0 / 4.5 | 13% |  |  | Merge into the single nuisance buffer | Advanced |
| 41 | Transit emphasis | 0.6-1.6 by 0.05 (1.1) | 0.67 / 1.1 / 2.1 | 53% |  |  | Keep, but it changes zones only slightly (spatial q 2-4 at the extremes) and leaves the transit share unchanged in Boulder; Expand: still changing below the minimum | Intermediate |
| 42 | Airport buffer | 0-1000 by 50 (300) | 2 / 0.041 / 1.7 | 30% |  |  | Merge into the single nuisance buffer; Expand: still changing past the maximum | Advanced |
| 43 | Natural by default: floodways | false|true (true) | 1.8 / 1.4 / 0.13 | 17% |  |  | Merge the two 'natural by default' switches into one; each has a small effect | Advanced |
| 44 | Blue Line: no development above | false|true (true) | 0.86 / n/a / n/a | 10% |  |  | Keep as a switch where the city has a Blue Line (Boulder only); it changes under 0.1% of cells | Advanced |
| 45 | View corridors: weight | 0-1 by 0.05 (1) | 0.86 / n/a / n/a | 20% |  |  | Replace with a switch: below 0.5 nothing changes; Boulder only (no view targets elsewhere) | Advanced |
| 46 | Natural by default: prominences | false|true (true) | 0.72 / 0.046 / 1.5 | 20% |  |  | Merge with the floodway switch (above) | Advanced |
| 47 | Local stop spacing | 200-800 by 50 (400) | 0.59 / 0.32 / 0.52 | 27% |  |  | Drop: changes the transit share by a few points across the range and no zones; Drop (fix at default) | Drop |
| 48 | Hilltops: weight | 0-1 by 0.05 (0.5) | 0.21 / 0 / 1.1 | 13% |  |  | Drop: no noticeable effect anywhere | Drop |
| 49 | Public view parks | 0-20 by 1 (4) | 0.94 / 0 / 0 | 3% |  |  | Drop or redesign: 0 to 20 parks add about 15 ha of green (1%); each park is a single 100 m cell; Drop (fix at default) | Drop |
| 50 | Levee fails | false|true (false) | 0.02 / 0.00096 / 0.35 | 3% |  |  | Drop from the main panel: shows only in one metric | Advanced |
| 51 | Irregularity | 0.05-1 by 0.05 (0.6) | 0.35 / 0 / 0 | 7% |  |  | Keep with the Voronoi pattern (no zone effect) | Advanced |
| 52 | Which land to raise (fill) | populated|farthest (populated) | 0.0028 / 0.00096 / 0.06 | 0% |  |  | Drop: small change in flood residents and no zone change | Advanced |
| 53 | Site centers by *(hidden in the UI for this plan)* | activity|terrain|blend (activity) | 0 / 0 / 0 | 0% |  |  | Keep at Advanced: a three-way choice with a small effect on the map | Drop |
| 54 | Town centers *(hidden in the UI for this plan)* | 0-6 by 1 (3) | 0 / 0 / 0 | 0% |  | Regional urban cores (0.57); Neighborhood centers (0.51) | Merge into one 'Number of centers' control; the effect is small (zones change by at most about 3%, totals unchanged); Expand: still changing past the maximum; Merge with Neighborhood centers (response correlation 1.00, repair); Merge with Regional urban cores (response correlation 1.00, repair); Couple | Drop |
| 55 | Neighborhood centers *(hidden in the UI for this plan)* | 0-16 by 1 (8) | 0 / 0 / 0 | 0% |  | Town centers (0.51) | Merge (above); it saturates at 14 in Boulder (17 centers exist in total; 16 and 28 give identical results); Merge with Town centers (response correlation 1.00, repair); Merge with Regional urban cores (response correlation 1.00, repair); Couple | Drop |
| 56 | Regional urban cores *(hidden in the UI for this plan)* | 0-2 by 1 (1) | 0 / 0 / 0 | 0% |  | Town centers (0.57) | Merge: the three center counts give the same response (correlation 0.997 to 1.00) and the data holds only a limited number of candidate centers; Merge with Town centers (response correlation 1.00, repair); Merge with Neighborhood centers (response correlation 1.00, repair); Couple | Drop |
| 57 | Street conversion *(hidden in the UI for this plan)* | 0.6-1.6 by 0.05 (1) | 0 / 0 / 0 | 0% |  |  | Drop: no noticeable effect anywhere in its range (spatial q at most about 1) | Drop |
| 58 | Grid rotation (-46 = the city’s own) | -46-45 by 1 (-46) | 0 / 0 / 0 | 0% |  |  | Keep with the street pattern (no zone effect; streets move); Drop (fix at default) | Drop |
| 59 | Arterial spacing | 400-800 by 50 (600) | 0 / 0 / 0 | 0% |  |  | Keep with the superblock pattern (no zone effect); Drop (fix at default) | Drop |

![Clean slate ranking](figures/rank_clean.png)
![Clean slate Morris](figures/morris_clean.png)
![Clean slate sweeps](figures/sweeps_clean.png)
![Clean slate Sobol](figures/sobol_clean.png)
![Clean slate interactions](figures/pairs_clean.png)

## 5. Growth: every setting, ranked

The growth influence below is measured with the model's default seed, so the growth-model settings are noise-dominated here; section 6 judges them properly.

| # | Setting | Range (default) | Influence mu*: Boulder / Tempe / Madison | Noticeable in | Sobol S1 / ST | Interacts with | Recommendation | Level for #78 |
| ---: | --- | --- | --- | ---: | --- | --- | --- | --- |
| 1 | New residents to welcome (share of today) | 0-2 by 0.1 (0.25) | 70 / 84 / 33 | 70% | zones -0.06 / 0.11; residents 0.07 / 0.04 |  | Keep. Total residents placed is the plainest lever; beyond 2x today the plan cannot fit them (shortfall) | Beginner |
| 2 | Wildfire extent | wildland|exposed (wildland) | 60 / 44 / 74 | 98% | zones -0.10 / 0.24; residents 0.17 / 0.44 |  | Keep; the strongest wildfire switch. On a clean slate or in growth in Boulder, 'plus directly exposed' removes most of the buildable land | Intermediate |
| 3 | Wildfire land: weight (no control) | 0-1 by 0.05 (0.6) | 48 / 52 / 61 | 97% | zones -0.22 / 0.56; residents 0.06 / 0.68 | many (ST - S1 = 0.34); Fire buffer (0.54); Terrain sensitivity (0.51); Nuisance land: weight (no control) (0.48) | Surface it or fix it: no control, yet it ranks among the strongest settings in every plan; No control: set only by profiles; Couple | Beginner |
| 4 | Terrain sensitivity | 0.5-1.5 by 0.05 (1) | 40 / 58 / 59 | 92% | zones 0.06 / 0.33; residents 0.15 / 0.36 | many (ST - S1 = 0.31); Wildfire land: weight (no control) (0.51); Fire buffer (0.48) | Keep, and rename for what it does (how much slope, creeks and hilltops repel building). It overlaps the individual weights below; Narrow: the upper half of the range changes little; Expand: still changing below the minimum; Couple | Intermediate |
| 5 | Industry buffer | 0-1000 by 50 (0) | 28 / 59 / 46 | 80% | zones -0.13 / 0.08; residents -0.06 / 0.04 | Intensity (0.49); Retreat share, nuisances (0.47) | Keep, and merge the six nuisance buffers into one control with a kind picker; industry alone carries most of the effect; default is off; Expand: still changing past the maximum; Merge with Power plant buffer (response correlation 0.97, growth); Merge with Power plant buffer (response correlation 0.93, repair); Couple | Intermediate |
| 6 | Fire buffer | 0-2000 by 50 (400) | 56 / 34 / 33 | 67% | zones -0.16 / 0.16; residents -0.04 / 0.27 | Wildfire land: weight (no control) (0.54); Terrain sensitivity (0.48) | Keep; rises steadily to 1,500 m, and beyond about 1,750 m the plan cannot fit its target (shortfall): re-range to 0-1,500 m; Couple | Beginner |
| 7 | Nuisance land: weight (no control) | 0-1 by 0.05 (0.6) | 33 / 26 / 54 | 77% | zones -0.17 / 0.14; residents 0.04 / 0.04 | Wildfire land: weight (no control) (0.48) | Surface it or fix it: no control, yet it moves a large share of cells; merge with the nuisance buffers and retreat share; No control: set only by profiles; Narrow: the upper half of the range changes little; Couple | Intermediate |
| 8 | Intensity | 0.6-1.6 by 0.05 (1.1) | 14 / 27 / 28 | 86% | zones -0.08 / 0.05; residents -0.00 / 0.02 | Industry buffer (0.49) | Re-range: the effect is at 0.3 to 1.0 and it flattens above about 1.25, because a 25% growth target already fits; couple it with the target (it matters when the target is large); Expand: still changing below the minimum; Couple | Intermediate |
| 9 | Height limit (stories) | 2-12 by 1 (5) | 11 / 11 / 31 | 74% | zones -0.07 / 0.01; residents -0.01 / 0.01 |  | Narrow to 2-10: 10, 11 and 12 give identical maps; 2 to 5 carries the effect; Narrow: the upper half of the range changes little; Expand: still changing below the minimum | Beginner |
| 10 | Floodplains: weight | 0-1 by 0.05 (0.9) | 21 / 22 / 7.7 | 87% | zones -0.18 / 0.13; residents 0.00 / 0.06 |  | Keep (Intermediate); acts on new homes in the floodplain; couple with the buffer | Intermediate |
| 11 | Seeds | 1-8 by 1 (3) | 16 / 15 / 8.5 | 51% | zones -0.05 / 0.03; residents -0.00 / 0.01 |  | Keep: the number of seeds is the most reliable of the growth settings (detectable in every city) | Intermediate |
| 12 | Floodplains: offset | 0-200 by 10 (30) | 14 / 3.3 / 14 | 71% | zones -0.08 / 0.02; residents -0.03 / 0.01 |  | Couple with the flood weight (acts only when the weight is above 0); Expand: still changing past the maximum | Intermediate |
| 13 | Green budget | 0.5-2 by 0.05 (1.05) | 2.7 / 5.8 / 21 | 59% | zones 0.01 / 0.00; residents 0.00 / 0.00 |  | Weak on the map; acts mainly on green per resident (about +3% in growth). Keep for a park-oriented scenario, or merge into it; Expand: still changing past the maximum | Intermediate |
| 14 | Spring stiffness (gravity and springs) | 0-1 by 0.05 (0.3) | 12 / 8.7 / 4.6 | 57% | zones -0.00 / 0.00; residents 0.00 / 0.00 |  | Keep with the gravity model (detectable when seed-averaged) | Intermediate |
| 15 | Hospitals and stations: weight | 0-1 by 0.05 (0.3) | 3.9 / 2.7 / 19 | 53% |  |  | Merge with the nuisance weight, or drop: weak effect | Intermediate |
| 16 | Temperature T (annealing) | 0.05-1.5 by 0.05 (0.3) | 17 / 4.9 / 2.3 | 57% |  | Agglomeration J (annealing) (0.51) | Keep with the annealing model (detectable when seed-averaged); interacts with coupling; Couple | Intermediate |
| 17 | Power plant buffer | 0-1000 by 50 (300) | 2.7 / 11 / 9.9 | 59% |  |  | Merge into the single nuisance buffer (response correlation 0.93 with industry); Expand: still changing past the maximum; Merge with Industry buffer (response correlation 0.97, growth); Merge with Industry buffer (response correlation 0.93, repair) | Intermediate |
| 18 | Hilltops: prominence threshold | 3-40 by 1 (12) | 15 / 2.1 / 6.7 | 49% |  |  | Narrow candidate: see the sweep plot for where the response ends; Narrow: the upper half of the range changes little; Expand: still changing below the minimum; Merge with Steep slopes: threshold (response correlation 0.91, clean) | Intermediate |
| 19 | Calibrate to Census | false|true (false) | 3.7 / 11 / 7.4 | 97% |  |  | Keep as a switch; it rescales today's residents (Tempe 273,547 to 235,587), so every share moves | Intermediate |
| 20 | Lakes: setback | 0-250 by 5 (50) | 5.8 / 6.5 / 8.6 | 69% |  |  | Madison-heavy; check whether the upper end is still changing before narrowing; Expand: still changing past the maximum | Intermediate |
| 21 | Creeks: setback | 0-200 by 5 (30) | 14 / 1.2 / 4.5 | 58% |  | Creeks: weight (0.49) | Keep at Advanced; effect rises through the whole range in Boulder and Madison; Check: non-monotone response; Couple | Advanced |
| 22 | Hospitals and stations: buffer | 0-500 by 25 (150) | 8.9 / 5.8 / 4.6 | 63% |  |  | Advanced: weak map effect; Expand: still changing past the maximum; Check: non-monotone response | Advanced |
| 23 | Blue Line: no development above | false|true (true) | 6.1 / n/a / n/a | 47% |  |  | Keep as a switch where the city has a Blue Line (Boulder only); it changes under 0.1% of cells | Advanced |
| 24 | Lakes: weight | 0-1 by 0.05 (0.8) | 4.2 / 1.6 / 12 | 48% |  |  | Merge with the shoreline setback (one 'protect water edges' control) | Advanced |
| 25 | Agglomeration J (annealing) | 0-2 by 0.1 (1) | 5 / 3.4 / 9.4 | 50% |  | Temperature T (annealing) (0.51) | Keep with the annealing model (detectable when seed-averaged); interacts with temperature; Couple | Advanced |
| 26 | Natural by default: floodways | false|true (true) | 14 / 0.11 / 3.9 | 43% |  |  | Merge the two 'natural by default' switches into one; each has a small effect | Advanced |
| 27 | School grounds: weight | 0-1 by 0.05 (1) | 5.3 / 5.6 / 5.3 | 77% |  |  | Keep as a switch (protected at 1, off at 0); intermediate values give nothing extra | Advanced |
| 28 | Steep slopes: weight | 0-1 by 0.05 (0.7) | 4.5 / 3.5 / 7.4 | 63% |  | Steep slopes: threshold (0.59) | Couple with the threshold: a weight of 0 turns the threshold off; Couple | Advanced |
| 29 | Street pattern | square|rotated|hex|triangular|voronoi|terrain|superblock (square) | 0.94 / 2.9 / 10 | 43% |  |  | Keep, but judge it by the streets: rotated, terrain and superblock leave zones unchanged and redraw the streets | Intermediate |
| 30 | Block size | 0.5-2 by 0.1 (1) | 3.8 / 8.4 / 1.9 | 62% |  |  | Keep with the street pattern | Advanced |
| 31 | Floodplain reduction *(hidden in the UI for this plan)* | 0-1 by 0.05 (0) | 5.6 / 3.9 / 4.5 | 58% |  | Mitigation measure (0.52) | Keep at Advanced; Tempe is where it matters (500-year plain); Couple | Intermediate |
| 32 | Natural by default: prominences | false|true (true) | 7.5 / 0.37 / 4 | 33% |  |  | Merge with the floodway switch (above) | Advanced |
| 33 | Sticking probability (aggregation) | 0-1 by 0.05 (0.8) | 7.5 / 2.6 / 1.5 | 53% |  | Directedness (aggregation) (0.55) | Keep with the aggregation model (detectable in all cities when seed-averaged); interacts with directedness, so consider one combined control; Couple | Advanced |
| 34 | Mitigation measure *(hidden in the UI for this plan)* | channel|levee|detention|fill|restoration (channel) | 1.9 / 6 / 3.2 | 33% |  | Floodplain reduction (0.52) | Keep at Advanced, and couple with the reduction: measure only acts when the reduction is above 0; Couple | Advanced |
| 35 | Steep slopes: threshold | 5-30 by 1 (15) | 3.5 / 2.7 / 2.5 | 42% |  | Steep slopes: weight (0.59) | Interacts with the weight; the weight 0 setting turns it off; Narrow: the upper half of the range changes little; Expand: still changing below the minimum; Merge with Hilltops: prominence threshold (response correlation 0.91, clean); Couple | Advanced |
| 36 | Directedness (aggregation) | 0-1 by 0.05 (0.35) | 4 / 1.4 / 2.3 | 37% |  | Sticking probability (aggregation) (0.55) | Keep with the aggregation model; one seed cannot show it, but averaged over 8 seeds it is detectable in all three cities; Couple | Advanced |
| 37 | Airport buffer | 0-1000 by 50 (300) | 4.9 / 0.59 / 2.1 | 46% |  |  | Merge into the single nuisance buffer; Expand: still changing past the maximum | Advanced |
| 38 | Wastewater buffer | 0-1000 by 50 (300) | 0 / 5.3 / 1.7 | 37% |  |  | Merge into the single nuisance buffer; Expand: still changing past the maximum; Merge with Industry buffer (response correlation 0.91, growth) | Advanced |
| 39 | Residual-risk penalty *(hidden in the UI for this plan)* | 0-1 by 0.05 (0.25) | 2.9 / 0.78 / 3.2 | 33% |  |  | Merge into the reduction or drop: non-monotone and weak outside Tempe | Advanced |
| 40 | Creeks: weight | 0-1 by 0.05 (0.8) | 3.8 / 1 / 1.3 | 30% |  | Creeks: setback (0.49) | Drop or merge with the setback: weak on its own; interacts with the buffer; Couple | Advanced |
| 41 | Gravity (gravity and springs) | 0-1 by 0.05 (0.6) | 1.6 / 3.3 / 1 | 40% |  |  | Keep with the gravity model (detectable when seed-averaged) | Advanced |
| 42 | Aviation noise at or above (dB) | 0-80 by 5 (60) | 0 / 4.8 / 0.76 | 23% |  |  | Replace with discrete noise bands: the response is step-like (in Madison 10 to 40 dB give identical results, 70 dB and up none); Check: non-monotone response | Advanced |
| 43 | View corridors: weight | 0-1 by 0.05 (1) | 1.8 / n/a / n/a | 40% |  |  | Replace with a switch: below 0.5 nothing changes; Boulder only (no view targets elsewhere) | Advanced |
| 44 | Hilltops: weight | 0-1 by 0.05 (0.5) | 2.3 / 0.39 / 2 | 18% |  |  | Drop: no noticeable effect anywhere | Advanced |
| 45 | Irregularity | 0.05-1 by 0.05 (0.6) | 0.15 / 0.16 / 3.8 | 8% |  |  | Keep with the Voronoi pattern (no zone effect) | Advanced |
| 46 | Landfill buffer | 0-1000 by 50 (500) | 0 / 0 / 2.2 | 14% |  |  | Merge into the single nuisance buffer | Advanced |
| 47 | Which land to raise (fill) *(hidden in the UI for this plan)* | populated|farthest (populated) | 0.66 / 0 / 0 | 3% |  |  | Drop: small change in flood residents and no zone change | Advanced |
| 48 | Levee fails *(hidden in the UI for this plan)* | false|true (false) | 0 / 0.15 / 0 | 2% |  |  | Drop from the main panel: shows only in one metric | Advanced |
| 49 | Transit emphasis | 0.6-1.6 by 0.05 (1.1) | 0 / 0 / 0 | 0% |  |  | Keep, but it changes zones only slightly (spatial q 2-4 at the extremes) and leaves the transit share unchanged in Boulder; Expand: still changing below the minimum | Drop |
| 50 | Retreat share, nuisances *(hidden in the UI for this plan)* | 0-1 by 0.05 (0) | 0 / 0 / 0 | 0% |  | Industry buffer (0.47) | Keep; among the strongest in repair; merge its share with the nuisance buffer so they are one control; Merge with Keep airports and seaports (response correlation 0.95, clean); Couple | Drop |
| 51 | Retreat share, floods *(hidden in the UI for this plan)* | 0-1 by 0.05 (0.25) | 0 / 0 / 0 | 0% |  |  | Keep; moves residents out of the flood zone nearly in proportion; hidden for clean slate and growth | Drop |
| 52 | Flood extent | floodway|100yr|500yr (floodway) | 0 / 0 / 0 | 0% |  |  | Keep (it sets which flood zone every flood setting means); large where the 500-year zone is wide (Tempe), none in Madison | Drop |
| 53 | Retreat share, wildfire *(hidden in the UI for this plan)* | 0-1 by 0.05 (0) | 0 / 0 / 0 | 0% |  |  | Keep; same pattern as flood retreat, in Madison and Boulder | Drop |
| 54 | Town centers *(hidden in the UI for this plan)* | 0-6 by 1 (3) | 0 / 0 / 0 | 0% |  | Regional urban cores (0.57); Neighborhood centers (0.51) | Merge into one 'Number of centers' control; the effect is small (zones change by at most about 3%, totals unchanged); Expand: still changing past the maximum; Merge with Neighborhood centers (response correlation 1.00, repair); Merge with Regional urban cores (response correlation 1.00, repair); Couple | Drop |
| 55 | Site centers by *(hidden in the UI for this plan)* | activity|terrain|blend (activity) | 0 / 0 / 0 | 0% |  |  | Keep at Advanced: a three-way choice with a small effect on the map | Drop |
| 56 | Neighborhood centers *(hidden in the UI for this plan)* | 0-16 by 1 (8) | 0 / 0 / 0 | 0% |  | Town centers (0.51) | Merge (above); it saturates at 14 in Boulder (17 centers exist in total; 16 and 28 give identical results); Merge with Town centers (response correlation 1.00, repair); Merge with Regional urban cores (response correlation 1.00, repair); Couple | Drop |
| 57 | Street conversion *(hidden in the UI for this plan)* | 0.6-1.6 by 0.05 (1) | 0 / 0 / 0 | 0% |  |  | Drop: no noticeable effect anywhere in its range (spatial q at most about 1) | Drop |
| 58 | Regional urban cores *(hidden in the UI for this plan)* | 0-2 by 1 (1) | 0 / 0 / 0 | 0% |  | Town centers (0.57) | Merge: the three center counts give the same response (correlation 0.997 to 1.00) and the data holds only a limited number of candidate centers; Merge with Town centers (response correlation 1.00, repair); Merge with Neighborhood centers (response correlation 1.00, repair); Couple | Drop |
| 59 | Public view parks | 0-20 by 1 (4) | 0 / 0 / 0 | 0% |  |  | Drop or redesign: 0 to 20 parks add about 15 ha of green (1%); each park is a single 100 m cell; Drop (fix at default) | Drop |
| 60 | Grid rotation (-46 = the city’s own) | -46-45 by 1 (-46) | 0 / 0 / 0 | 0% |  |  | Keep with the street pattern (no zone effect; streets move); Drop (fix at default) | Drop |
| 61 | Arterial spacing | 400-800 by 50 (600) | 0 / 0 / 0 | 0% |  |  | Keep with the superblock pattern (no zone effect); Drop (fix at default) | Drop |

![Growth ranking](figures/rank_growth.png)
![Growth Morris](figures/morris_growth.png)
![Growth sweeps](figures/sweeps_growth.png)
![Growth Sobol](figures/sobol_growth.png)
![Growth interactions](figures/pairs_growth.png)

## 6. Growth noise and seed-averaged settings

Two seeds of the same growth model differ by 4 to 14% of cells in zone and 12 to 57% of residents block to block (annealing is the noisiest). Single-seed sweeps of the growth-model settings therefore all look alike (every non-default value looks "noticeable" and none is distinguishable).

![Growth seed noise](figures/growth_noise.png)

To see through the noise each growth setting was run at 5 values times 8 seeds and tested against the seed spread (one-way analysis of variance on footprint descriptors, Bonferroni corrected). "yes" means the setting changes the grown footprint by more than seeds do (`results/growth_seed_averaged.csv`):

| model | param | boulder | madison | tempe |
| --- | --- | --- | --- | --- |
| aggregation | growth.directedness | yes | yes | yes |
| aggregation | growth.seeds | yes | yes | yes |
| aggregation | growth.stick | yes | yes | yes |
| aggregation | maxStories | yes | yes | yes |
| aggregation | penalties.flood.weight | yes | yes | yes |
| aggregation | profile.green | no | yes | yes |
| aggregation | profile.intensity | yes | yes | yes |
| aggregation | profile.terrainSensitivity | yes | yes | yes |
| aggregation | targetFrac | yes | yes | yes |
| annealing | growth.coupling | yes | yes | yes |
| annealing | growth.temperature | yes | yes | yes |
| gravity | growth.gravity | yes | yes | yes |
| gravity | growth.seeds | yes | yes | yes |
| gravity | growth.spring | yes | yes | yes |

Except for the green share in Boulder, every setting listed is detectable in every city. They are real effects, but only visible on average over several seeds. In the interface that argues for showing the averaged result (or an outline of several seeds) rather than a single draw whenever the user moves one of these.

## 7. Transit network settings

![Transit](figures/transit.png)

- The budget (km of line) is the strongest by far, then the generator choice, the attractor weights, the topology and the cost exponent beta; demand model (od) and decay are modest.
- **Proximity has no measurable effect (line overlap change of at most 0.007) and is a drop candidate.**
- The regional reach is gone since #84, so these effects are for the city plus its 1 km band.

## 8. Bugs and suspicious behavior

1. **Growth with `exposure.fire = exposed` in Boulder** collapses to about 100 developed cells and reports a negative number of residents placed (placed -102,579, shortfall 132,579). The shortfall should be capped at the target and placed at zero.
2. **Show/hide mismatch in growth and clean slate.** In growth, the exposure, nuisance and wildfire settings are the most influential, yet the advanced panel hides several of them; the retreat shares are shown but do nothing. In clean slate and growth, any nonzero retreat share still keeps homes off the land although the control is hidden.
3. **Hidden weights.** `penalties.fire.weight` and `penalties.nuisance.weight` are set by profiles only, yet rank among the strongest settings.
4. **Combinations that place almost nobody** (for example a large wildfire buffer or the industry buffer on top of the terrain penalty) give greenPerResident blow-ups because the denominator is near zero.
5. **Noise slider** is a staircase (identical results for many values) rather than a gradient.
6. **Growth green share** moves green per resident the wrong way in half of the steps in growth (direction check, `results/direction_checks.csv`).
7. **Clean slate hypersensitivity**: nearly any land-affecting change re-lays the lattice, so tiny changes read as large. Not a bug, but it hides real differences.

## 9. What to simplify, in order of UI impact

1. **Merge the three center counts** (regional, town, neighborhood) into one "Number of centers" control. Identical responses; the largest count saturates at the number of centers the data supports.
2. **Merge the nuisance buffers** (industry, airport, port, landfill, wastewater, power) into one control with a kind picker, and join the nuisance retreat share. Industry carries the effect; power tracks it at 0.93 to 0.97.
3. **Drop** the view parks, levee-fails, fill-order, hilltop weight, local stop spacing, transit proximity and (clean slate) street conversion controls, or move them to an expert "developer" panel. None is noticeable in its range in any city tested.
4. **Re-range** maximum stories (2 to 10), intensity (extend low, cap at about 1.25, couple to the target), the wildfire buffer (0 to 1,500 m) and the noise slider (discrete bands).
5. **Couple** controls that only act together: mitigation measure and reduction (strongest interaction in the study), slope weight and buffer, stream weight and buffer, flood weight and buffer, directedness and stick, annealing temperature and coupling, intensity and target, industry buffer and intensity.
6. **Surface or retire** the two hidden weights; the fix that preserves behavior is to expose them as one "Hazard avoidance" control.
7. **Hide plan-inapplicable controls consistently**, and show growth results as an average over seeds.

Suggested staging for #78: Beginner (target size, maximum stories, a few scenario presets), Intermediate (about 15 to 20 of the settings with Intermediate in the tables above), Advanced (everything else that is not Drop).

## 10. Contact sheets

Each sheet has one row per strong setting, with its values across the columns; changed cells compared with the default value are in magenta.

![Boulder repair](figures/sheet_boulder_repair.png)
![Tempe repair](figures/sheet_tempe_repair.png)
![Madison repair](figures/sheet_madison_repair.png)
![Boulder clean](figures/sheet_boulder_clean.png)
![Tempe clean](figures/sheet_tempe_clean.png)
![Madison clean](figures/sheet_madison_clean.png)
![Boulder growth](figures/sheet_boulder_growth.png)
![Tempe growth](figures/sheet_tempe_growth.png)
![Madison growth](figures/sheet_madison_growth.png)

## 11. Proposed follow-up issues

Drafts only; none has been filed.

**1. Merge the three center-count sliders into one**
The regional, town and neighborhood center counts respond almost identically (response correlation 0.997 to 1.00, see #82) and each moves at most about 3% of cells. Replace with one "Number of centers" control (and a tier mix at Advanced). The neighborhood count already saturates at 14 in Boulder.

**2. Merge the six nuisance buffers into one control**
Industry carries the effect; power responds at 0.93 to 0.97 of its response. One control with a kind picker, joined with the nuisance retreat share, removes five sliders. Industry is also the strongest setting in repair, so consider a nonzero default.

**3. Re-range maximum stories, intensity, the wildfire buffer and noise**
Max stories is flat above 10; intensity is flat above about 1.25 and acts below 0.6; the wildfire buffer should stop at 1,500 m (the plan cannot fit its target beyond about 1,750 m); the noise slider gives a staircase (replace with discrete bands). Details and curves in the report.

**4. Fix growth shortfall with `exposure.fire = exposed`**
In Boulder, growth with wildfire set to exposed leaves about 100 cells and reports a negative `placed`. Clamp the metric, and warn the user when the exclusion leaves no room.

**5. Make the plan-specific show/hide rules match what the settings do**
Growth: exposure, nuisance and wildfire settings matter most but are hidden or only partly shown; retreat shares do nothing there. Clean slate: nonzero retreat keeps homes off the land although the control is hidden. Audit `web/src/ui/controls.ts` against `analysis/sensitivity/results/ranked_parameters.csv`.

**6. Expose or retire the hidden hazard weights**
`penalties.fire.weight` and `penalties.nuisance.weight` have no control but rank among the strongest settings. Offer one "Hazard avoidance" control, or fix them at profile values and say so.

**7. Drop or demote low-influence settings**
View parks, levee fails, fill order, hilltop weight, local stop spacing, transit proximity, and street conversion (clean slate) never change 2% of cells or move 1% of residents in any city.

**8. Couple the settings that only act together**
Mitigation measure with reduction; slope, stream and flood weight with their buffers; directedness with stick; annealing temperature with coupling; intensity with target.

**9. Show growth as an average over several seeds**
Single seeds hide every growth-model setting in the noise; averaged over 8 seeds all are detectable. Show an average footprint or a probability map.

**10. Checklist: apply the #82 recommendations in the UI staging (#78)**
Use the "Level for #78" column of the ranked tables.
