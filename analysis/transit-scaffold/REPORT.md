# Today's frequent transit as a scaffold (issue #160)

Does today's frequent transit network (#159) work as a **scaffold** for the repaired city: as a prior on where centers go
and on how the new transit network is laid out, instead of designing both from scratch? This is an experiment. The model
side is built and off by default; this report evaluates it on all twelve cities and
recommends which options to expose and at which level.

Everything here is reproducible:

```
npx --yes tsx@4 analysis/transit-scaffold/run.ts      # about 2 minutes: all twelve cities -> results/scenarios.csv, results/dose.csv
python3 analysis/transit-scaffold/tables.py           # -> results/tables.md (the tables below)
```

## The options

All three are off by default, share the `Params.scaffold` group (`siting`, `prior`, `keep`), are carried in share links and
are listed in the sensitivity inventory. They act only in **sprawl repair**, on a bundle that
has frequent lines. A clean slate and a grown city replace the streets today's lines run on, a live-built city has no schedule
data, and Baton Rouge has no frequent line: in all of these the options do nothing, with no error and bit-identical results
(tests: `web/tests/scaffold.test.ts`). Code: `web/src/sim/scaffold.ts`; the nearness to transit is the shared transit anchor
(`web/src/sim/transitAnchor.ts`, #163).

| Option | Setting | What it does |
|---|---|---|
| **1. Siting** | `scaffold.siting`, 0 to 1 | Multiplies a candidate center's siting score by `1 - w + w s`, where `s` is the transit anchor (1 at a frequent stop, falling to 0 at a 600 m walk; a line alone is worth 0.6) times (1 + crossing) / 2. *Crossing* is 0 within a 5-minute walk of one route's line and 1 within a walk of three or more routes (two lines crossing, or several routes sharing a street). In the default mode (centers from the activity clusters) it multiplies a cluster's rank score; in terrain and blend mode it multiplies the cell score. Hand-placed centers (#162) are placed first, and every computed center keeps its tier's spacing from them, so they keep priority. |
| **2. Prior** | `scaffold.prior`, 0 to 1 | Each generator is drawn to today's frequent lines. The four-step model and optimal transport route over a grid whose links along the lines cost up to 60% less (a share of the link within 120 m, or 0.3 grid steps, of a line); optimal transport also starts those links with more conductivity (1 + 3 x prior). The slime mold's street search finds the streets within 60 m of a line cheaper by the same factor. The four-step budget is unchanged. |
| **3. Keep** | `scaffold.keep` | The generators only add to today's frequent network. Its lines (cut into 120 m chords, inside the routing band, once where routes share a street) join the generated lines; a chord the generated lines already follow is not added twice, and the ends of an added run are pulled to a generated line end within 150 m so the network stays one piece. The generated lines are never removed. Retiring a line is a separate provocation. |

## Method

For each city at the app's default settings (`defaultParams`, sprawl repair, centers from the activity clusters), the script
runs the model with each option alone and with all three, then builds all three networks on each plan. "On" means siting 0.6,
prior 0.8 and keep. Because the default siting only chooses among the OSM activity clusters (it can reorder them, not
move them), the experiment is repeated with centers sited by **terrain** and by a **blend**, where the term can put a center
anywhere. Strengths 0.25 to 1 are swept for siting (terrain) and the prior.

Measures:

- **Near frequent**: share of residents within a 5-minute walk (400 m, `d_freq`) of frequent service: the "Near frequent
  transit" metric of the plan. **New homes near frequent** is the share of new homes (the clustering overlay's note).
- **Centers moved**: mean distance (km) from each computed center to the nearest center of the same plan without the option;
  *re-tiered* is the share that stayed but changed tier.
- **On frequent lines** and **new**: the length of the network within 60 m of a frequent line (sampled every 40 m) and the rest.
  A chord added whole when only part is already covered can make "on frequent" slightly exceed today's frequent length.
- What could get worse: **walk to centers** (share of residents within 400 m of a center, `walkShedShare`), **green within
  walk** and green per resident, **hazard exposure** (residents in flood, buffered wildfire and nuisance land), line length,
  residents near a planned stop, and center-to-center travel time.

**A circular result to keep in view.** Siting centers near frequent stops raises "near frequent transit" by construction:
the centers are where the new homes go, and the stops are where we put the centers. The size of that rise is not evidence
that the plan is better. The measures that could *fail* are the ones in the second list; the tables report them next to it.

Cities: Ann Arbor, Baton Rouge, Berkeley, Boulder, Cambridge, Chapel Hill, Eugene, Fort Collins, Madison, New Haven, Pasadena
and Tempe. Baton Rouge has no frequent line, so every option does nothing there (the tables average the other eleven).
Headways are the bundles' scheduled midday headways (20 minutes or better); the bundles' service days differ.

## Results

Means are over the eleven cities with frequent lines. "pp" is percentage points; a change in percent is relative. Optimal transport is the
network shown unless a table says otherwise.

### Table 1. Siting at 0.6 on the app's default (centers from the activity clusters)

| City | Near frequent, base (%) | with siting (%) | New homes near frequent, base (%) | with siting (%) | Centers re-tiered (%) | Walk to centers (pp) | Green within walk (pp) | Hazard exposure (%) |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| ann-arbor | 42.8 | 42.5 | 78.7 | 77.1 | 33.3 | -0.0 | +1.0 | -1.1 |
| berkeley | 72.4 | 75.1 | 85.3 | 100.0 | 16.7 | +1.0 | -0.8 | -1.0 |
| boulder | 38.6 | 39.6 | 66.7 | 71.4 | 16.7 | -0.3 | +0.1 | -0.1 |
| cambridge | 52.3 | 54.0 | 58.0 | 66.2 | 20.0 | -1.2 | -0.6 | +0.0 |
| chapel-hill | 35.7 | 35.7 | 64.8 | 64.8 | 0.0 | +0.0 | +0.0 | +0.0 |
| eugene | 15.7 | 18.9 | 50.8 | 66.8 | 16.7 | -0.6 | -0.4 | +0.0 |
| fort-collins | 14.5 | 15.3 | 40.6 | 44.6 | 0.0 | -0.4 | +0.5 | +0.0 |
| madison | 42.8 | 44.3 | 57.2 | 64.7 | 16.7 | +1.1 | +0.3 | +0.1 |
| new-haven | 47.5 | 47.5 | 70.3 | 70.3 | 0.0 | +0.0 | +0.0 | +0.0 |
| pasadena | 38.2 | 41.0 | 80.0 | 93.9 | 16.7 | +0.8 | +1.3 | +0.0 |
| tempe | 37.8 | 40.1 | 38.7 | 50.0 | 41.7 | +0.1 | +0.3 | -1.7 |
| **mean** | 39.8 | 41.3 | 62.8 | 70.0 | 16.2 | +0.0 | +0.2 | -0.3 |

### Table 2a. Siting at 0.6 with centers sited by terrain (optimal-transport network)

| City | Near frequent, base (%) | with siting (%) | Centers moved (km) | Center walk to frequent stop, base (m) | with siting (m) | Walk to centers (pp) | Green within walk (pp) | Green per resident (%) | Hazard exposure (%) | Line length (%) |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| ann-arbor | 37.1 | 43.0 | 2.19 | 736 | 68 | +6.2 | -4.0 | +0.0 | +0.4 | +59.4 |
| berkeley | 68.3 | 75.1 | 0.78 | 426 | 61 | +1.2 | +4.4 | +0.2 | +0.0 | -20.8 |
| boulder | 32.9 | 42.0 | 1.45 | 893 | 61 | +3.5 | +1.4 | +0.0 | +0.0 | +57.4 |
| cambridge | 46.2 | 57.7 | 0.85 | 537 | 85 | -1.4 | +0.7 | -0.4 | -2.2 | +38.9 |
| chapel-hill | 34.5 | 40.6 | 0.35 | 1105 | 408 | -0.7 | -2.4 | +0.0 | -4.1 | -14.2 |
| eugene | 9.9 | 22.8 | 0.75 | 1207 | 177 | +4.2 | -2.4 | -0.1 | -0.5 | +7.0 |
| fort-collins | 12.3 | 22.4 | 8.58 | 3000 | 80 | +8.7 | +0.9 | -0.1 | +0.1 | -30.1 |
| madison | 37.8 | 46.8 | 5.78 | 2486 | 32 | +8.9 | +3.9 | -0.0 | +0.0 | -31.7 |
| new-haven | 48.4 | 52.1 | 0.78 | 367 | 34 | -4.6 | -2.7 | -0.0 | -0.1 | +24.9 |
| pasadena | 31.3 | 41.6 | 1.57 | 979 | 31 | -2.6 | -0.6 | -0.1 | -0.1 | +41.9 |
| tempe | 37.7 | 43.5 | 9.58 | 2090 | 30 | +3.8 | +1.3 | +0.2 | +0.3 | +57.8 |
| **mean** | 36.0 | 44.3 | 2.97 | 1257 | 97 | +2.5 | +0.1 | -0.0 | -0.6 | +17.3 |

### Table 2b. Siting at 0.6 with centers sited by blend (optimal-transport network)

| City | Near frequent, base (%) | with siting (%) | Centers moved (km) | Center walk to frequent stop, base (m) | with siting (m) | Walk to centers (pp) | Green within walk (pp) | Green per resident (%) | Hazard exposure (%) | Line length (%) |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| ann-arbor | 39.1 | 45.3 | 0.76 | 1220 | 67 | +0.1 | -0.6 | +0.0 | +0.7 | -29.9 |
| berkeley | 72.6 | 75.1 | 0.33 | 324 | 113 | +2.5 | -3.1 | -0.2 | +1.5 | -12.2 |
| boulder | 39.0 | 44.1 | 0.55 | 937 | 79 | -0.8 | +2.7 | +0.0 | -0.1 | -35.5 |
| cambridge | 54.2 | 55.0 | 0.40 | 631 | 159 | +0.8 | +0.0 | -0.0 | -0.0 | +0.8 |
| chapel-hill | 35.4 | 38.4 | 0.17 | 1346 | 926 | +0.9 | +3.1 | +0.0 | +0.3 | +16.5 |
| eugene | 17.4 | 21.2 | 0.38 | 1644 | 898 | +0.4 | -0.7 | -0.1 | -0.3 | -11.0 |
| fort-collins | 11.3 | 21.7 | 0.42 | 923 | 116 | +0.9 | +1.0 | +0.0 | +0.9 | -38.0 |
| madison | 43.5 | 45.8 | 0.65 | 268 | 74 | +1.7 | +1.3 | +0.0 | +0.3 | +25.3 |
| new-haven | 50.1 | 52.9 | 0.28 | 392 | 200 | -1.7 | +1.9 | +0.0 | +0.0 | -12.4 |
| pasadena | 36.8 | 41.7 | 0.42 | 450 | 45 | +5.3 | +3.6 | -0.1 | +0.0 | +31.8 |
| tempe | 37.7 | 41.5 | 1.03 | 758 | 65 | +1.8 | -0.7 | -0.0 | -5.6 | -36.2 |
| **mean** | 39.7 | 43.9 | 0.49 | 808 | 249 | +1.1 | +0.8 | -0.0 | -0.2 | -9.2 |

### Table 3. The three generators with the prior (0.8), with today's network kept, and all three options (siting 0.6 too; means over the 11 cities with frequent lines)

| Generator | Options | Length (km) | On frequent lines (km) | New (km) | On frequent lines (% of length) | Residents near a stop (%) | Center-to-center time (min) | Centers joined (%) |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| Four-step | off | 66.5 | 23.1 | 43.4 | 36.1 | 63.4 | 22.5 | 100.0 |
| Four-step | prior 0.8 | 66.0 | 27.8 | 38.2 | 44.6 | 64.7 | 20.4 | 100.0 |
| Four-step | keep | 108.7 | 65.2 | 43.5 | 60.5 | 69.9 | 21.3 | 97.0 |
| Four-step | all three | 102.1 | 64.2 | 37.9 | 63.6 | 69.4 | 19.0 | 98.5 |
| Slime mold | off | 25.3 | 11.6 | 13.7 | 47.5 | 42.4 | 18.1 | 100.0 |
| Slime mold | prior 0.8 | 25.1 | 15.5 | 9.6 | 63.5 | 41.4 | 18.2 | 100.0 |
| Slime mold | keep | 76.7 | 62.9 | 13.8 | 80.1 | 56.2 | 17.8 | 100.0 |
| Slime mold | all three | 70.4 | 62.3 | 8.2 | 86.3 | 54.4 | 17.5 | 98.5 |
| Optimal transport | off | 24.8 | 11.2 | 13.6 | 44.4 | 42.0 | 21.5 | 100.0 |
| Optimal transport | prior 0.8 | 22.8 | 14.0 | 8.8 | 61.7 | 39.3 | 21.0 | 100.0 |
| Optimal transport | keep | 77.1 | 63.3 | 13.8 | 79.6 | 56.4 | 20.8 | 97.0 |
| Optimal transport | all three | 71.9 | 62.3 | 9.6 | 84.3 | 54.6 | 19.2 | 98.5 |

Today's frequent lines inside the routing band average 60.5 km per city.

### Table 4. Optimal transport, per city: length, share on frequent lines, and today's frequent lines

| City | Frequent lines (km) | Off: length (km) | on frequent (%) | Prior: length (km) | on frequent (%) | Keep: length (km) | on frequent (%) | Keep: new (km) | Off: near a stop (%) | Keep: near a stop (%) |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| ann-arbor | 49.1 | 32.7 | 58.3 | 25.5 | 71.2 | 66.6 | 79.4 | 13.7 | 48.4 | 58.6 |
| berkeley | 55.6 | 22.5 | 74.0 | 18.3 | 85.9 | 64.7 | 91.0 | 5.9 | 62.1 | 78.6 |
| boulder | 39.0 | 32.0 | 37.1 | 29.4 | 53.3 | 61.6 | 67.0 | 20.3 | 42.9 | 58.9 |
| cambridge | 62.6 | 17.1 | 41.5 | 19.2 | 70.3 | 74.1 | 86.3 | 10.2 | 57.8 | 74.5 |
| chapel-hill | 44.5 | 22.0 | 52.7 | 18.7 | 65.2 | 55.6 | 81.2 | 10.5 | 44.4 | 54.2 |
| eugene | 25.9 | 28.4 | 25.5 | 24.8 | 27.0 | 50.9 | 58.4 | 21.2 | 30.1 | 34.4 |
| fort-collins | 34.3 | 18.9 | 4.7 | 20.1 | 18.5 | 53.2 | 65.9 | 18.1 | 24.8 | 32.5 |
| madison | 152.8 | 32.7 | 61.7 | 33.5 | 79.6 | 166.4 | 92.3 | 12.9 | 36.9 | 61.4 |
| new-haven | 44.4 | 20.4 | 51.1 | 18.5 | 74.5 | 58.6 | 82.3 | 10.4 | 51.7 | 63.3 |
| pasadena | 63.1 | 15.9 | 44.7 | 17.4 | 75.9 | 78.1 | 88.6 | 8.9 | 34.6 | 50.3 |
| tempe | 94.4 | 30.3 | 37.5 | 25.4 | 56.7 | 117.9 | 83.6 | 19.4 | 28.0 | 53.5 |

### Table 5. Strength sweeps (means over the 11 cities; siting with centers sited by terrain, optimal-transport network; the prior in the default)

| Setting | Near frequent (%) | Centers moved (km) | Center walk to frequent stop (m) | Walk to centers (%) | Green within walk (%) | Hazard exposure (residents) | Line length (km) | On frequent lines (%) |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| siting 0 | 36.0 | 0.00 | 1257 | 13.5 | 77.8 | 25124 | 19.8 | 30.3 |
| siting 0.25 | 44.6 | 2.92 | 125 | 15.8 | 77.9 | 25055 | 22.0 | 58.2 |
| siting 0.5 | 44.4 | 2.95 | 132 | 16.0 | 78.0 | 25056 | 22.6 | 58.9 |
| siting 0.75 | 44.4 | 2.98 | 84 | 15.9 | 77.7 | 25055 | 21.8 | 61.9 |
| siting 1 | 44.4 | 2.95 | 58 | 15.9 | 77.7 | 25047 | 21.5 | 62.7 |
| prior 0 | 39.8 | 0.00 | 721 | 18.9 | 77.9 | 25173 | 24.8 | 44.4 |
| prior 0.25 | 39.8 | 0.00 | 721 | 18.9 | 77.9 | 25173 | 23.1 | 54.0 |
| prior 0.5 | 39.8 | 0.00 | 721 | 18.9 | 77.9 | 25173 | 23.5 | 59.3 |
| prior 0.75 | 39.8 | 0.00 | 721 | 18.9 | 77.9 | 25173 | 22.8 | 61.6 |
| prior 1 | 39.8 | 0.00 | 721 | 18.9 | 77.9 | 25173 | 23.3 | 62.8 |

### Table 6. All three together, centers sited by terrain (siting 0.6, prior 0.8, keep), optimal transport, against none

| City | Near frequent, none (%) | all (%) | Centers moved (km) | Walk to centers, none (%) | all (%) | Green within walk, none (%) | all (%) | Hazard (%) | Length, none (km) | all (km) | New (km) | On frequent lines (%) |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| ann-arbor | 37.1 | 43.0 | 2.19 | 12.7 | 18.9 | 90.7 | 86.7 | +0.4 | 16.4 | 55.9 | 3.0 | 94.6 |
| berkeley | 68.3 | 75.1 | 0.78 | 20.3 | 21.6 | 62.1 | 66.6 | +0.0 | 16.5 | 59.8 | 2.1 | 96.4 |
| boulder | 32.9 | 42.0 | 1.45 | 14.7 | 18.2 | 82.0 | 83.5 | +0.0 | 17.9 | 40.9 | 0.6 | 98.4 |
| cambridge | 46.2 | 57.7 | 0.85 | 26.5 | 25.1 | 92.0 | 92.7 | -2.2 | 17.7 | 66.6 | 2.7 | 95.9 |
| chapel-hill | 34.5 | 40.6 | 0.35 | 18.6 | 17.9 | 78.9 | 76.5 | -4.1 | 27.4 | 51.7 | 5.9 | 88.6 |
| eugene | 9.9 | 22.8 | 0.75 | 9.6 | 13.8 | 83.2 | 80.9 | -0.5 | 19.4 | 33.3 | 5.7 | 82.8 |
| fort-collins | 12.3 | 22.4 | 8.58 | 2.4 | 11.1 | 76.9 | 77.7 | +0.1 | 24.0 | 41.6 | 7.7 | 81.4 |
| madison | 37.8 | 46.8 | 5.78 | 4.0 | 12.9 | 89.6 | 93.6 | +0.0 | 33.4 | 156.8 | 3.9 | 97.5 |
| new-haven | 48.4 | 52.1 | 0.78 | 21.9 | 17.3 | 88.3 | 85.6 | -0.1 | 13.2 | 52.9 | 4.3 | 91.9 |
| pasadena | 31.3 | 41.6 | 1.57 | 14.7 | 12.1 | 45.0 | 44.4 | -0.1 | 17.2 | 72.6 | 3.5 | 95.2 |
| tempe | 37.7 | 43.5 | 9.58 | 3.3 | 7.1 | 67.2 | 68.5 | +0.3 | 15.0 | 98.8 | 3.0 | 96.9 |


## Findings

**1. Siting works where it can move centers, and barely where it cannot.**

- On the default (activity clusters) siting reorders the 12 centers among the clusters the data already holds, so only the
  tiers change (16% of centers re-tiered on average, none moved). "Near frequent" rises from 39.8% to 41.3% (+1.5 points), the
  share of new homes near frequent transit from 62.8% to 70.0%. In Chapel Hill and New Haven nothing changes at all.
- With terrain or blend siting the term moves centers to the lines: 3.0 km on average (0.5 km for blend, which already weights
  activity) and the mean walk from a center to a frequent stop falls from 1,257 m to 97 m (terrain). "Near frequent" rises
  from 36.0% to 44.3% (+8.3 points, terrain) and 39.7% to 43.9% (+4.2, blend). This is the circular part.
- The effect saturates early: at a weight of 0.25 centers already sit within 125 m of a stop on average; 0.5 to 1 adds little
  (Table 5). The terrain score is flat over wide areas, so a small push decides the choice.

**2. What got worse is small and mixed.** Across the eleven cities (terrain siting, optimal transport):

- *Walk to centers* rises by 2.5 points on average (centers on frequent lines sit in the denser parts of the city), but it falls in
  four cities (New Haven -4.6 points, Pasadena -2.6, Cambridge -1.4, Chapel Hill -0.7).
- *Green within a walk* is unchanged on average (+0.1 points) with a range from -4.0 (Ann Arbor) to +4.4 (Berkeley);
  green per resident moves by less than 0.5%.
- *Hazard exposure* is -0.6% on average, from -4.1% to +0.4%: siting near transit neither seeks out nor avoids hazard land.
- *Line length* changes by +17% on average but from -32% to +59%: the network is regenerated on different centers, so this is the
  generators' sensitivity to where the centers are, not a cost of siting. Nothing in the results says the term makes the plan
  worse; only that the centers are placed for a reason other than the terrain score alone.
- Center-to-center travel time and residents near a planned stop move with the network (Table 3), not with the siting.

**3. The prior shifts the network toward today's lines, and costs it some coverage.**

- Optimal transport puts 61.7% of its length on today's frequent lines with a prior of 0.8, against 44.4% without (four-step
  36.1% to 44.6%, slime mold 47.5% to 63.5%). The new length falls from 13.6 to 8.8 km (OT), 43.4 to 38.2 km (four-step), 13.7 to
  9.6 km (slime). Total length is flat or a little shorter (OT 24.8 to 22.8 km).
