# Why modeled population differs from the 2020 Census (#157, step 1)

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
