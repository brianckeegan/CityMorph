# Clean slate

The clean slate asks what the manual's principles would build if nothing were there yet. It keeps the landform and its hazards, civic and institutional land (schools, universities, hospitals and civic
buildings, with their residents and jobs) and, by default, airports and seaports. It uses the same
[Step 2](seven-steps.md#2-preservation-and-reservation-areas) sliders. Code: `web/src/sim/cleanSlate.ts`, street layouts in `streets.ts`.

**The exact rules** are in the model specification: [Buildable land in a new city](../reference/model/rules.md#buildable-land-in-a-new-city), [Neighborhood lattice](../reference/model/rules.md#neighborhood-lattice), [Build whole neighborhoods](../reference/model/rules.md#build-whole-neighborhoods), [Make everyone fit](../reference/model/rules.md#make-everyone-fit). Decision trees: [Which land stays unbuilt on a clean slate](../reference/model/decisions.md#which-land-stays-unbuilt-on-a-clean-slate), [What happens when everyone does not fit on a clean slate](../reference/model/decisions.md#what-happens-when-everyone-does-not-fit-on-a-clean-slate). Fixed values: [Numbers](../reference/model/numbers.md#simcleanslatets). This page explains the
reasons behind them.

## How it lays out a city

1. **Land.** Open water, anything above the Blue Line and any cell 60% penalized or more is never built. Neither is land wholly exposed to
   wildfire (with its buffer) or inside a nuisance buffer, whatever the weight of that protection in Step 2; a weight of 0 opens it.
   By default neither is any cell more than 10% in the floodway, or any prominence. This land becomes greenway and
   natural land.
2. **Centers.** A civic core goes on the best flat, clear ground near the middle of the buildable land.
   Neighborhood centers sit on a half-mile (800 m) hexagonal lattice around it, so their 5-minute walk sheds
   just touch, each nudged onto the best ground nearby. Every third lattice point in each direction is a town
   center. A center needs a cell that is at least 30% buildable. **Edit centers on map** (Step 3) adds, moves, retiers and removes lattice centers by hand; the civic core
   stays, and a center you add replaces any lattice center within half a lattice step of it
   ([Editing centers](seven-steps.md#editing-centers)).
3. **Streets and transit.** A connected street layout (see below). Transit corridors link the core and town
   centers, with stops about every 600 m, plus optional neighborhood bus routes feeding them, with stops about every 400 m. Lines run
   only between neighborhoods that get built: the plan is drawn once with every town on the network, then again with the ones that have homes.
4. **Complete neighborhoods, built outward.** Each neighborhood is zoned by walking distance to its center
   (T6 at the core down to T3 at the edge), gets a civic green, and is built whole at the zone's planned
   intensity, in order of the walk from the core, until everyone is housed. Centers are mixed use. Workplaces for today's jobs go first into nuisance buffers beside built neighborhoods, then into spare floor area,
the busiest zones first. Everything not built stays greenbelt (O-2).
5. **Exposed land (Step 6).** A retreat switch that is on applies to the clean slate too, and no homes are built on that hazard's extent. Floodplain and wildfire land stays unbuilt as greenway or fuel break; land partly inside a nuisance buffer may still hold jobs (a special district). The retreat share does not matter here, only whether the switch is on.
6. **Kept infrastructure.** Airports and seaports are kept by default ("Keep airports and seaports"): their
   footprints stay as they are (developed land in a special district, not green space) and their buffers keep homes out. Turn the toggle off and they are ordinary land.

Walking distances follow the clean slate's own idealized grid (straight-line distance times the detour measured on the chosen street pattern, 1.27 for the square grid,
around water and steep ground), not today's street network.

## Street patterns

The street layout is a setting. The default **square** pattern is the model's cell-edge grid: 100 m blocks
in T4 to T6 and 200 by 100 m in T3. Other patterns build a street network with real blocks:

| Pattern | Notes |
|---|---|
| Square | The cell-edge grid |
| Rotated | A grid at the city's prevailing street bearing, or a bearing you set |
| Hexagonal | Hex blocks |
| Triangular | Triangular lattice |
| Voronoi | Irregular blocks; an *Irregularity* setting from 5% to 100% |
| Terrain-following | Streets follow the smoothed ground |
| Superblocks | Arterials every 400 to 800 m, with through traffic closed in the interiors |

Block size is a setting from 0.5 to 2 ha for every pattern except the square grid. The app reports how each pattern performs: intersections per km2,
shares of 3-way and 4-way intersections, walking detour, mean block area and street right-of-way, measured
on the pattern and on the city's own street graph for comparison.

## Fitting everyone

If the first plan cannot house everyone, the clean slate adapts before it gives up. It adds infill
neighborhoods on pockets of buildable land the lattice skipped. Then it raises planned intensity in steps,
at centers and along transit first and at the suburban edge last, always within each zone's height and
coverage standards. The app says when it did either. If even that falls short, it says what binds and what to
change.

**Build out the zoning** fills every neighborhood at its planned intensity, with infill neighborhoods on the pockets the lattice skipped. It
never raises intensity past the plan, so a large target can still hold more people.

## Jobs

"Today's jobs" (the default) plans workplaces for the city's current jobs. Or set a target of 0.8 to 2.0 jobs
per home (about 1.5 is a balanced community). When mixed-use blocks would hold more than the plan asks for, their workplace share
is thinned; above it, the extra jobs go into spare floor area and then whole employment neighborhoods.

## Example

For Boulder at +25,000 residents, the clean slate houses 133,142 people and today's roughly 124,000 jobs
on 2,697 ha of developed land, against 4,259 ha today. 99% of residents are within 400 m of green
space, 66% are within a 5-minute walk of a center, and 34 of 39 centers reach the manual's 15 homes per acre
transit threshold. (These are the app's figures at its defaults; they move when the data or model changes.)