- Residents near a planned stop fall by 2.7 points (OT 42.0% to 39.3%) and 1.0 (slime), and rise 1.3 for the four-step model:
  a network drawn to where service already runs serves the same people twice. Center-to-center time is about the same.
- Strength matters little above 0.5: the share on frequent lines goes 54% (0.25), 59% (0.5), 62% (0.75), 63% (1).

**4. Keeping the network is the clearest option.**

- Today's lines are 60 km per city (26 to 153 km). Keeping them puts 79.6% of the optimal-transport network on them (the rest is
  the generated length that does not follow a line) and **adds no new construction**: the new length stays 13.8 km (13.6
  without). Total length rises from 24.8 to 77.1 km because it now includes today's service. Residents near a stop rise from
  42.0% to 56.4%. The three generators behave alike.
- **That 14-point rise is circular too.** Without *keep* the measure counts only the stops of the generated network; with it, the
  stops of today's lines count as planned stops as well. Nobody gains service they lack today. The rise says how much of today's
  frequent service the generated network alone leaves out, not that keeping it improves on today.
- The cost: in three cities a kept line that does not meet the generated network is an island, and one center's nearest line node
  is on it; the "centers joined" metric then reads 83% of pairs in Fort Collins (OT), New Haven (four-step) and Pasadena. The
  lines are real, the generated network just does not reach them. A designer would add a link; the model does not invent one.
