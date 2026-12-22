# Why modeled population differs from the 2020 Census (#157, step 1)

> **Superseded for the prebuilt cities (#175).** This report shows that no occupancy rule fits every city. The app no longer
> depends on one: `citymorph_pipeline.census` replaces the estimate with 2020 Census block counts, placed inside each block by
> residential floor area. All 12 cities now land within 2% of their Census count (New Haven 133,744 of 134,023; it was
> 52,950). What follows still describes the building estimate, which cities built in the browser use. The scripts here compare
> against the bundles' old `pop0`, so rerun them from commit `4bcc3b7`; the estimate is kept as `residents.fromBuildings` in each manifest.

Diagnosis only: no default, model code, pipeline behavior or bundle was changed. Every number below comes from
the scripts in this folder (`analyze.py` writes `results/<slug>.json` and `summary.csv`; `tables.py` writes
`results/tables.md`; `lib.py` holds the bundle and Census loaders).

## Summary

1. **The city mask is not the cause.** For all 12 cities the bundle's mask (`city` > 0.5, build.py:459) matches
   the 2020 TIGER place to within about 5% of area, and the modeled people outside the place are 0.1% to 2.9% of the
   Census count (largest: Madison, 7,861). Of Pasadena's 48,970 extra residents, 1,513 sit outside the place.
2. **Group quarters are counted, and are not why Chapel Hill and Tempe are high.** Dormitory-tagged buildings
   are modeled at 28 m2 per resident. In 7 of the 10 cities with building data the modeled dorm population is
   below the ACS group-quarters count (Chapel Hill 6,436 against 10,917; Tempe 4,665 against 10,473). Take dorms
   out and those two cities fall further behind the Census, not closer. The over-count is in ordinary housing.
3. **The cause is occupancy: floor area per household, driven by default building levels.** The bundle's ACS
   households inside each place match the place's ACS household count within 3.4% in all 12 cities, so the
   place geometry and the spreading are sound. Modeled residents per household are 2.8 to 3.6 in the four
   worst over-counted cities against 2.2 to 2.5 in the ACS. `building:levels` or `height` is present on only 1%
   to 7% of residential buildings in 9 of the 10 reproducible cities (26% in Cambridge), so floor area, and
   with it `pop0`, follows `DEFAULT_LEVELS` and the 1.5 fallback (build.py:41, 77), which are too tall for some cities and too short for others
   (Berkeley is short). No single constant fixes all cities.
4. **Step 3 is needed even after step 2.** Three plausible default changes cut the mean absolute error across the
   10 cities from 15.8% to 8.2% and bring Pasadena from +35% to -1%, but leave Berkeley at -29% and push Boulder
   to -14%. A symmetric threshold of 0.20 on `|censusShortfall|` is what remains.

Sources and limits: ACS 2019-2023 5-year tables (B01003, B25001, B25003, B25010, B25024-based counts via B25033,
B26001), the keyless table-based summary files; 2020 Census place boundaries (TIGER2020 PLACE). The ACS group
quarters count (B26001) is a proxy for the 2020 Census count; the keyless bulk 2020 files were not used.

## Method, in brief

- Bundles are read straight from `cells.bin` (`lib.load_bundle`, layout in `docs/architecture/data-bundle.md`).
- The place is rasterized with the pipeline's own `FineGrid` (10 m, aggregated to 100 m), so "inside the place"
  is a cell fraction, and the bundle's `city` field is the mask the pipeline wrote.
- **Building-level steps** reuse `build.classify_buildings` on the pipeline's cached OSM buildings and landuse
  (`osm_buildings.parquet`, `osm_landuse.parquet`). The cache is not in this worktree; it is the main checkout's
  `.cache/<slug>/` (set `CITYMORPH_OSM_CACHE`). The re-derived `pop0` matches the bundle exactly in every cell (max
  absolute error 0.000) for the 10 cities without Overture gap-fill, so the cache is the one the bundles were
  built from. **No Overpass queries were needed.** New Haven and Baton Rouge use Overture gap-fill, which is not
  replayed, so they get the cell-level steps only.
- Bundle ACS households are `acs_owner + acs_renter`, summed over cells weighted by their share inside the place.

## Per-city numbers

Model figures are the manifest's `baseline.population` (cells with `city` > 0.5). Households are ACS B25003 for the
place. "Household pop" is Census minus ACS group quarters.

| City | Census 2020 | Modeled | Model vs Census | Excess | Outside place (people) | Mask / place km2 | ACS GQ (share) | Modeled dorm | Modeled pop per household | Census household pop per household |
|---|---|---|---|---|---|---|---|---|---|---|
| Pasadena | 138,699 | 187,669 | +35% | 48,970 | 1,513 | 59.8 / 59.8 | 4,812 (3.5%) | 1,913 | 3.29 | 2.34 |
| Eugene | 176,654 | 226,888 | +28% | 50,234 | 4,451 | 117.2 / 114.6 | 7,702 (4.4%) | 7,825 | 2.97 | 2.22 |
| Tempe | 180,587 | 218,547 | +21% | 37,960 | 686 | 103.5 / 104.0 | 10,473 (5.8%) | 4,665 | 2.84 | 2.21 |
| Chapel Hill | 61,960 | 73,878 | +19% | 11,918 | 451 | 56.5 / 56.3 | 10,917 (17.6%) | 6,436 | 3.57 | 2.46 |
| Madison | 269,840 | 298,115 | +10% | 28,275 | 7,861 | 274.0 / 261.5 | 12,854 (4.8%) | 11,538 | 2.33 | 2.04 |
| Berkeley | 124,321 | 93,587 | -25% | -30,734 | 596 | 46.7 / 45.7 | 12,802 (10.3%) | 9,862 | 2.00 | 2.38 |
| New Haven | 134,023 | 56,172 | -58% | -77,851 | 151 | 49.4 / 52.1 | 8,241 (6.1%) | n/a | 1.05 | 2.35 |
| Baton Rouge | 227,470 | 238,154 | +5% | 10,684 | 993 | 229.1 / 229.3 | 12,489 (5.5%) | n/a | 2.72 | 2.45 |
| Ann Arbor | 123,851 | 132,479 | +7% | 8,628 | 876 | 75.0 / 75.3 | 12,022 (9.7%) | 13,901 | 2.65 | 2.24 |
| Boulder | 108,250 | 113,684 | +5% | 5,434 | 982 | 72.2 / 70.9 | 11,586 (10.7%) | 6,445 | 2.59 | 2.21 |
| Cambridge | 118,403 | 123,160 | +4% | 4,757 | 616 | 18.3 / 18.4 | 15,676 (13.2%) | 25,150 | 2.48 | 2.07 |
| Fort Collins | 169,810 | 169,695 | -0% | -115 | 699 | 147.0 / 151.4 | 8,695 (5.1%) | 2,432 | 2.45 | 2.28 |

Place areas are TIGER land plus water. The "outside place" column is cell-weighted `pop0` in mask cells, outside the
place share. `tables.md` has the exact-building version, which differs by under 3,000 people anywhere.

### Residents per residential floor area

Residential floor area is `floor_res` (footprint times levels, residential kind).

| City | Floor area per household (m2) | Modeled m2 per resident | Implied m2 per household resident (Census) |
|---|---|---|---|
| Pasadena | 251 | 76 | 107 |
| Eugene | 264 | 88 | 118 |
| Tempe | 245 | 86 | 111 |
| Chapel Hill | 273 | 76 | 110 |
| Madison | 183 | 78 | 91 |
| Berkeley | 164 | 82 | 69 |
| Ann Arbor | 192 | 72 | 85 |
| Boulder | 201 | 77 | 91 |
| Cambridge | 127 | 51 | 61 |
| Fort Collins | 235 | 95 | 100 |

In the over-counted cities the model puts 76 to 88 m2 of residential floor per resident where the Census implies
107 to 118. Either the floor area is too large for the households living there, or the rates (110 and 48) are too
dense; the data cannot separate the two because `floor_res` is the only floor measure. The next section splits the
gap by structure type.

### Structure type against the ACS (inside the place)

The model's two rates stand for structure type: "sparse" (110 m2 per resident, detached) and "dense" (48 m2, any
`ATTACHED` tag or 3+ levels). ACS B25033 gives population by units in structure: 1 unit (detached or attached) and
mobile homes against 2+ units.

