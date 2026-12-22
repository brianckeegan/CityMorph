# Population and jobs

## Where today's residents come from

In the 12 prebuilt cities, today's residents are counts from the 2020 Census, block by block. The pipeline step
`python -m citymorph_pipeline.census` (`pipeline/citymorph_pipeline/census.py`) reads two Census Bureau files:

- the redistricting file (P.L. 94-171) of the city's state, which gives the number of people in every block;
- the TIGER/Line 2020 block shapes of the counties the study area touches.

A block's residents are spread over the 100 m cells it overlaps, in proportion to each cell's residential floor area
(`floor_res`) and the share of the cell inside the block. A block with residents but no residential floor area uses its
other floor area (a dormitory tagged as something else, for example), then its streets, then its land. A block that the
edge of the study area cuts through gives only the share of its area inside. The result is `pop0`.

**"Today's population" means one thing everywhere in the app:** the residents in cells whose city share is above
one half (`isCityCell`). The metrics panel, the growth slider and the manifest all use it.

| City | 2020 Census count | Residents in the model | Old estimate from buildings |
|---|---|---|---|
| Boulder | 108,250 | 108,142 | 92,818 |
| Ann Arbor | 123,851 | 123,676 | 115,482 |
| Cambridge | 118,403 | 118,399 | 116,559 |
| Berkeley | 124,321 | 124,349 | 88,405 |
| Madison | 269,840 | 274,351 | 253,592 |
| Chapel Hill | 61,960 | 62,071 | 63,523 |
| Pasadena | 138,699 | 139,064 | 137,569 |
| Fort Collins | 169,810 | 167,409 | 158,531 |
| Tempe | 180,587 | 180,283 | 199,255 |
| Eugene | 176,654 | 175,781 | 182,573 |
| New Haven | 134,023 | 133,744 | 52,950 |
| Baton Rouge | 227,470 | 226,578 | 233,676 |

Every city is within 2% of its Census count. The count is for the place, and the model sums the cells of the city
footprint, so the two need not match exactly. Madison is 1.7% over because its outline now includes land annexed after
2020. The old estimate is kept in each manifest as `residents.fromBuildings`.

## Limits

- The counts are for April 2020.
- The Census Bureau adds small random changes to block counts to protect privacy. They average out over many blocks,
  but one block or one cell can be off.
- Placement within a block is approximate. Floor area does not say who lives where.

## Jobs

Jobs are still estimated from OpenStreetMap building footprints and levels (`pipeline/citymorph_pipeline/build.py`):
floor area divided by a per-job figure by building type (for example 28 m2 for offices, 55 m2 for retail, 110 m2 for
industrial, 140 m2 for warehouses), and 70 m2 for untyped non-residential buildings. Floor area is footprint times
levels (OSM `building:levels`, else a default by building type) times 3.3 m, summed by 100 m cell.

## Cities built in the browser

A city [built in the browser](../architecture/live-builds.md), or with `citymorph-build --place`, has no Census step.
Its residents are estimated from buildings: floor area divided by 110 m2 per resident in detached homes, 48 m2 in
attached homes and 28 m2 in dormitories. Detached footprints in OSM include garages, hence the larger figure. A building
tagged only `building=residential` counts as attached when it has three or more levels, and as detached otherwise.
Missing buildings or tags change the total, as the last column above shows.

OSM maps only about 20,000 buildings in Baton Rouge. The Baton Rouge and New Haven presets use
`--fill-buildings overture`, which adds [Overture Maps](https://overturemaps.org/) footprints (Esri Community Maps and
Microsoft ML Buildings) where OSM has no building. In prebuilt cities this affects where residents are placed, not how
many there are. See the [CLI reference](../reference/cli.md).

## New residents

New homes are 85 m2 gross with 2.1 people per household (`HOUSING` in `model.ts`); existing homes are
counted at 2.3 people per household. The growth slider runs from 20% to 200% of today's residents, shown as a
count and a share, with a *None* stop for today's people alone. The default target is about a quarter of the
city's population, rounded to the slider's step.

## Residents who move