- All three options together (siting 0.6, prior 0.8, keep; Table 3): 84.3% on frequent lines and 9.6 km of new length (OT), the most scaffolded network.

**5. All three together (terrain siting, Table 6)** raise "near frequent" from 36.0% to 44.3%, put 81% to 98% of the network on
today's lines and add 0.6 to 7.7 km of new line, with the hazard and green changes of finding 2.

**Cost in time.** The siting score is computed once per city and cached. The options add about 20 ms or less to a network build
(mean over the cities: OT 301 ms off and 295 ms with all three; four-step 70 and 91 ms; slime 31 and 47 ms).

## Limits

- The scaffold is today's service *as scheduled*: a frequent line is one whose midday headway is 20 minutes or better. It says
  nothing about ridership, reliability or what a frequent line is worth to the people near it.
- The options act only in sprawl repair. A clean slate and a grown city replace today's streets; to use today's lines as a scaffold
  there would mean keeping those streets, which is a different plan.
- The default siting draws from the OSM activity clusters, so the term reorders what the data holds; a city with fewer eligible
  clusters than centers (Chapel Hill, New Haven here) shows no change.
- "On frequent lines" is a distance test (60 m) against the line shapes, not a test of the same street; parallel streets within
  60 m count. The generators' lengths are the model's, not service plans.