| City | Model sparse | ACS 1-unit + mobile | Diff | Model dense | ACS 2+ units | Diff | Model dorm | ACS GQ | Diff |
|---|---|---|---|---|---|---|---|---|---|
| Pasadena | 87,009 | 76,629 | +10,380 | 98,689 | 55,021 | **+43,668** | 1,913 | 4,812 | -2,899 |
| Eugene | 150,130 | 117,284 | **+32,846** | 70,371 | 52,534 | +17,837 | 7,825 | 7,702 | +123 |
| Tempe | 137,092 | 101,325 | **+35,767** | 76,884 | 74,621 | +2,263 | 4,665 | 10,473 | -5,808 |
| Chapel Hill | 35,358 | 31,706 | +3,652 | 32,883 | 17,266 | **+15,617** | 6,436 | 10,917 | -4,481 |
| Madison | 147,942 | 144,450 | +3,492 | 132,843 | 118,264 | +14,579 | 11,538 | 12,854 | -1,316 |
| Berkeley | 54,434 | 57,645 | -3,211 | 29,365 | 49,776 | **-20,411** | 9,869 | 12,802 | -2,933 |
| Ann Arbor | 56,096 | 67,697 | -11,601 | 62,688 | 41,460 | +21,228 | 13,901 | 12,022 | +1,879 |
| Boulder | 56,209 | 55,573 | +636 | 51,318 | 39,115 | +12,203 | 6,445 | 11,586 | -5,141 |
| Cambridge | 14,238 | 21,340 | -7,102 | 83,890 | 80,778 | +3,112 | 25,150 | 15,676 | +9,474 |
| Fort Collins | 134,559 | 116,026 | +18,533 | 36,797 | 44,984 | -8,187 | 2,432 | 8,695 | -6,263 |

The table is approximate: attached single-unit homes (ACS "1 unit") are modeled dense, and untyped buildings land
in either class by their levels. It does show that the surplus sits in a different place in each city: multi-family
in Pasadena and Chapel Hill, detached or untyped homes in Eugene and Tempe, and a multi-family shortage in Berkeley.

### OSM tags in the over-counted cities

Share of modeled residents and median building footprint by tag (inside the mask; full tables, with the other
cities, in `results/tables.md`).

| City | house/detached | apartments | residential | untyped (`yes`) | dormitory |
|---|---|---|---|---|---|
| Pasadena | 40% (156 m2) | 38% (164 m2) | 15% (122 m2) | 6% (65 m2) | 1% |
| Eugene | 58% (203 m2) | 30% (334 m2) | 1% | 8% (140 m2) | 3% |
| Tempe | 4% | 31% (491 m2) | 3% | **60%** (260 m2) | 2% |
| Chapel Hill | 32% (200 m2) | 34% (537 m2) | 3% | 18% (141 m2) | 9% |
| Madison | 37% (171 m2) | 44% (375 m2) | 1% | 13% (115 m2) | 4% |
| Berkeley | 8% | 25% (287 m2) | 3% | **52%** (127 m2) | 11% |

## Causes by city

Confidence is about the cause named, not the size of the effect. "Sensitivity" figures are from `analyze.py`'s
`scenarios_place`, which re-runs the pipeline's own rules with one assumption changed; they show what an assumption
is worth, they are not fits.

| City | Likely cause | Evidence | Confidence |
|---|---|---|---|
| Pasadena (+35%) | Multi-family occupancy. `apartments` (default 3 levels) and `residential` (default 2 levels) are both at 48 m2 per resident and carry 53% of residents against ACS 2+ unit population of 55,021 (modeled dense: 98,689). | `residential` buildings have a median footprint of 122 m2 (house-sized), 4,180 of them, at 6.6 residents each. Treating `residential` as detached takes +35% to +24%; `apartments` at 2 levels, to +20%. Mask: 1,513 people (3% of the excess). Group quarters: dorms are 1,913 of 4,812. | Medium to high |
| Eugene (+28%) | Detached houses plus apartments over-sized by default levels. `house` (default 1.6 levels, 1% tagged) holds 131,485 residents, 3.0 per building (median footprint 203 m2, garages included), against ACS 1-unit population of 117,284. | `house` at 1.3 levels: +29% to +15%. `apartments` at 2 levels: +18%. Mask: 2.7k to 4.5k people (up to 2.5% of Census) from cells beyond the place (of 4,451, only 600 are in no 2020 place; the rest fall in Santa Clara and River Road, both CDPs, and other places). Dorms match GQ (7,825 against 7,702). | Medium |
| Tempe (+21%) | Untyped buildings at the default 1.5 levels. 32,702 `building=yes` homes carry 60% of residents at 4.0 per building (median footprint 260 m2, carports and garages included); sparse class +35,767 over the ACS. | Untyped default of 1.2 levels: +21% to +7%. Dorms (4,665) are below GQ (10,473): not a cause. Mask: 686. | Medium |
| Chapel Hill (+19%) | Multi-family student housing. 532 `apartments` average 48 residents (median footprint 537 m2, 2.9 levels) at 48 m2 per resident; dense class +15,617 over the ACS. Group quarters are 17.6% of the Census count, of which only 6,436 modeled as dorms; residents in other GQ buildings (fraternities, group homes) are modeled at household rates. | Non-dorm modeled residents 67,442 against household population 51,043 (+32%). `apartments` at 2 levels: +21% to +11%. Mask: 451. | Medium to low (student housing mix) |
| Madison (+10%) | Two parts: about 2 points from the mask (7,861 people in cells outside the 2020 place; 5,926 are in cells that no 2020 place covers), and about 8 points from the dense class (+14,579). | Mask area is 4.8% over the place (15.7 km2). The unplaced population is consistent with the Town of Madison, annexed in 2022 and so absent from the 2020 place (not verified here). Clipping to the place gives +8%. `apartments` at 2 levels: 0%. | Medium for the mask, medium to low for the rest |
| Berkeley (-25%) | Under-counted small multi-family homes: 52% of residents are untyped buildings (27,292, median footprint 127 m2) at the single-family rate and 1.5 levels; the dense class is 20,411 below the ACS 2+ unit population. | Untyped at 2.0 levels: -25% to -12%. Dorms 9,862 against GQ 12,802: close. Mask: 596. Floor area per household is 164 m2, low for a city with many detached homes. | Medium |

