# Accessibility and other metrics

The metrics panel (`web/src/ui/metrics.ts`, computed by `metrics()` in `web/src/sim/model.ts`) reports each measure
for the proposed plan against today's city. Each has an *i* button in the app that explains it.

## Population and land

| Metric | Meaning |
|---|---|
| Population, homes, jobs | Residents, dwelling units and estimated jobs after the plan. Homes use 2.3 people per household today and 2.1 for new homes |
| Homes per acre | Dwelling units per acre of land that is not open space, water or a Preserve domain |
| Developed land | Land in urban use (buildings, streets, yards), in hectares. A hectare counts as developed when buildings, streets and parking cover more than 12% of it and it is under 50% open space |
| Impervious cover | Share of land covered by buildings, streets and parking, net of paved parking that new floor area replaces |
| Jobs per home | Jobs divided by homes |

## Access

| Metric | Meaning |
|---|---|
| 5-minute walk to a center | Share of residents within 400 m of walking from a center |
| Near a bus stop | Share of residents within 400 m of walking from a bus stop |
| Near frequent transit | Share of residents within 400 m of walking from a stop served every 20 minutes or better today (Intermediate and up; [Transit](transit.md#todays-frequent-transit)) |
| Reach all six | Share of residents who reach all six everyday functions within 15 minutes ([15-minute city](fifteen-minute.md)) |
| Near green space | Share of residents within 400 m (grid distance) of a cell that is more than a quarter green |
| Green and open space; per resident | Open space plus half of park area, plus the green share of new floor area, view parks and land opened by retreat, in hectares and per resident |
| Transit-supportive centers | Centers whose quarter-mile walk shed reaches the manual's 15 homes per acre |
| Homes within 800 m of a school | Where the city has school grounds in OSM |

## Risk and protection

Residents in the 100-year floodplain (before and after mitigation), on mitigated land, on wildfire-exposed land
(with and without the fire buffer), inside nuisance buffers and on land above the aviation noise level; new floor
area inside setbacks; view-corridor conflicts; homes on hilltops; new homes next to hospitals and emergency
stations; and the residents retreated from each hazard.

## Growth and clean-slate extras

Growth adds the box-counting fractal dimension, the number of separate pieces, the largest piece's share and
the infill share. The clean slate adds what it took to fit everyone (infill neighborhoods, intensity multipliers)
and the street-pattern statistics. See those pages.

## Transit

The transit comparison table (line length, residents near a stop, travel times, vulnerability) is described in
[Transit networks](transit.md#stops-and-metrics).
