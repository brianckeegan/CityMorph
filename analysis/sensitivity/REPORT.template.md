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

{{TABLE:repair}}

![Repair ranking](figures/rank_repair.png)
![Repair Morris](figures/morris_repair.png)
![Repair sweeps](figures/sweeps_repair.png)
![Repair Sobol](figures/sobol_repair.png)
![Repair interactions](figures/pairs_repair.png)

## 4. Clean slate: every setting, ranked

{{TABLE:clean}}

![Clean slate ranking](figures/rank_clean.png)
![Clean slate Morris](figures/morris_clean.png)
![Clean slate sweeps](figures/sweeps_clean.png)
![Clean slate Sobol](figures/sobol_clean.png)
![Clean slate interactions](figures/pairs_clean.png)

## 5. Growth: every setting, ranked

The growth influence below is measured with the model's default seed, so the growth-model settings are noise-dominated here; section 6 judges them properly.

{{TABLE:growth}}

![Growth ranking](figures/rank_growth.png)
![Growth Morris](figures/morris_growth.png)
![Growth sweeps](figures/sweeps_growth.png)
![Growth Sobol](figures/sobol_growth.png)
![Growth interactions](figures/pairs_growth.png)

## 6. Growth noise and seed-averaged settings

Two seeds of the same growth model differ by 4 to 14% of cells in zone and 12 to 57% of residents block to block (annealing is the noisiest). Single-seed sweeps of the growth-model settings therefore all look alike (every non-default value looks "noticeable" and none is distinguishable).

![Growth seed noise](figures/growth_noise.png)

To see through the noise each growth setting was run at 5 values times 8 seeds and tested against the seed spread (one-way analysis of variance on footprint descriptors, Bonferroni corrected). "yes" means the setting changes the grown footprint by more than seeds do (`results/growth_seed_averaged.csv`):

{{GAVG}}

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