Cities within 10% (Ann Arbor, Boulder, Cambridge, Baton Rouge, Fort Collins) mostly carry the same biases with
smaller effect. Cambridge is only close because dormitories (25,150, against 15,676 GQ) offset a sparse
under-count of 7,102. New Haven and Baton Rouge are #69's problem (building coverage); New Haven's modeled
residents per household of 1.05 is not an occupancy issue and was not analyzed beyond the cell-level steps.

## Recommendation for step 2: pipeline fixes

Do not change the mask (build.py:148, 459). Madison (about 2 points of its +10%) is the only city where it matters.
The mask follows the current OSM boundary, which can postdate the 2020 Census; document that rather than clip it.

Do not add group quarters. `pop0` already counts `building=dormitory` at 28 m2 per resident and the over-counted
cities are over-counted in household housing. If group quarters are wanted, the right place is step 3's calibration
(Census count including GQ), not a pipeline add-on.

Occupancy, with exact locations in `pipeline/citymorph_pipeline/build.py` and effects from `scenarios_place`
(change in modeled total over the Census, in percentage points, for Pasadena / Eugene / Tempe / Chapel Hill / Madison / Berkeley):

| Change | Where | Effect |
|---|---|---|
| Drop `residential` from `ATTACHED` unless the building has 3+ levels | build.py:56 (used at :100) | -11 / 0 / -1 / -1 / 0 / -1 |
| `apartments` default 3.0 to 2.0 levels | build.py:41-44 (`DEFAULT_LEVELS`), and note that `levels >= 3` at :100 makes every 3-level default "dense" | -15 / -11 / -8 / -10 / -8 / -2 |
| `house` and `detached` default 1.6 to 1.3 levels | build.py:41-42 | -10 / -14 / -1 / -7 / -7 / -1 |
| Together (the three above) | | -36 / -25 / -10 / -17 / -16 / -4 (Pasadena -1%, Eugene +4%, Tempe +11%, Chapel Hill +4%, Madison -8%, Berkeley -29%) |

On the ten reproducible cities the combined change takes the mean absolute error from 15.8% to 8.2%. The risk:
Boulder falls to -14% and Ann Arbor to -7%, which were within 7% before. The three values are justified by the
sensitivity runs and by the tag evidence above (house-sized `residential` footprints, 1% to 7% levels tagging),
not by an independent measure of levels, and they are tested on the same cities they are tuned on. Before merging,
check them against the two Overture cities and one or two cities not in the set, and prefer a fix that is
derived from data over a global constant:

- The 1.5 fallback for untyped buildings (build.py:77, `_levels`) is the Tempe and Berkeley problem, and the two
  point in opposite directions (1.2 levels fixes Tempe, -14 points, but takes Berkeley to -32% and Fort Collins
  to -10%). Do not change it globally. Instead consider setting untyped levels or rate by footprint class (untyped
  buildings of 350 m2 or more already count as non-residential unless in `landuse=residential`, build.py:95-97),
  or taking the share of units in structure from the ACS block-group tables already in the pipeline (`acs.py`) to
  set `attached` per block group. That is a larger change and should be its own issue.
- Report `building:levels` coverage per city in the manifest; with 1% to 7% coverage the model's floor area is
  mostly assumed.
