# Street space (an overlay)

Street space is an **overlay**: a layer that stacks on the [seven steps](seven-steps.md) and, like the other
overlays, is off until you switch it on (the *Overlays* section of the plan panel). It is one of the
alternative frameworks studied in the [research report](https://github.com/brianckeegan/CityMorph/blob/main/analysis/frameworks/REPORT.md)
([alternatives](alternatives.md)). With it off, every result is exactly what the seven steps give
(`web/tests/streetSpace.test.ts` checks that on three cities).

**The exact rules** are in the model specification: [Calm street cells](../reference/model/rules.md#calm-street-cells), [Street space figures](../reference/model/rules.md#street-space-figures). Decision trees: [Which streets are calmed](../reference/model/decisions.md#which-streets-are-calmed), [What street space does on a new city](../reference/model/decisions.md#what-street-space-does-on-a-new-city). Fixed values: [Numbers](../reference/model/numbers.md#simoverlaysstreetts). This page explains the
reasons behind them.

The seven steps treat the street network as a distance: how far a resident walks to a center. Street space
makes the network's *structure* a plan of its own, after the superblocks of Barcelona (Rueda 2018) and the
low-traffic neighborhoods of London and the Netherlands (Aldred and Goodman 2020). The code is
`web/src/sim/overlays/street.ts`; it runs before Step 3 and the later steps read what it produces.

## The idea

- The **perimeter** is the collectors and arterials. They keep carrying through traffic.
- The local streets between them form **calm cells**. Through traffic is taken out of the cell with **modal
  filters** (bollards or planters). Walkers, cyclists and emergency vehicles pass every filter, and residents
  and deliveries can still drive to every address.
- Part of the **interior street area is given back** as green space, plaza, or building frontage.
- The plan reports what this **costs** next to what it gains: through trips go around by the perimeter, so
  the perimeter roads carry more.

## What the model does

On today's street network (the walk graph, with a class for each arc: 0 path, 1 local, 2 collector, 3 arterial):

1. **Pieces.** A perimeter intersection is one that a collector or arterial meets. The local streets,
   with those intersections taken out, fall into connected pieces: candidate cells.
2. **Which pieces are calm cells.** A piece qualifies when it is between half and one and a half times the
   *Calm cell size* across (twice in superblock mode), has at least six intersections, and has at least one
   **gate**: a perimeter intersection that a local street of the piece leaves by.
3. **Modal filters.** Each interior intersection belongs to its nearest gate (a shortest-path search from
   all gates at once). A local street between two different gates' territories is closed to cars. Every
   intersection then keeps an open route to its own gate and, from one gate, the open streets never lead to
   another: no through route is left. Filters are arcs of the walk graph that stay walkable, so a cell is
   walkable end to end and reachable from the perimeter. The tests prove both on real streets, for every cell
   of Boulder, Tempe and Madison.
4. **Interior street area.** Each grid cell's road share is split by the width of its street arcs,
   as the city data draws them (local 11 m, collector 15 m, arterial 22 m; paths take none). The share that is local street inside a calm cell
   is the cell's interior street. The *Street space reclaimed* setting gives that share back, so what is
   reclaimed never exceeds the interior street area.

The two **modes**:

| Mode | Cells | What is given back |
| --- | --- | --- |
| Filters | The pieces the arterials and collectors already outline, up to one and a half times the cell size | At most a fifth of the interior street area: pocket plazas at the filters |
| Superblocks | Also larger pieces, which are cut along a lattice of the cell size. Between neighboring lattice points the shortest local route becomes a designated through street, and the pieces form again between them. Cells up to twice the cell size | Up to all of the interior street area |

## What it changes in the plan (repair)

| Step | Change |
| --- | --- |
| 1, domains | Each grid cell gets an *interior* flag: it is in a calm cell. The map layer and the metrics read it. |
| 4, transit | None needed. Vehicle lines already run on collectors and arterials only (the vehicle layer, `roadgraph.bin`; older bundles route on the walk graph's classed arcs), and a filter closes only a local street. Buses are allowed through filters by default, so no line changes. |
| 5, capacity | Net land gains a quarter of the reclaimed street as frontage the cell can build on. |
| 5, suitability | A small bonus (+0.04, on a scale where the best sites are near 0.8) for cells in a calm cell: access to a quiet street. |
| Metrics | The rest of the reclaimed street (all of it where nothing is built) is green space or plaza: *Green & open space* rises and *Impervious cover* falls. |

The plan houses the same residents. The overlay changes where a few of them go and how much green space there
is, not how many there are.

## Results on three cities

At the default cell size (400 m) and half the interior street reclaimed, from the three test cities:

| City, mode | Cells (with filters) | Residents in a calm cell | Street given back | Through route removed | Detour per displaced trip | Trips moved to the perimeter |
| --- | --- | --- | --- | --- | --- | --- |
| Boulder, filters | 37 (75) | 10% | 4 of 47 ha | 21 km | 545 m | about 1,400 a day |
| Boulder, superblocks | 95 (352) | 32% | 78 of 176 ha | 95 km | 437 m | about 6,500 a day |
| Tempe, filters | 52 (100) | 8% | 6 of 62 ha | 29 km | 375 m | about 1,100 a day |
| Tempe, superblocks | 159 (587) | 34% | 142 of 311 ha | 195 km | 518 m | about 10,900 a day |
| Madison, filters | 85 (179) | 8% | 10 of 112 ha | 56 km | 415 m | about 2,200 a day |
| Madison, superblocks | 265 (936) | 25% | 168 of 389 ha | 267 km | 482 m | about 12,600 a day |

The map reaches past the city limits. Only calm cells with most of their intersections inside the city are counted.
The overlay adds 4 to 167 hectares of green space and takes up to 1.4 percentage points off impervious cover,
depending on the city and mode. The costs grow with the benefits: more filters and bigger
cells mean more through trips pushed out onto the perimeter roads.

## The costs, and how they are estimated

The metrics group puts the costs next to the benefits, and they are an indicator, not a forecast.

- **Added detour.** For each pair of gates of a cell, the shortest route through the cell is compared with the
  shortest route around it, along the perimeter (collectors, arterials and the designated through streets of
  superblock mode). Where the perimeter has no route within reach, the nearest local streets outside every calm
  cell stand in. The metric is the mean extra distance of the pairs the perimeter now serves, and the share of
  routes that go around. A pair no route joins is left out and counted.
- **Trips moved to the perimeter.** The cell's residents are assumed to make three vehicle trips a day, and
  15 percent of a local street's trips are cut-through. Both are assumptions (`TRIPS_PER_RESIDENT` and
  `THROUGH_SHARE` in the code). The displaced trips are that count times the share of gate pairs displaced. They
  are reported per day and per length of the roads that border the cells. Real through trips are made by people from
  elsewhere, so they do not scale with the cell's own residents: the figure is too low for a thinly settled cell between two
  busy roads, and an empty one shows no trips moved.
- **Limits.** The model has no traffic counts, street widths or parking. It does not count *traffic
  evaporation*, the drop in trips when a route gets slower, so the figure is a worst case. The evidence is
  moderate: the Barcelona evaluations found falls in nitrogen dioxide and PM10 inside the cells and
  residents who reported calmer streets, and the authors caution that traffic may have moved to surrounding
  streets, that some groups felt excluded, and that comparison groups were missing (Pérez et al. 2025). London's
  low-traffic neighborhoods show less car use and fewer injuries inside, without a matching rise on boundary
  roads (Laverty et al. 2021). A first version from street class and length cannot say which of these a city
  would see.

## Clean slate and growth

A clean slate or a grown city has no street classes to analyze, so the overlay reads the plan's own street
pattern. On the **superblock** street pattern (Step 5, Advanced) it uses the pattern's hierarchy: the arterials
bound the superblocks, and every local street inside is closed to through traffic. The overlay then reports
the number of superblocks, the share of residents inside them, the street given back (a local street is taken as
14 m wide, `LOCAL_ROW`), and the pattern's own measure of how much longer a car trip is
(*Route directness for cars*). The layout already is the plan, so no one moves. The street given back leaves the pavement and becomes
green space, as in sprawl repair; all of it, since nothing new is built on it. *Calm cell size* is not used, because the street pattern sets the size. On any other
pattern the overlay does nothing. A growth plan averaged over several runs shows this table for the median run.

## Stacking

Each overlay reads only what the earlier steps produce, so any combination is coherent. Street space reads the
street network and the grid's road shares, and writes the calm cells and the reclaimed share. It does not read
the water, access or right-sizing overlays, and a test switches on whichever of them are present to show that
the calm cells do not move. It works with the consolidation, hazard and decline sliders (they act on residents;
this acts on street space). Block-scale redevelopment ([building forms](building-forms.md)) is a drawing
choice, and does not read the calm cells.

## Settings

| Setting | Range | Default |
| --- | --- | --- |
| Street space (`street.on`) | On or off | Off |
| Mode (`street.mode`) | Filters, Superblocks | Filters |
| Calm cell size (`street.cellSize`) | 250 to 600 m | 400 m |
| Street space reclaimed (`street.reclaim`) | 0 to 100% | 50% |

See the [settings reference](../reference/settings.md). The map layer is *Street space (overlay)* in the
Map colors menu (perimeter roads, calm cells in teal, reclaimed land in olive, filters as amber squares); at
Beginner the card is one switch, with the rest from Intermediate.