Two settings move people who already live in the city, on top of the new residents; both house them first in the
T4 walk sheds of the core and town centers. *Managed retreat* ([Hazards](hazards.md); the **Move people out of hazard zones** slider sets all three
shares) moves residents out of flood, wildfire and nuisance land. *Consolidation* (the **Move outlying residents to centers** slider, 0 to 50%,
sprawl repair only) moves a share of the residents of outlying low-density cells: cul-de-sac residential land that
is still sub-urban (T3) and outside every center's walk shed. Retreat comes first and consolidation takes its
share of the residents left, so no one moves twice. The model reports the two counts separately
(`retreatedResidents` and `consolidatedResidents`), and total population stays today's residents plus the new
ones, unless capacity runs out and the plan reports a shortfall. The vacated lots become open space, and the
change map and the removed-building flags show where people leave. With the slider at 0, results are unchanged.

## Provocations: fewer residents, residents out to the edge

At the Intermediate and Advanced levels the growth slider and the two sliders under it also run below *None*, as
marked provocations. **A shrinking city** runs *New residents to welcome* down to -25% of today's residents (steps of
1,000, 5,000 or 10,000 by city size); the model removes that many, most exposed and least central cells first (see
[the seven steps](seven-steps.md#5-repair-targets)), and the population ends at today's minus the target, counted
as `declinedResidents`. A negative target needs no new floor, so the shortfall is 0. **Dispersal** runs
*Move outlying residents to centers* down to -25%, moving a share of the residents of every center's walk shed out
to new low-density homes at the edge (`dispersedResidents`); only as many leave as the edge has room for.
Hazard land runs the other way as well: [see Hazards](hazards.md#provocation-into-hazard-zones). Each keeps the
population equal to today's plus the target. Shared links carry the negative values (`targetResidents`,
`consolidation`, `hazardInto`).

## Census calibration

Turning on **Calibrate to Census** scales every cell's residents by one factor so the total matches the 2020
Census count (`web/src/sim/calibrate.ts`). The header note, the metrics and the slider percentages then use it.
The Census count is for reference only otherwise; the model's baseline is the OSM estimate.

A city whose estimate differs from the Census count by more than 20%, short or over, carries `calibrateByDefault`
in its manifest (the pipeline's `CALIBRATE_THRESHOLD`, applied to the absolute `censusShortfall`), and the app opens
it with calibration on and a footnote saying so. Berkeley and New Haven are the two such cities today. New Haven's
shortfall comes from untagged building heights, which no footprint source can supply; Berkeley's from many small
multi-family buildings that carry no type or level tags.

**Filling gaps from Overture.** OSM maps only about 20,000 buildings in Baton Rouge. Building that city and New
Haven uses `--fill-buildings overture`, which adds [Overture Maps](https://overturemaps.org/) footprints (Esri
Community Maps and Microsoft ML Buildings) only where OSM has no building. See the
[CLI reference](../reference/cli.md).

## Other assumptions and limits

- Exposure is a share of each 100 m cell, with homes spread evenly across it.
- Civic and institutional land (schools, universities, hospitals, fire and police stations, civic buildings) stays
  as it is in every plan (sector CI, [Sectors](seven-steps.md#civic-and-institutional-land-ci)): a cell at least
  half civic takes no new floor and loses no residents, and a partly civic cell exempts its civic share.
- Hospitals and emergency stations stay; cells mostly under a facility take no new floor.
- School grounds and, in sprawl repair, existing parks are ineligible for development: cells at least half
  school or park take no new floor (zone T2, sector O-2), smaller shares scale capacity down, and rehoused
  residents never move into them. A clean slate and a growth plan keep school grounds and facility sites as civic
  space.
- Wildfire values are relative indices, because the public image service rescales the published rasters for
  display.
- New building massings are illustrative. The metrics come from the cell model, not from the boxes. Regional
  prisms are drawn 3 times taller than life so changes read from afar.
- The transit networks are sketches ([Transit](transit.md)); growth's rings and intensities are assumptions
  ([Growth models](growth.md)); the clean slate's walking distances follow its own idealized grid.
- Jobs are estimates from building type, not employment records.
- Retreat on a clean slate is only a switch ([#17](https://github.com/brianckeegan/CityMorph/issues/17) tracks more).