- Rebuilding needs the OSM cache and a data release (#21, `docs/architecture/releases.md`); the committed
  bundles cannot be fixed from the bundles alone, because `buildings.json` keeps only footprint, height and a
  residential flag, not the OSM tag.

## Recommendation for step 3: symmetric calibration threshold

Use **0.20** on `abs(censusShortfall)` (shortfall `1 - model/census`), opening calibrated on either side.

- As built, with 0.20: Pasadena (-0.353), Eugene (-0.284), Tempe (-0.210), Berkeley (+0.247) and New Haven
  (+0.581) open calibrated. Chapel Hill (-0.192) does not by the mask-based shortfall, though place-clipped it is
  -0.205; Madison (-0.105) does not. Baton Rouge (-0.047) does not.
- After the step 2 fixes, what is left is Berkeley (-0.29 in the combined scenario), New Haven, and noise of -14%
  to +11% elsewhere. 0.20 sits above that noise, so it would calibrate only the cities that are clearly wrong. 0.15
  would sit inside that residual (Boulder -0.14 and Tempe +0.11 in the combined scenario), and a symmetric 0.30
  would calibrate Pasadena (0.353) but leave Eugene (0.284), Tempe (0.210) and Chapel Hill uncalibrated at today's numbers.
- Before and after at 0.20: Pasadena, Eugene, Tempe and Berkeley newly open calibrated; New Haven already does (today's
  rule is `shortfall > 0.30`, where New Haven is +0.581). Their goldens change; the other seven's do not. After the
  step 2 fixes the set should be re-evaluated from the rebuilt bundles, where it is expected to shrink to Berkeley and
  New Haven.

Berkeley (+0.247) calibrates at 0.20 too: shortfalls and over-counts get the same treatment, which answers
issue item 4 without a separate threshold.

## What contradicts the issue

- **Pasadena's mask does not include Altadena or county islands.** Only 1.0 km2 of the 59.8 km2 mask is outside
  the place, holding 1,513 modeled people. Altadena is a separate TIGER place; the mask does not reach it.
- **Dorms are not missing.** The issue assumes UNC and ASU dorm populations might be uncounted; they are counted
  at 28 m2 per resident, and are below the ACS group-quarters count rather than above it.
- **"3.65 can't be real" is partly a benchmark problem.** Chapel Hill's Census population per household is 2.99
  (group quarters are 17.6% of the population), Berkeley's 2.66. The right comparison is household population per
  household (2.46 in Chapel Hill); the modeled 3.57 is still 45% high. Compare to the national 2.5 only after
  removing group quarters.
- **The ACS household check (#153) holds up.** Bundle households inside the place are within -3.4% to +0.3% of the
  place's ACS count in all 12 cities (Madison -3.4%, Chapel Hill -2.2%, Eugene -1.4%, the rest within 1%), so the
  per-household figures are a valid test of `pop0`.
- **Not every over-count shares a cause.** The issue frames mask, group quarters and occupancy as alternatives; the
  evidence is occupancy in every case, and in a different structure class each time.

## What could not be determined

- **2020 group quarters.** Only the ACS 2019-2023 count (B26001) was used; the 2020 DHC counts are not in a keyless
  bulk file I could find. Differences are small relative to the effects above except possibly Chapel Hill.
- **The truth for levels and `residential`.** Whether `building=residential` in Pasadena is mostly houses, and
  what the real average levels are, would need a ground-truth sample (the county assessor, or a manual check); I
  inferred it from footprint size and ACS totals.
- **Why Madison and Eugene have mask area outside the place.** The Town of Madison reading is an inference from the
  population being in no 2020 place; I did not check OSM or the annexation date.
- **New Haven and Baton Rouge at building level.** Overture gap-fill is not replayed here.
- **Structure-class mapping.** B25033's "1 unit" merges detached and attached; the sparse/dense split above is
  approximate, so the per-class differences are indicative to a few thousand people.

---

# Do the #157 defaults generalize? (#167)

This part was added after #157 shipped. The hold-out list below was written and committed before any of the new
cities was built, so the choice cannot have been steered by their results.

## Hold-out set, chosen before building

Two held-out cities already existed from the #157 work: Durham, NC and Evanston, IL (cached, not bundled). Eight more
were chosen for form, none of them among the 12 tuning cities. The reasons are about the built form, not about what
the model might do with them. Every city on the list is reported in the results, including any that fail to build or
fit badly.

| # | City | Why it is on the list |
|---|---|---|
| 1 | Plano, Texas | Sun Belt master-planned suburb: wide lots, single-family tracts, big-box strip retail, few levels tags |
| 2 | Oak Park, Illinois | Older streetcar suburb on the Chicago border: Victorian houses with courtyard apartment buildings, a close cousin of Evanston |
| 3 | Somerville, Massachusetts | Dense streetcar suburb of triple-deckers (small multi-family on house-sized lots), the case the model should handle worst |
| 4 | Bloomington, Indiana | Small college town: a large university, dormitories and a student rental stock |
| 5 | Des Moines, Iowa | Mid-size Midwestern city with a grid of older single-family homes and a downtown |
| 6 | Dayton, Ohio | Shrinking Rust Belt city: high vacancy, so occupied housing falls short of the building stock |
| 7 | Chattanooga, Tennessee | Hilly Southeastern mid-size city of mixed low-density form |
| 8 | Providence, Rhode Island | Dense Northeastern city of brick triple-deckers, apartments and a university |

Durham and Evanston make ten held-out cities. The 12 bundled cities are the tuning set.

Rules fixed in advance: the Census count comes from the downloaded 2020 PL 94-171 file (`analysis/population/census.py`),
not from memory; cities are built with the pipeline's own `build` into a scratch folder; margins are 1,500 m on each
side unless the extent needs more; and a city that cannot be built is reported as such.

## Summary

1. **Evanston is a building-coverage gap in OSM, not a bug in the mask or the data handling.** Inside the Census
   place OSM holds 6,062 of the 17,522 residential buildings that exist once Overture footprints are added (35%).
   Adding them where OSM has none (the pipeline's existing `--fill-buildings overture`) takes the place from 6,821 to
   18,461 buildings and moves the modeled
   population from 34,325 to 61,609 (-56% to -21%), which is **62% of the 43,785-person gap**. The mask
   explains 2.7% (it is smaller than the place by 0.35 km2), the Chicago border 0.3%, group quarters 1.5% (the model
   has 6,540 dormitory residents against 7,204 in the ACS), and default levels at most 16% (the pre-#157 defaults).
   What is left after the fill is multi-family occupancy. No pipeline change was made. Des Moines (OSM holds 11% of
   its residential buildings, -74% to -22% with the fill) and Chattanooga (73%, -18% to +4%) have the same
   problem. Evanston is not a bundled city, so no bundle would change.
2. **Ten held-out cities, 22 with the tuning set.** Counts come from the 2020 PL 94-171 files (all 12 preset counts match;
   Durham 283,506 and Evanston 78,110 are confirmed). The #157 defaults under-count the held-out cities on average:
   mean signed error -27% as the pipeline builds them, -15% with the Overture fill; mean absolute error 34.5% and
   23.7%. Six of the ten would open calibrated at the 20% threshold.
3. **Keep the #157 defaults.** No alternative I fit beats them on leave-one-city-out error: the paired intervals of
   every fitted option include zero, and the per-region constants are worse. Reverting to the old defaults is also
   not distinguishable on the hold-out set as built (mean absolute error 34.5% for both), and is worse by 5.5
   points [-0.1, +11.3] on all 22 cities once coverage gaps are filled. With 22 cities and one very
   skewed error distribution (see the tables), the data cannot rank the defaults more finely than that.
4. **The errors that matter are not the default levels.** After the fill, the worst cities are small multi-family
   housing with no type or level tags (Providence -56%, Somerville -35%, New Haven -60%), a shrinking city
   (Dayton -23%), and detached-plus-apartment over-counts (Plano +29%). Those cannot be fixed by one constant, and
   a fitted constant moves them by less than the city-to-city spread.
5. **The right-sizing growth threshold is a fragile test, and the "No one has to move." note is misleading
   there, but the rule is not buggy.** Details below.

## Task 1: Why Evanston is so low

Modeled population is `pop0` inside the bundle mask (the app's "today's population"). Census 78,110 (PL 94-171,
`census.py`; ACS 2019-2023 places it at 76,552). #157 gave 34,325 (-56.1%); the old defaults 41,136 (-47.3%), the
numbers in the issue. Every figure below is from `evanston.py` (`results/evanston_causes.json`), which replays the
pipeline's own `classify_buildings` on the cached OSM buildings (exact to 0.000 residents per cell) and, for the fill,
on the footprints `overture.fill_buildings` would add.

| Candidate cause | Test | Result | Share of the 43,785 gap |
|---|---|---|---|
| City mask against the Census place | Mask 20.12 km2 against TIGER place 20.19 km2 (land 20.15, water 0.06); overlap 19.84 km2. Residents of the place by building, against residents of the mask | Place-clipped total 35,491 against mask 34,325 | **+1,165 (2.7%)**: the mask is a little smaller and leaves out border cells that hold 1,277 modeled residents |
| Chicago (and Skokie) border | Residents in mask cells that lie outside the place | 111 residents in 0.28 km2 | **0.3%**. The OSM boundary and the 2020 place agree to one row of cells |
| OSM building coverage | Same pipeline with Overture footprints added where OSM has none (Overture holds 57,494 footprints in the extent: 25,696 from OSM, 31,798 from Microsoft ML Buildings) | Buildings in the place 6,821 -> 18,461; footprint area 2.26 -> 3.76 km2 (11% -> 19% of the land); residential buildings per ACS housing unit 0.18 -> 0.52; modeled **34,325 -> 61,609** | **+27,283 (62%)** |
| Levels tags and default levels | Share of residential buildings with `building:levels` or `height`: 2.5% (18.8% of all OSM buildings in the extent). Re-run with other defaults | Old defaults 41,136 (+6,810); untyped at 2.0 levels +2,584; houses 1.6 and apartments 3.0 +4,530. With the fill and the old defaults: 68,419 (-12.4%) | **up to 16%** (old defaults); the #157 defaults take about 6,800 away |
| Group quarters (Northwestern) | Modeled `dormitory` residents (55 buildings, 28 m2 each) against ACS group quarters (B26001) | 6,540 against 7,204 (margin of error 168) | **1.5%** at most. Not a cause |

What is left after the fill and the old defaults is 9,691 people (-12%). With the #157 defaults and the fill it is
16,501 (-21%), and it sits in one place: the modeled dense class (attached, 3+ levels) holds 20,456 residents
against 36,012 in the ACS for structures of 2+ units (-15,556), while the sparse class is +2,426 over the ACS
1-unit count and dormitories match. Only 2.5% of Evanston's residential buildings carry a levels tag, so its
apartment buildings take the 2-level default.

**Verdict.** Not a bug. The mask and the Chicago border are fine. The undercount is the OSM gap, which the pipeline
already knows how to fill; Evanston was built without `--fill-buildings overture`. A rebuild with the fill would
put it at -21% (still beyond the 20% calibration threshold, so `calibrateByDefault` would be true). Because no
pipeline code changed, **no bundled city would change**. If the fill were made the default for every city, the
bundled 12 would move by +0.0% to +4.3% (Madison +4.3%, Tempe +3.6%, Boulder +3.0%, Pasadena +2.4%, Fort Collins
+2.0%; New Haven and Baton Rouge are already built with it).

## Task 2: Ten held-out cities

Each was built with the pipeline's `build` (`build_holdout.py`), margins 1,500 m on each side, into
a scratch folder (`CITYMORPH_BUNDLES`; the bundles are not committed). All eight new cities built. The FEMA flood
service (`hazards.fema.gov`) was unreachable from this sandbox (connection reset), so their flood layers are empty
and the terrain estimate covers them; flood plays no part in `pop0`. The replay in `occ.py` matches the bundle's
`pop0` to the person for all 22 cities (the 12 bundled ones included, with the Overture fill replayed for New Haven
and Baton Rouge). Durham and Evanston were rebuilt from the shared cache and give the numbers in the issue.

Errors are model over Census minus one, with the Census count from the PL file. "OSM share" is OSM's share of the
residential buildings found once Overture footprints are added (New Haven and Baton Rouge are already built with the
fill, so theirs shows 100%).

| City | Set | Census 2020 | Pre-#157 | Error | #157 | Error | #157 + Overture fill | Error | Residential buildings with a levels tag | OSM share of residential buildings |
|---|---|---|---|---|---|---|---|---|---|---|
| Boulder | tuning | 108,250 | 113,684 | +5% | 92,818 | -14% | 95,567 | -12% | 2% | 84% |
| Ann Arbor | tuning | 123,851 | 132,479 | +7% | 115,482 | -7% | 116,434 | -6% | 7% | 97% |
| Cambridge | tuning | 118,403 | 123,160 | +4% | 116,559 | -2% | 116,955 | -1% | 26% | 94% |
| Berkeley | tuning | 124,321 | 93,587 | -25% | 88,405 | -29% | 88,677 | -29% | 3% | 99% |
| Madison | tuning | 269,840 | 298,115 | +10% | 253,592 | -6% | 264,522 | -2% | 4% | 92% |
| Chapel Hill | tuning | 61,960 | 73,878 | +19% | 63,523 | +3% | 64,318 | +4% | 7% | 96% |
| Pasadena | tuning | 138,699 | 187,669 | +35% | 137,569 | -1% | 140,903 | +2% | 2% | 92% |
| Fort Collins | tuning | 169,810 | 169,695 | -0% | 158,531 | -7% | 161,763 | -5% | 4% | 94% |
| Tempe | tuning | 180,587 | 218,547 | +21% | 199,255 | +10% | 206,527 | +14% | 1% | 91% |
| Eugene | tuning | 176,654 | 226,888 | +28% | 182,573 | +3% | 183,208 | +4% | 1% | 98% |
| New Haven | tuning | 134,023 | 56,172 | -58% | 52,950 | -60% | 52,950 | -60% | 2% | 100% |
| Baton Rouge | tuning | 227,470 | 238,154 | +5% | 233,677 | +3% | 233,677 | +3% | 66% | 100% |
| Durham | holdout | 283,506 | 257,495 | -9% | 231,913 | -18% | 235,978 | -17% | 1% | 98% |
| Evanston | holdout | 78,110 | 41,136 | -47% | 34,325 | -56% | 61,609 | -21% | 2% | 35% |
| Oak Park | holdout | 54,583 | 57,926 | +6% | 43,838 | -20% | 44,885 | -18% | 3% | 97% |
| Somerville | holdout | 81,045 | 56,595 | -30% | 52,384 | -35% | 52,569 | -35% | 9% | 98% |
| Bloomington | holdout | 79,168 | 109,575 | +38% | 88,251 | +11% | 88,601 | +12% | 3% | 98% |
| Des Moines | holdout | 214,133 | 62,312 | -71% | 55,608 | -74% | 168,078 | -22% | 30% | 11% |
| Dayton | holdout | 137,644 | 107,878 | -22% | 99,583 | -28% | 105,307 | -23% | 0% | 89% |
| Chattanooga | holdout | 181,099 | 169,046 | -7% | 148,465 | -18% | 187,804 | +4% | 4% | 73% |
| Providence | holdout | 190,934 | 86,428 | -55% | 82,863 | -57% | 83,434 | -56% | 0% | 99% |
| Plano | holdout | 285,494 | 456,584 | +60% | 366,051 | +28% | 368,853 | +29% | 0% | 97% |

Why each held-out city misses (`results/tables_holdout.md` has the full tables):

| City | #157 error | Main cause | Evidence |
|---|---|---|---|
| Durham | -18% | Occupancy of untyped and multi-family housing | 60% of residents are in untyped buildings at 1.5 levels. Modeled 1.87 residents per household against 2.21. Untyped at 2.0 levels gives -1%. The dense class is 30,805 under the ACS 2+ unit count. OSM coverage is 98% |
| Evanston | -56% | OSM coverage (see Task 1) | OSM share 35% |
| Oak Park | -20% | Courtyard apartments at 2 levels | Dense class 8,237 under the ACS. The old defaults (3.0 levels) give +6% |
| Somerville | -35% | Small multi-family on house-sized lots (triple-deckers) | 1.48 modeled residents per household against 2.21. Dense class 28,298 under the ACS. Neither default set reaches it (old: -30%) |
| Bloomington | +11% | Student apartments counted at the dense rate | Dense class 14,902 over the ACS; dorms 10,401 against 13,983 in group quarters, so the excess is in ordinary apartments |
| Des Moines | -74% | OSM coverage | OSM share 11%; sparse class 17,377 against 162,022 in the ACS. With the fill -22% |
| Dayton | -28% | Vacancy, and group quarters with no dorm tags | ACS vacancy 16.8%, the highest of the set. No `dormitory` buildings, against 12,807 in group quarters. Dense class 14,877 under the ACS |
| Chattanooga | -18% | OSM coverage (73%) | With the fill +4%. 11,671 modeled residents are in mask cells outside the 2020 place (6.4% of the Census count) |
| Providence | -57% | Small multi-family with no tags | 39,081 untyped buildings hold 70% of residents; dense class 13,206 against 114,052 in the ACS. Coverage is fine (99%) |
| Plano | +28% | Over-count of the other sign | Sparse +45,657 and dense +34,210 over the ACS; 3.32 modeled residents per household against 2.57. Large detached footprints and big apartment complexes |

## Task 3: Which defaults?

Options, all giving modeled residents in the city mask from the same closed-form model (`occ.py`):

- **Pre-#157**: house/detached 1.6 levels, apartments 3.0, `residential` always attached.
- **#157**: 1.3, 2.0, `residential` attached at 3+ levels.
- **#157 x one fitted constant**; **fitted levels** (house/detached, apartments and untyped/other; or those plus
  `residential`); **fitted m2 per resident** (detached, attached); **one constant per Census region** (4 regions).
  Each fitted option minimizes mean absolute percentage error with a fixed-seed differential evolution.

Each fitted option is scored three ways. *In-sample* (fit on all 22) is shown for reference only. *Leave one city out*
fits on the other 21 and predicts the one. *Fit on the 12, predict the 10* is the honest test of what #157 did. The
tuning set is the same 12 cities #157 was tuned on, so the #157 numbers there are in-sample by construction. Each
cell below is the mean absolute percentage error with a 95% bootstrap interval over cities, then the mean signed
error and the worst city. The Overture fill is a data change, not an occupancy one: it is run as a second building
set because it removes a different error (missing buildings) from the one the defaults control.

**Buildings as the pipeline builds each city**

| Option | Tuning 12 (leave one out) | Hold-out 10 (fit on the 12) | All 22 (leave one out) | All 22 (in-sample, not a test) |
|---|---|---|---|---|
| Pre-#157 defaults | 18.2% [10.0%, 28.2%]; +4%; New Haven -58% | 34.5% [20.3%, 48.3%]; -14%; Des Moines -71% | 25.6% [17.1%, 34.8%]; -4%; Des Moines -71% | (no fit) |
| #157 defaults | 12.0% [4.6%, 22.3%]; -9%; New Haven -60% | 34.5% [22.9%, 47.4%]; -27%; Des Moines -74% | 22.3% [14.0%, 31.6%]; -17%; Des Moines -74% | (no fit) |
| #157 x one fitted constant | 12.8% [5.7%, 22.3%]; -3%; New Haven -58% | 34.1% [23.1%, 46.7%]; -25%; Des Moines -74% | 22.0% [14.6%, 30.6%]; -11%; Des Moines -72% | 21.7% [13.8%, 30.5%]; -12%; Des Moines -72% |
| Fitted levels (house, apartments, other) | 17.6% [9.7%, 27.0%]; -1%; New Haven -50% | 32.1% [20.5%, 45.5%]; -24%; Des Moines -74% | 22.0% [14.5%, 30.3%]; -8%; Des Moines -74% | 18.8% [11.0%, 27.6%]; -7%; Des Moines -74% |
| Fitted levels, with `residential` | 16.4% [8.9%, 25.5%]; -1%; New Haven -50% | 31.2% [19.1%, 45.0%]; -24%; Des Moines -74% | 21.5% [13.5%, 29.9%]; -8%; Des Moines -75% | 18.5% [10.7%, 27.2%]; -9%; Des Moines -74% |
| Fitted m2 per resident (detached, attached) | 13.6% [6.7%, 23.4%]; -2%; New Haven -58% | 34.4% [22.9%, 47.2%]; -26%; Des Moines -74% | 22.5% [14.8%, 31.5%]; -11%; Des Moines -73% | 21.6% [13.7%, 30.8%]; -12%; Des Moines -73% |
| #157 x one constant per Census region | 23.5% [9.6%, 44.3%]; +9%; Cambridge +127% | 33.7% [23.0%, 45.6%]; -25%; Des Moines -72% | 28.0% [18.1%, 40.3%]; -4%; Cambridge +127% | 19.7% [11.8%, 28.4%]; -9%; Des Moines -72% |

Cities more than 20% off (they would open calibrated):

| Option | Tuning 12 | Hold-out 10 (fit on the 12) | All 22 (leave one out) |
|---|---|---|---|
| Pre-#157 defaults | 5 of 12 | 7 of 10 | 12 of 22 |
| #157 defaults | 2 of 12 | 6 of 10 | 8 of 22 |
| #157 x one fitted constant | 2 of 12 | 6 of 10 | 8 of 22 |
| Fitted levels (house, apartments, other) | 3 of 12 | 6 of 10 | 9 of 22 |
| Fitted levels, with `residential` | 3 of 12 | 6 of 10 | 8 of 22 |
| Fitted m2 per resident (detached, attached) | 2 of 12 | 6 of 10 | 8 of 22 |
| #157 x one constant per Census region | 3 of 12 | 8 of 10 | 12 of 22 |

Change in MAPE against the #157 defaults, all 22 cities, leave one out (negative: better):

| Option | MAPE minus #157's | 95% interval (paired, over cities) |
|---|---|---|
| Pre-#157 defaults | +3.3 points | [-2.3, +9.6] |
| #157 x one fitted constant | -0.2 points | [-2.4, +2.2] |
| Fitted levels (house, apartments, other) | -0.3 points | [-5.4, +5.6] |
| Fitted levels, with `residential` | -0.8 points | [-5.8, +4.6] |
| Fitted m2 per resident (detached, attached) | +0.3 points | [-2.0, +2.8] |
| #157 x one constant per Census region | +5.7 points | [-3.3, +19.6] |

Without New Haven (untagged building heights, #69), all 21 cities, leave one out:

| Option | MAPE [95%] | Mean signed | Worst | Over 20% |
|---|---|---|---|---|
| Pre-#157 defaults | 24.0% [16.1%, 33.1%] | -1% | Des Moines -71% | 11 of 21 |
| #157 defaults | 20.4% [12.3%, 29.5%] | -15% | Des Moines -74% | 7 of 21 |
| #157 x one fitted constant | 20.3% [12.9%, 28.7%] | -9% | Des Moines -72% | 7 of 21 |
| Fitted levels (house, apartments, other) | 20.6% [13.1%, 29.4%] | -6% | Des Moines -74% | 8 of 21 |
| Fitted levels, with `residential` | 20.1% [12.4%, 29.0%] | -6% | Des Moines -75% | 7 of 21 |
| Fitted m2 per resident (detached, attached) | 20.9% [13.5%, 29.8%] | -9% | Des Moines -73% | 7 of 21 |
| #157 x one constant per Census region | 27.4% [17.1%, 40.6%] | -3% | Cambridge +127% | 11 of 21 |

**With Overture footprints added where OSM has none, in every city**

| Option | Tuning 12 (leave one out) | Hold-out 10 (fit on the 12) | All 22 (leave one out) | All 22 (in-sample, not a test) |
|---|---|---|---|---|
| Pre-#157 defaults | 19.6% [11.2%, 29.3%]; +6%; New Haven -58% | 26.3% [15.6%, 37.9%]; -2%; Plano +61% | 22.7% [15.7%, 30.1%]; +2%; Plano +61% | (no fit) |
| #157 defaults | 11.7% [4.0%, 22.6%]; -7%; New Haven -60% | 23.7% [15.9%, 32.7%]; -15%; Providence -56% | 17.2% [11.0%, 24.6%]; -11%; New Haven -60% | (no fit) |
| #157 x one fitted constant | 12.1% [4.6%, 22.6%]; -6%; New Haven -60% | 23.5% [16.0%, 32.0%]; -14%; Providence -56% | 17.4% [11.2%, 24.6%]; -9%; New Haven -60% | 17.0% [10.8%, 24.4%]; -9%; New Haven -60% |
| Fitted levels (house, apartments, other) | 17.5% [10.2%, 25.9%]; -3%; New Haven -51% | 22.0% [15.0%, 30.9%]; -14%; Providence -54% | 18.8% [13.7%, 24.3%]; -6%; New Haven -51% | 15.2% [9.6%, 21.5%]; -4%; New Haven -51% |
| Fitted levels, with `residential` | 16.6% [9.5%, 25.2%]; -4%; New Haven -53% | 21.8% [14.8%, 30.3%]; -14%; Providence -54% | 17.8% [12.8%, 23.6%]; -6%; New Haven -53% | 14.8% [9.0%, 21.1%]; -4%; New Haven -52% |
| Fitted m2 per resident (detached, attached) | 13.4% [6.3%, 23.1%]; -5%; New Haven -60% | 24.1% [16.1%, 33.0%]; -16%; Providence -57% | 18.2% [12.2%, 25.0%]; -8%; New Haven -60% | 17.0% [10.8%, 24.1%]; -9%; New Haven -60% |
| #157 x one constant per Census region | 23.7% [9.8%, 44.9%]; +9%; Cambridge +126% | 22.6% [14.6%, 31.7%]; -15%; Providence -56% | 22.5% [14.0%, 34.5%]; +1%; Cambridge +126% | 14.5% [8.6%, 21.1%]; +0%; Cambridge +52% |

Cities more than 20% off (they would open calibrated):

| Option | Tuning 12 | Hold-out 10 (fit on the 12) | All 22 (leave one out) |
|---|---|---|---|
| Pre-#157 defaults | 6 of 12 | 4 of 10 | 10 of 22 |
| #157 defaults | 2 of 12 | 6 of 10 | 8 of 22 |
| #157 x one fitted constant | 2 of 12 | 6 of 10 | 8 of 22 |
| Fitted levels (house, apartments, other) | 3 of 12 | 6 of 10 | 8 of 22 |
| Fitted levels, with `residential` | 2 of 12 | 6 of 10 | 7 of 22 |
| Fitted m2 per resident (detached, attached) | 2 of 12 | 6 of 10 | 6 of 22 |
| #157 x one constant per Census region | 4 of 12 | 4 of 10 | 8 of 22 |

Change in MAPE against the #157 defaults, all 22 cities, leave one out (negative: better):

| Option | MAPE minus #157's | 95% interval (paired, over cities) |
|---|---|---|
| Pre-#157 defaults | +5.5 points | [-0.1, +11.3] |
| #157 x one fitted constant | +0.2 points | [-0.4, +0.8] |
| Fitted levels (house, apartments, other) | +1.6 points | [-2.4, +5.9] |
| Fitted levels, with `residential` | +0.7 points | [-3.2, +4.7] |
| Fitted m2 per resident (detached, attached) | +1.0 points | [-0.1, +2.2] |
| #157 x one constant per Census region | +5.3 points | [-3.6, +18.8] |

Without New Haven (untagged building heights, #69), all 21 cities, leave one out:

| Option | MAPE [95%] | Mean signed | Worst | Over 20% |
|---|---|---|---|---|
| Pre-#157 defaults | 21.0% [14.5%, 28.1%] | +5% | Plano +61% | 9 of 21 |
| #157 defaults | 15.1% [9.8%, 21.1%] | -8% | Providence -56% | 7 of 21 |
| #157 x one fitted constant | 15.3% [10.0%, 21.7%] | -7% | Providence -56% | 7 of 21 |
| Fitted levels (house, apartments, other) | 17.3% [12.7%, 22.3%] | -4% | Providence -48% | 7 of 21 |
| Fitted levels, with `residential` | 16.2% [11.8%, 21.3%] | -4% | Providence -47% | 6 of 21 |
| Fitted m2 per resident (detached, attached) | 16.2% [11.3%, 22.0%] | -6% | Providence -55% | 5 of 21 |
| #157 x one constant per Census region | 21.7% [13.2%, 34.3%] | +3% | Cambridge +126% | 7 of 21 |

Fitted parameters, for the record (fit on all 22):

| Buildings | Option | Parameters |
|---|---|---|
| asbuilt | #157 x one fitted constant | scale 1.06 |
| asbuilt | Fitted levels (house, apartments, other) | lv_house 1.31, lv_apt 1.13, lv_other 2.36 |
| asbuilt | Fitted levels, with `residential` | lv_house 1.27, lv_apt 1.44, lv_res 2.83, lv_other 2.13 |
| asbuilt | Fitted m2 per resident (detached, attached) | per_det 101, per_att 47.6 |
| asbuilt | #157 x one constant per Census region | Midwest 1.07, Northeast 1.55, South 0.975, West 1.01 |
| fill | #157 x one fitted constant | scale 1.02 |
| fill | Fitted levels (house, apartments, other) | lv_house 1.27, lv_apt 1.41, lv_other 2.1 |
| fill | Fitted levels, with `residential` | lv_house 1.26, lv_apt 1.5, lv_res 3, lv_other 1.99 |
| fill | Fitted m2 per resident (detached, attached) | per_det 107, per_att 47.4 |
| fill | #157 x one constant per Census region | Midwest 1.22, Northeast 1.54, South 0.964, West 0.985 |

How to read these:

- **The options cannot be told apart.** Every paired interval for a fitted option against #157 includes zero, on both
  building sets, and the intervals on the mean absolute error of the 22 cities are 11 to 22 points wide. Of the 12
  paired comparisons (six options on two building sets), 9 favor #157; the three that do not are the as-built
  constant and levels fits, better by 0.2 to 0.8 points. With 22 cities the data support "no better than #157", not
  "as good as" or "worse".
- **#157 against the old defaults.** The old defaults are worse by 3.3 points [-2.3, +9.6] on the buildings as built
  and 5.5 points [-0.1, +11.3] with the fill. On the 10 held-out cities alone, as built, they tie (34.5% each) because
  Des Moines and Evanston dominate both; with the fill, #157 is 23.7% against 26.3%. The old defaults are less
  biased on the hold-out (mean signed -14% as built, -2% with the fill, against -27% and -15%) but they miss
  the other way where #157 hits (Plano +60%, Bloomington +38%, Pasadena +35%, Eugene +28%). Reverting would
  swap an undercount for an overcount; neither is shown to be better.
- **Per-region constants are worse.** Four regions of 4 to 8 cities are too few: leaving out Cambridge makes the
  Northeast constant (fit on New Haven, Somerville and Providence, whose undercounts are form-related, about 2.3
  times #157) leave Cambridge +127% too high.
- **Fitted levels and rates do not generalize.** In-sample they improve (18.8% against 22.3% as built), and out of
  sample they do not: the fit lowers apartments to 1.1 to 1.4 levels and raises the untyped default to 2.1 to 2.4,
  which fixes Durham (-18% to +6%), Oak Park and Dayton, and pushes Tempe from +10% to +45% and Bloomington from
  +11% to +21% (leave-one-out, as built).
- **The scatter is the finding.** The error of any constant is set by the spread of city-to-city occupancy, which
  is large (residents per household modeled against the ACS ranges from 0.6 to 3.3). Which cities exceed 20% off
  barely changes across options (6 to 9 of 22 for #157 and every fitted option).
- **A systematic undercount remains.** #157 is low on 16 of the 22 cities as built (mean -17%), and the fit that
  minimizes absolute error sits at 1.02 to 1.06 times #157. That is a mean-versus-median effect: a few big
  undercounts (coverage, small multi-family) pull the mean down, not a shift in the typical city. Calibration is
  the right place for them, and at 0.20 it opens for 8 of 22 cities.

## Task 3b: The right-sizing growth threshold

`web/tests/rightsize.test.ts` ("moves only the grown city's thinnest cells") uses Boulder, the growth plan and a
4,000-resident target. #157 lowered Boulder from 113,684 to 92,818 and 0.2 then moved nobody, so the test uses 0.1.

`rightsize_growth.ts` (copy it to `web/tests/` to run it, as its header says) sweeps the threshold on the bundled
Boulder, Tempe and Madison and on their pre-#157 versions (from `git archive 3262a71^`), recording the residents in the
transform tier, the room left in the stabilize tier and the residents moved (`results/rightsize_growth.csv`).
Boulder, growth plan, 4,000 new residents:

| Bundle | Threshold | Transform tier residents | Stabilize cells with room | Room (residents) | Moved |
|---|---|---|---|---|---|
| Today | 0.05 | 882 | 69 | 9,837 | 882 |
| Today | 0.10 | 2,241 | 22 | 2,873 | 2,241 |
| Today | 0.15 | 3,658 | 0 | 0 | **0** |
| Today | 0.20 | 5,762 | 0 | 0 | **0** |
| Today | 0.50 | 25,795 | 0 | 0 | **0** |
| Pre-#157 | 0.05 | 990 | 277 | 34,836 | 990 |
| Pre-#157 | 0.10 | 2,570 | 177 | 20,188 | 2,570 |
| Pre-#157 | 0.20 | 6,295 | 77 | 8,207 | 6,295 |
| Pre-#157 | 0.50 | 29,617 | 7 | 785 | 776 |

- **The rule is not buggy.** `rightSizeGrown` moves whole transform cells, thinnest first, into the room the
  stabilize tier has left below each cell's built form, "as many as fit" (its documented behavior). The growth plan
  fills the cells it grows to their planned intensity, so almost all the room sits in a few partly filled, thin cells.
  Those are the cells the ranking puts in the transform tier as the threshold rises, and the room disappears: Boulder
  falls from 2,873 at 0.10 to 0 at 0.15 and stays there. Madison and Tempe have thousands of cells with room and move
  a share that grows almost linearly with the threshold (Madison 11,539 at 0.10 and 25,306 at 0.20; Tempe grows to
  32,788 at 0.30, then falls to 8,363 at 0.50 as its room runs out). The pre-#157 Boulder had 3.5 times the room at
  0.05 and 7 times at 0.10.
- **The test is fragile.** At 0.10 the transform tier (2,241) takes 78% of the room (2,873); anything that shifts
  Boulder's baseline or the growth order can push it over the cliff. It is the only one of the three that drops to
  zero before a threshold of 0.5.
  Use Tempe or Madison with 0.2, or assert the invariants (moved never exceeds the room, and the transform tier is
  emptied only when it fits) at several thresholds on a city with room.
- **A real, small problem: the note.** `rightsizeNote` (`web/src/ui/fit.ts:175-177`) says "No one has to move." when
  `moved < 0.5`. In Boulder at 0.15 the transform tier holds 111 cells and 3,658 residents who cannot move because
  nothing has room; "No one has to move" is wrong. A line such as "N residents are in the transform tier, but the
  stabilize tier has no room for them" would be accurate. **Since fixed:** the result now counts
  the residents who stay for want of room (`stuck`), the note says so, and the test runs on Tempe at 0.2 with the invariants checked on
  Boulder and Tempe at four thresholds. Boulder at the default threshold of 0.2 was a case that read wrongly.

## Recommendation

1. **Keep the #157 defaults.** Evidence above: no fitted alternative beats them out of sample, the old defaults are
   not better, and per-region constants are worse. The tuning-set error (12% in-sample) overstates their accuracy
   on new cities: the ten held-out cities averaged 24% absolute error with the fill and 35% without it, with a
   typical undercount.
2. **Do not move to per-region or per-type fitted defaults on this evidence.** The data cannot support more than
   one global number per quantity, and the cities that miss badly miss for reasons (coverage, small multi-family
   form, vacancy) that no occupancy constant touches.
3. **Spend the next effort on building coverage.** It is the largest single error in the set (Evanston, Des Moines,
   Chattanooga, and the New Haven and Baton Rouge of #69). Concretely: record the OSM share of buildings (OSM
   footprints against OSM plus Overture) in the manifest, and use `--fill-buildings overture` by default
   when it is under about 75%. This is a pipeline change and a data release, so it is tracked in #174; this task
   changed neither.
4. **Then small multi-family housing** (Somerville, Providence, Oak Park, Berkeley): the ACS units-in-structure
   tables already in `acs.py` could set the attached share per block group. Tracked in #175.
5. **Keep the 20% calibration threshold.** It catches Evanston, Somerville, Des Moines, Dayton, Providence and
   Plano, and for those cities the density and capacity still come from the uncalibrated model.
6. **Rewrite the right-sizing growth test** around a city with room, and fix the note's wording. (Done.)

## Files and reproduction

- `census.py`: 2020 PL 94-171 place counts (URLs in its docstring). `cities.py` lists the 22 cities and writes
  `results/census_2020.csv`.
- `build_holdout.py`, `ovfetch.py`: build a hold-out city; fetch Overture footprints for any bundle (scratch cache).
- `occ.py`, `aggregate_all.py` (`results/agg/*.json`, the sums behind every fit), `compare.py` (`results/options.csv`,
  `options.json`, `city_populations.csv`), `report_tables.py` (`results/report_tables.md`).
- `evanston.py` (`results/evanston_causes.json`); `analyze.py` and `tables.py` run on the hold-outs
  (`results/<slug>.json`, `summary-extra.csv`, `tables_holdout.md`). `lib.py` and `analyze.py` changed only to accept
  scratch bundles and cities without ACS fields.
- `rightsize_growth.ts` and `results/rightsize_growth.csv`.

To rerun the fits without the OSM cache, `compare.py` needs only `results/agg/` and `results/census_2020.csv`.

## What could not be determined

- **How far the Overture fill is right.** It adds Microsoft ML footprints with modeled heights and no type;
  they are counted as homes when house-sized (the pipeline's rule). The Evanston fill lands at 52 residential buildings per 100 housing units,
  plausible, but I have no ground truth for it.
- **Group quarters in 2020.** Only the ACS 2019-2023 count is used, as in part 1.
- **Whether the old defaults or #157 are better.** The intervals include zero. A larger hold-out set, or a
  sample with ground-truth levels, would be needed.
- **Why Chattanooga's mask reaches 22.6 km2 beyond the 2020 place.** Likely annexations since 2020; not checked.
- **The 3.5 to 7 times difference in room between the pre-#157 and current Boulder.** Why a smaller baseline leaves
  less room in the grown city is not traced through `growth.ts`; the sweep shows it, the cause is not established.
