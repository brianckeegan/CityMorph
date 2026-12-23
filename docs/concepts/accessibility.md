# Accessibility and other metrics

The metrics panel (`web/src/ui/metrics.ts`, computed by `web/src/sim/metrics.ts`) reports each measure
for the proposed plan against today's city. Each has an *i* button in the app that explains it.

## Population and land

| Metric | Meaning |
|---|---|
| Population, homes, jobs | Residents, dwelling units and estimated jobs after the plan. Homes use 2.3 people per household today and 2.1 for new homes. A new city rehouses everyone outside civic land in new homes, so it has up to 9.5% more homes for the same people |
| Homes per acre | Dwelling units per acre of developed land |
| Developed land | Land in urban use (buildings, streets, yards), in hectares. A hectare counts as developed when buildings, streets and parking cover more than 12% of it and it is under 50% open space |
| Impervious cover | Share of land covered by buildings, streets and parking, net of paved parking that new floor area replaces |
| Jobs per home | Jobs divided by homes |

## Access

| Metric | Meaning |
|---|---|
| 5-minute walk to a center | Share of residents within 400 m of walking from a center |
| Near a bus stop | Share of residents within 400 m of walking from a bus stop |
| Near today's frequent transit | Share of residents within 400 m of walking, on today's streets, from a stop served every 20 minutes or better today. In a clean slate or growth plan too: it does not count the plan's own lines, which *Near a bus stop* does (Intermediate and up; [Transit](transit.md#todays-frequent-transit)) |
| Reach all six | Share of residents who reach all six everyday functions within 15 minutes ([15-minute city](fifteen-minute.md)) |
| Near green space | Share of residents within 400 m (grid distance) of a cell that is more than a quarter green |
| Green and open space; per resident | Land that is not developed, mapped open space or parks (the larger in each cell), plus the green share of new floor area, view parks, land opened by retreat, parking and streets turned green, and water corridors, in hectares and per resident |
| Transit-supportive centers | Centers whose quarter-mile walk shed reaches the manual's 15 homes per acre of developed land |
| Homes within 800 m of a school | Where the city has school grounds in OSM |

**Developed or open.** One rule sorts every cell, today and in all three plans. A cell is developed when buildings and pavement cover more
than 12% of it (unless half of it is mapped open space), when an airport or seaport covers it, or when the plan builds there. Developed land is the whole of
such a cell less its water and mapped open space, including the parts a Step 2 penalty keeps buildings off. All other dry land is open, whether or
not the map names it a park: farmland and vacant land count until something is built on them. Homes per acre are counted over developed
land, for a city and for a center's walk shed.

**Land is counted once.** For every cell the model keeps one record of what is green and what is paved. Land that one setting frees
is not freed again by another, and new green space only takes land that is neither green nor paved.

**Today is the same in every plan.** The *Today* column measures the city as it is mapped: before any flood works, and with walk sheds
drawn around its busiest activity centers, as many as the plan asks for. Protections, terrain siting and centers you add do not move it.

## Risk and protection

Residents in the 100-year floodplain (before and after mitigation), on mitigated land, on wildfire-exposed land
(with and without the fire buffer), inside nuisance buffers and on land above the aviation noise level; new floor
area inside setbacks; view-corridor conflicts; homes on hilltops; new homes next to hospitals and emergency
stations; and the residents retreated from each hazard.

Residents count by the share of their cell that is exposed. After a retreat, those who stay count by the part of that share the
retreat did not clear: with everyone moving, only civic land, which stays, and slivers under 15% of a cell, which retreat skips,
are left. *Who retreats* counts the people left behind the same way.

## Growth and clean-slate extras

Growth adds the box-counting fractal dimension, the number of separate pieces and the largest piece's share. The clean slate adds what it took to fit everyone (infill neighborhoods, intensity multipliers)
and the street-pattern statistics. See those pages.


Each overlay and the relocation provocation add a group of their own while they are on: see [Water-led](water-led.md),
[Street space](street-space.md), [Right-sizing](right-sizing.md) and [Hazards](hazards.md#relocating-a-nuisance-provocation).

## Transit

The transit comparison table (line length, residents near a stop, travel times, vulnerability) is described in
[Transit networks](transit.md#stops-and-metrics).