- The results are for the app's default settings; other settings (transit emphasis, the number of centers) were not swept.
- The slime mold's prior only changes the cost of streets already on its routes; it adds no attractors on the lines.

## Recommendation

**What was built.** Options 1 and 3 now have a control, as recommended: *Favor frequent transit* (Step 3, Advanced, 0 to 0.5) and *Keep today's
frequent network* (Step 4, from Intermediate, outside the Advanced Network panel). Both are hidden in a city with no frequent line. The
open point on islands is settled by saying so: the note under the switch gives any kept length that meets nothing else in the network
(`looseKm`: no part of it within 150 m of a generated line, or of a kept line that joins one). That is 0.7 to 5.4 km in Ann Arbor, Berkeley, Eugene, New Haven and Tempe, depending on the
generator. In Fort Collins and Pasadena the kept lines do come within a walk of the new ones, so the note says nothing, though "centers
joined" still reads 83% there: it counts a transfer only where two lines share a node. The prior still has no control. The rest of
this report describes the experiment as it was run, when siting could be set up to 1.

| Option | Recommendation | Why |
|---|---|---|
| **1. Siting** | **Expose at Advanced**, as a slider beside *Site centers by* (Step 3), with a note that it acts fully only for terrain and blend siting and that "near frequent transit" rises by construction. | It does what it says, moves centers 0.5 to 3 km, and no tested measure gets consistently worse. In the default mode its effect is +1.5 points, so it belongs with the siting choice rather than with the sliders a beginner meets. The slider saturates near 0.25, so a three-position choice (off, favor, strongly) would be honest; use the range 0 to 0.5 if it stays a slider. |
| **2. Prior** | **Keep as an experiment**; do not expose. | Raising the share on today's lines from 44% to 62% (OT) is real but costs coverage of residents by new stops (-2.7 points, OT) and adds little to what *keep* does. If anything is exposed, merge it with keep as one choice with three positions: *Design fresh*, *Favor today's lines*, *Keep today's lines*. |
| **3. Keep** | **Expose at Intermediate**, as a switch in the Network panel (*Keep today's frequent network*), shown only where the bundle has frequent lines. | It is the easiest to read: today's service stays, generated lines are added, and new construction is unchanged. Residents near a stop rise 14 points because today's stops are counted (finding 4), so the reason to expose it is realism and not that gain. Report new against reused length beside it (the model returns it). Open point: join an island of kept lines to the network, or say it is not joined. |

None of the three should enter the clustering overlay or the scenarios until a user study says what people expect "scaffold on
transit" to mean; the clustering slider already covers *where new homes go* (#163), and this adds *where the centers and the
lines go*.
