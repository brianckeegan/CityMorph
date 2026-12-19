# City Morph

[![CI](https://github.com/brianckeegan/CityMorph/actions/workflows/ci.yml/badge.svg)](https://github.com/brianckeegan/CityMorph/actions/workflows/ci.yml)

**An interactive, regional-scale sprawl-repair simulator built on three.js.**
**Try it: [www.brianckeegan.com/CityMorph](https://www.brianckeegan.com/CityMorph/)**
**Docs: [www.brianckeegan.com/CityMorph/docs](https://www.brianckeegan.com/CityMorph/docs/)** (architecture, modeling, reference; tutorials are coming)

City Morph takes a real mid-sized city (Boulder, Colorado by default) and asks: *if we
welcomed tens of thousands more neighbors, where should they live?* It follows the
regional sector-mapping method of Galina Tachieva's *Sprawl Repair Manual* (Island Press,
2010): growth is drawn into walkable centers, while floodplains, creeks, lakes, steep
slopes, hilltops and mountain views are protected. You set the priorities with sliders
and watch the city reorganize in 3D, with live metrics.

City Morph was called CivicMorph until December 2026
([#47](https://github.com/brianckeegan/CityMorph/issues/47)). GitHub redirects the old
repository address; the old site address, `www.brianckeegan.com/CivicMorph/`, does not.

![City Morph showing where growth goes in Boulder](docs/screenshot.jpg)

## Twelve prebuilt cities

Boulder is the default. Eleven peers come from the similar-to-Boulder cohort in
[charting-boulder](https://github.com/brianckeegan/charting-boulder/blob/main/2025-06%20Population/similar-boulder.json),
chosen to vary in landform and sprawl pattern. Pick one from the header, or open
`?city=<slug>`.

| City | Slug | Landform | Protected backdrop | Estimate | 2020 Census | Bundle |
|---|---|---|---|---|---|---|
| Boulder, CO | `boulder` | Mountain front, creeks, Blue Line | Flatirons (west) | 113,684 | 108,250 | 21 MB |
| Ann Arbor, MI | `ann-arbor` | Huron River valley | none | 132,479 | 123,851 | 17 MB |
| Cambridge, MA | `cambridge` | Charles River, dense and small | none | 123,160 | 118,403 | 16 MB |
| Berkeley, CA | `berkeley` | Bay shore to hills | Berkeley Hills (east) | 93,587 | 124,321 | 19 MB |
| Madison, WI | `madison` | Isthmus between lakes | none | 298,115 | 269,840 | 52 MB |
| Chapel Hill, NC | `chapel-hill` | Piedmont creeks, college town | none | 73,878 | 61,960 | 13 MB |
| Pasadena, CA | `pasadena` | Foothills and Arroyo Seco | San Gabriel Mountains (north) | 187,669 | 138,699 | 36 MB |
| Fort Collins, CO | `fort-collins` | Foothills, Poudre floodplain | Horsetooth foothills (west) | 169,695 | 169,810 | 33 MB |
| Tempe, AZ | `tempe` | Desert flats, Salt River | none | 218,547 | 180,587 | 26 MB |
| Eugene, OR | `eugene` | Willamette valley, buttes | Spencer Butte & South Hills (south) | 226,888 | 176,654 | 31 MB |
| New Haven, CT | `new-haven` | Harbor on Long Island Sound, port | none | 56,172 (was 55,777) | 134,023 | 20 MB (was 20 MB) |
| Baton Rouge, LA | `baton-rouge` | Mississippi River, industrial port, flat | none | 238,154 (was 51,896) | 227,470 | 60 MB (was 39 MB) |

The model's baseline is the OSM estimate by default, which uses Boulder-calibrated floor
area per resident. "Today's population" means one thing everywhere in the app (the
metrics panel, the growth slider, and the manifest): the residents in cells whose city
share is above one half. Turning on **Calibrate to Census** (next to "New residents to
welcome") scales every cell's residents by one factor so that total matches the 2020
Census count; the header note, the metrics and the slider percentages then use it. Seven cities fall
within 10% of the Census count. Berkeley is 25% low, and Pasadena, Eugene and Tempe are
21-35% high, where homes are larger per resident than in Boulder. The default growth
target is about a quarter of each city's estimated population.
New Haven and Baton Rouge are the two port cities (seaports appear in their extents, so port
retreat can be exercised). OSM maps only about 20,000 buildings in Baton Rouge, so both presets are built with
`--fill-buildings overture`, which adds [Overture Maps](https://overturemaps.org/) footprints (Esri
Community Maps and Microsoft ML Buildings) only where OSM has no building. That brings Baton Rouge from 77% below
the Census count to 5% above, but adds almost nothing in New Haven (OSM already maps 78,000 buildings; the
shortfall there comes from untagged building heights, which the footprint source cannot supply). Any city whose
estimate falls more than 30% short of the Census count carries `calibrateByDefault` in its manifest, and the app
opens it with **Calibrate to Census** on and a line in the footnote saying so: New Haven today.

## What you can do

- **Choose how much you see.** A welcome on the first visit asks for an experience level, and a
  switch in the header changes it any time. *Beginner* shows sprawl repair only: three scenario
  cards (Courtyard city, Transit corridors, Safe ground), one slider for the new residents to
  welcome, and the results in plain words. *Intermediate* adds all ten repair profiles and the
  main settings of each step, with flood, wildfire and nuisance retreat as on and off choices.
  *Advanced* shows everything: the clean slate and growth plans, every weight and offset, transit
  design, mitigation and street patterns. Switching only hides or shows controls; the plan on the
  map never changes, and a note says when the plan uses settings the level hides. The level is
  remembered (`citymorph.level`); a returning visitor with saved settings starts at Advanced.
- **Take a guided tour.** Each level has a short tour that dims the page, spotlights one element
  at a time and says what to try; some steps wait for you to try it. It runs once by itself the
  first time you use a level, and *Take the tour* in the header runs it again. Next, Back, Skip and
  Esc work from the keyboard, and on a phone the callout is a sheet at the edge of the screen. The
  steps are data (`web/src/ui/tours.ts`) and the level of each control is one table
  (`CONTROL_LEVELS` in `web/src/ui/levels.ts`).
- **Pick a plan.** *Sprawl repair* (the default) retrofits today's city as mapped in
  OpenStreetMap. *Clean slate* ignores every building, street, land use and bus stop and
  lays out a new city on the same landform, for today's residents and jobs plus the growth
  target (see [Clean slate](#clean-slate) below). Toggle *Today* to compare either plan
  with the real city.
- **Set a growth target.** The slider runs from 20% to 200% of today's residents, shown
  as a count and a share ("+30,000 (+26%)"), with a *None* stop for today's people alone.
  New residents are placed on the most suitable land first until the target is met. If
  capacity runs out, the app says how far short it fell, which limits hold back the most
  room (the Step 2 protections, the height limit, view caps or intensity), and what to
  change.
- **Protect the landscape.** Every feature has a *weight* (how strongly it repels
  development; 1 = prohibit) and an *offset* or threshold:
  FEMA floodplains (offset from the 100-yr zone) · creeks (riparian setback) · lakes,
  reservoirs & wetlands (shoreline setback) · steep slopes (degree threshold) ·
  hilltops & prominences (height above the surrounding 800 m) · Flatirons view
  corridors (height caps under sightlines from public parks) · Boulder's Blue Line ·
  public view parks on the best vantage points · wildfire (the wildland vegetation
  near homes) · nuisances: airports and their noise, ports, landfills, wastewater and
  power plants.
- **Retreat from hazards.** Step 6 moves a share of the residents on flood, wildfire and
  nuisance land to the core and town centers (managed retreat, through transfer of
  development rights). Floodway and wildland become open space; land near nuisances keeps
  its jobs as a special district but takes no new homes. Floodway retreat starts at 25%;
  wildfire and nuisance retreat start off. Each hazard has its own block in Step 6: a
  switch, the share who move, and an extent (flood: floodway, 100-year or 500-year;
  wildfire: transmission zone, or that plus directly exposed land). Nuisances get a buffer
  slider for each kind the city has (industry, airports, ports, landfills, wastewater and
  power plants) and a threshold for aviation noise.
- **Mitigate flooding instead of (or as well as) retreating.** Step 6 also has a "Flood
  mitigation" block: a switch, a measure (channel improvements, or levees and floodwalls)
  and a "Floodplain reduction" slider, the share of the 100- and 500-year extents removed,
  nearest the creek first (levees take the 100-year extent only). The regulatory floodway
  never shrinks. The shrunken extents feed the Step 2 penalties, retreat, the clean slate
  and the metrics alike, so mitigated land can take homes again. It stays a residual risk,
  not safe ground: the hazards map draws it striped teal, the inspector says "Mitigated:
  residual risk", and the metrics add residents in the floodplain before mitigation,
  residents on mitigated land and the land mitigated in ha. At zero reduction every result is
  unchanged. This first version screens by distance to the creek (no flood depth), so it is
  not an engineering design.
- **See the hazards.** The map's "Hazards & nuisances" colors flood classes in blues,
  wildfire in its own magenta ramp, nuisance buffers in ochre, and aviation noise in
  striped ochre. Land under retreat is drawn solid and exposed land that stays is faint; the
  hue gives the reason. Hovering a cell lists its exposure to each hazard and why it
  retreated. The metrics panel adds rows for wildfire, nuisance and aviation-noise
  residents, and a line with the residents retreated from each hazard.
- **Keep floodways and prominences natural.** By default, cells mostly in the regulatory
  floodway and prominences above the threshold are zoned T1 natural (sector O-1), with no
  new growth. Existing homes stay; Step 6 can still move floodway residents. Turn either
  rule off in Step 2 to leave that land to the penalties alone. View parks can still open
  natural prominences to the public.
- **Choose centers.** Regional urban cores, town centers and neighborhood centers each
  get a real walking shed on the street network. Site them three ways:
  *existing activity* (clusters of shops, offices and services in OpenStreetMap),
  *terrain only* (flat, even ground well clear of creeks, lakes, floodplains and knolls,
  using your Step 2 setbacks; cores stay 2.4 km apart, town centers 1.6 km, neighborhood
  centers 800 m), or a *blend* of the two. Click a center to drop it.
- **Let a city grow.** The third plan, *Growth*, grows a city for the same people on the
  same land with no plan at all, by one of three growth models from physics (directed aggregation, simulated annealing, or gravity
  attraction with spring repulsion; see [Growth](#growth)).
- **Design a transit network.** Step 4 designs a network for the plan on the map, repaired
  or clean slate, by one of three methods, and redraws it whenever the plan changes. The
  metrics panel compares all three side by side (see [Transit network](#transit-network)).
- **Compare profiles.** The four original City Morph profiles (courtyard city, transit
  corridors, bike supergrid, green weave) are slider presets.
- **Look things up.** Every setting, metric and legend color has an *i* button that
  explains it in plain language, with a source where one applies: on hover, keyboard focus
  or tap. The *?* button in the header shows every explanation inline at once.
- **Make room for the map.** Each panel (plan and settings, legend, map view, comparison)
  minimizes to a chip on its edge. *Hide* or the **H** key hides or restores them all, and
  the city re-centers in the space left. The layout is remembered on the next visit.
- **Read the results.** Population, homes, jobs, green space (total, per resident, within
  a 5-minute walk), share of residents within a 5-minute walk of a center or near a bus
  stop, centers reaching the manual's 15 homes/acre transit threshold, residents in the
  100-year floodplain, new floor area inside setbacks, view-corridor conflicts,
  impervious cover.
- **Zoom in.** Far out, each hectare is a prism. Below ~4 km the view switches to the
  real building footprints plus illustrative new liner buildings on actual blocks.
  Hover any spot (or tap it on a touchscreen) for a cell-by-cell explanation. On a touchscreen,
  drag with one finger to pan, pinch to zoom, twist two fingers to turn the map, and drag two
  fingers up or down together to tilt it.

## Clean slate

The clean slate asks what the manual's principles would build if nothing were there yet.
It keeps only the landform and its hazards, and it uses the same Step 2 sliders:

- **Land.** Open water, anything above the Blue Line, and any cell more than 60% penalized
  is never built. By default, neither is any cell touching the floodway or any prominence.
  This land becomes greenway and natural land.
- **Centers.** A civic core is placed on the best flat, clear ground near the middle of the
  buildable land. Neighborhood centers sit on a half-mile (800 m) hex lattice around it,
  so their 5-minute walk sheds just touch, each nudged onto the best ground nearby. Every
  third lattice point in each direction is a town center.
- **Streets and transit.** A connected street grid: 100 m blocks in T4-T6 and 200 × 100 m
  in T3. Transit corridors link the core and town centers, with stops about every 600 m.
- **Complete neighborhoods, built outward.** Each neighborhood is zoned by walking distance
  to its center (T6 at the core down to T3 at the edge), gets a civic green, and is built
  whole at the zone's planned intensity, in order outward from the core, until everyone is
  housed. Centers are mixed use. Workplaces for today's jobs go into spare floor area in the
  busiest zones first. Everything not built stays greenbelt.
- **Exposed land (Step 6).** A retreat slider above 0 turns that hazard "on" for the clean
  slate, and no homes are built on its extent: the floodway, 100-year or 500-year floodplain
  (per the Step 2 exposure setting), wildfire land, or land inside the nuisance buffers.
  Floodplain and wildfire land stays unbuilt as greenway or fuel break. Nuisance buffers may
  still hold jobs (they become a special district). Sprawl repair's retreat share does not
  matter here, only whether it is above 0.
- **Kept infrastructure.** Airports and seaports are kept by default ("Keep airports and
  seaports"), because a new city would still need them. Their footprints stay unbuilt and
  their Step 2 buffers keep homes out, even with nuisance retreat at 0. Turn the toggle off
  and they are treated as ordinary land. The fit loop (infill, then intensity) runs on what
  is left, so the plan still houses everyone if the land allows, and says how much land it
  kept clear.
- **Jobs to plan.** "Today's jobs" (the default) plans workplaces for the city's current
  jobs. Or set a target of 0.8 to 2.0 jobs per home (about 1.5 is a balanced community).
  Below what mixed-use blocks hold anyway, their workplace share is thinned; above it, the
  extra jobs go into spare floor area and then whole employment neighborhoods. The metrics
  panel shows the resulting jobs, jobs per home and developed land. For Boulder, 1.5 jobs
  per home plans about 103,000 jobs on about 2,180 ha, against 125,000 jobs and 2,380 ha
  for today's jobs.

If the first plan cannot house everyone, the clean slate adapts before it gives up. It adds
infill neighborhoods on pockets of buildable land the lattice skipped. Then it raises
planned intensity in steps, at centers and along transit first and at the suburban edge
last, always within each zone's height and coverage standards. The app says when it did
either. If even that falls short, it says what binds and what to change.

For Boulder at +30,000 residents, this houses about 144,000 people and today's
~125,000 jobs on about 2,300 ha of developed land, against about 4,350 ha today. 99% of
residents are within 400 m of green space, 73% are within a 5-minute walk of a center, and
34 of 38 centers reach the manual's 15 homes/acre transit threshold.

## Growth

*Growth* is the counterpoint to the two designed plans: what the same people on the same
land look like when no one lays the city out. Like the clean slate, it keeps only the
landform, its hazards and the Step 2 settings, and it houses today's residents, today's jobs
and the growth target. Three growth models, each with two settings, grow the city on a
200 m lattice:

- **Directed aggregation** (seeded). One model folds in diffusion-limited aggregation
  (Witten & Sander 1981; for cities, Batty & Longley, *Fractal Cities*, 1994), dielectric
  breakdown (Niemeyer, Pietronero & Wiesmann 1984; Batty 1991) and ballistic aggregation
  (Vold 1963; Family & Vicsek 1985). Laplace's equation is solved around the city (0 on it,
  1 at the edge of the region), and a site on the city's edge joins with weight
  `(1 − penalty) × ((1 − stick) + stick × φ^η)`, with η = 3 × directedness. Settings:
  - **directedness** (0 to 1): 0 grows a compact, Eden-like blob; about a third (η = 1) is
    statistically DLA, with branching; higher values race ahead at the tips and grow
    straight fingers and corridors from the seeds, the way ballistic newcomers follow
    their lines of approach;
  - **sticking probability:** the compact-to-branching control. At 0 every edge site is
    equally likely, so the city fills in whatever the directedness; at 1 the potential
    rules. Default 0.8.
- **Simulated annealing** of a lattice gas (Ising model; Kirkpatrick, Gelatt & Vecchi
  1983; seedless). Sites are built or open. The energy rewards built neighbors
  (agglomeration *J*) and charges each built site its penalty, and built sites swap places
  by Metropolis moves while the temperature cools to *T*. Cold gives a few large compact
  districts, warm a scattered mix. The biggest pieces become the core and town seeds (up to
  eight, at least 2.4 km apart), and the city is zoned and built from them, centers first.
- **Gravity attraction with spring repulsion** (seeded; a force-directed layout, after
  Fruchterman & Reingold 1991, with Newtonian gravity as in Wilson 1970). Development
  parcels are particles: at most 240, each a clump of the sites the city needs. Gravity pulls
  every parcel toward the seeds and the other parcels in proportion to mass over distance
  squared (the seeds together weigh 30% of the parcels, the core counting double). Parcels
  closer than the spring's rest length push apart, so crowding spreads growth out, and the
  slope of each site's settling chance pushes parcels off poor ground. The positions relax
  in 160 damped steps from a start drawn with the run's random seed, then each parcel snaps
  to the nearest free buildable sites, weighted by their penalties. Water, the floodway,
  prominences and land more than 60% penalized take none. Settings:
  - **gravity** (0 to 1, default 0.6): strong gives a dense core with satellites;
  - **spring stiffness** (0 to 1, default 0.3): stiffer springs are also longer, from one
    parcel's side when soft to 3.5 when stiff, and give an even, polycentric spread.

The two seeded models start from a core on the best central ground (as the clean slate
places it), then town seeds on the next-best flat, clear ground at least 2.4 km apart, or
from seeds you place by hand. Protected land inside the city limits (parks, creek
setbacks, steep banks) can join, rarely, as an unbuilt crossing, the way a street crosses a
greenway; without this the city could never reach land on the far side.

Every model is zoned and built the same way:

- **Building.** Each built cell is zoned by its distance from its seed: T6 within 400 m of
  the core, T5 within 1 km, T4 within 2.4 km (1.6 km of a town seed), and T3 beyond. It is
  built mixed use at the clean slate's planned intensity, in the order the city grew.
  Remaining jobs go into offices at centers and along corridors. If the land runs out first,
  intensity rises in steps, as on the clean slate.
- **Seeds:** 1 to 8 (not used by annealing).
- **Grow again:** a different random run. Each run is repeatable.

A model saved by an earlier version (diffusion-limited aggregation, dielectric breakdown,
correlated percolation, ballistic aggregation, cluster condensation or reaction-diffusion)
runs as directed aggregation.

The metrics panel reports the city's box-counting fractal dimension, and how many separate
pieces it has and the largest one's share. A run takes about 0.1-0.5 s; on Madison, the
largest city, directed aggregation takes about 1.2 s (as the old aggregation did) and the
other two about 0.5 s.

Chapel Hill at the defaults (+20,000 residents, 3 seeds), against 987 ha on the clean slate:

| Model | Developed land | Homes per acre | Fractal dimension | Pieces |
|---|---|---|---|---|
| Directed aggregation, directedness 0.35, sticking 0.8 | 690 ha | 26.2 | 1.31 | 3 |
| Gravity and springs, gravity 0.6, stiffness 0.3 | 598 ha | 30.3 | 1.35 | 10 |
| Simulated annealing, *J* = 1, *T* = 0.3 | 514 ha | 35.2 | 1.06 | 7 |

Other settings, in Chapel Hill:

| Model | Setting | Developed land | Homes per acre | Pieces |
|---|---|---|---|---|
| Gravity and springs | gravity 0.1 | 614 ha | 29.5 | 17 |
| Gravity and springs | gravity 1 | 584 ha | 31.0 | 4 |
| Gravity and springs | stiffness 0 | 596 ha | 30.4 | 8 |
| Gravity and springs | stiffness 1 | 1,144 ha | 15.8 | 65 |
| Simulated annealing | *T* = 1 | 548 ha | 33.0 | 11 |

Chapel Hill's hills and creeks leave little room for the aggregation settings to show
(directedness 0 and 1 both use about 690 ha). On open land they matter a great deal: in the
tests, the fractal dimension falls steadily as directedness rises, from a compact blob to
fingers.

## Transit network

Each time the model runs, the worker designs a transit network for the new plan: where
people live and work once growth, retreat and the clean slate's new neighborhoods are in
place. The map draws the active network: lines in the method's color, wider where they carry
more; stops; and what the method was built from. The other two are built in the background
for the comparison table. Each method has two settings in Step 4, plus the shared topology. Changing one rebuilds
only the network, not the plan.

| Method | How it works | Settings |
|---|---|---|
| **Four-step model** | The conventional travel-demand approach. Trips between about 150 zones follow a production-constrained gravity model (`T_ij ∝ R_i J_j d_ij^-γ`) and are assigned all-or-nothing to shortest paths. Lines grow from the busiest link onto the busiest adjoining link until the budget is spent, so the network stays continuous. | Distance decay γ; line budget (km) |
| **Slime mold** | After Kay et al. (2022). Each attractor is joined to its *p* nearest attractors by the shortest walk on the street mesh (today's streets for a repaired city, the planned grid for a clean slate). In a repaired city every generator routes on the bundle's vehicle layer (today's arterials, collectors and motorways from the drive graph, which stays one network; collectors cost ×1.2), with attractors joined at a nearby thoroughfare and stops only where the layer meets the walk graph (none on a motorway); lengths and travel times stay true meters. Bundles without the layer route on the walk graph's roads, and without street classes on plain shortest streets. A minimum spanning tree links any islands. Links that many pairs share carry the most. | Neighbors joined *p*; attractors (centers, or population peaks at least 1.2 km apart) |
| **Optimal transport** | After Leite & De Bacco (2024). Discrete dynamic Monge–Kantorovich dynamics run on a routing grid (the city and its band) whose links cost more on steep, wet or hazardous ground: `L(μ)u = f`, `F_e = (μ_e/ℓ_e)(u_a − u_b)`, `dμ_e/dt = \|F_e\|^β − μ_e`. Trips run to the main center. The network is the set of links left with at least 1% of the peak conductivity and flow. At β = 1 trips take direct lines; toward 2 they consolidate onto branching trunks. | Economy of scale β; trips from (the other centers, or every home) |

All three also share a **topology** setting (issue #29), from **via the core** (hub and
spoke: lines radiate from downtown, and town-to-town trips transfer there) to **hub to hub**
(a wheel: a ring links the town centers directly, plus spokes to the core). Each method
honors it in its own way:

| Method | Via the core (0) | Blend | Hub to hub (1) |
|---|---|---|---|
| Four-step | Every trip transfers at the core: origin → core → destination | That share of trips rides directly; the rest transfers | Shortest paths |
| Slime mold | Every attractor joins the core (a star) | Adds that share of the ring and nearest-neighbor links, shortest first | Star, plus a ring through the towns in angular order around the core, plus *p* nearest neighbors |
| Optimal transport | Trips to the main center, as in the paper | Mixes the two kinds of trips | Trips to every hub (core and towns, up to 8), each weighted by its catchment: one commodity per hub, sharing conductivities, with each link growing with the 2-norm of its fluxes (Lonardi et al. 2021) |

On the map, crosstown (ring) links are drawn in a lighter shade of the method's color. When
crosstown trips ride through the core, the core is marked as their transfer point. With a
strong economy of scale (β well above 1), optimal transport merges even hub-to-hub flows
into trunks through the core, so the hub and spoke is its optimum.

All three serve the city (issue #75). Trips, attractors, origins and destinations come from the
city's cells alone, so no line heads for a neighboring town or the map edge. Lines do not have to obey
the city limits, though: the routing grid keeps the city and a **band of 1 km** around it (about two stop
spacings), so a line may leave the limits where that is the shorter or the better path between two
places in the city, still avoiding open water and steep ground. No node lies beyond the band, and a
repaired city's lines still follow today's arterials and collectors. Where the streets do not join two
centers (the band cuts them off, or the street graph has a gap), the slime mold joins them with a
straight link. The earlier regional reach (issue #40) and the gateway destinations (issue #70) were
dropped. The pipeline still lists `gateways` in the manifest (nearby places, airports, universities
and stations, projected to the extent's edge), but the transit layer does not use them.

All three share stops (at every end and junction, then about every 500 m) and metrics:

- line length;
- stops;
- residents within 400 m of a stop;
- mean door-to-door time between the main centers: walk to the line, ride at 22 km/h, walk off, or walk the whole way when that is quicker;
- crosstown time: the same, between hubs more than 1.5 km from the core;
- the share of crosstown trips whose ride passes within 1 km of the core (each a transfer there);
- Kay et al.'s vulnerability: the mean rise in center-to-center time when one link is cut,
  over all links and over the busiest links at the core;
- the Gini coefficient of line loads;
- the share of branch points.

Building one network takes about 100–500 ms in the worker; optimal transport with hub-to-hub
trips solves one flow per hub and takes about 1.5 s. A newer slider move cancels the rest.

Boulder repaired at the defaults (+30,000 residents, topology 0.5):

| | Four-step | Slime mold | Optimal transport |
|---|---|---|---|
| Line length | 67 km | 32 km | 32 km |
| Residents near a stop | 69% | 36% | 40% |
| Center to center | 23 min | 25 min | 23 min |
| Crosstown (hub to hub) | 27 min | 29 min | 26 min |
| Crosstown trips via the core | 77% | 75% | 75% |
| Slowdown if a link fails | +17% | +54% | +49% |
| Slowdown if a core link fails | +3% | +22% | +33% |

The four-step network spreads a fixed budget over the busiest corridors, so it reaches the
most residents. The slime mold links centers directly with the least line. Optimal transport
consolidates trips onto a few trunks through the core.

Across the topology, from via the core to hub to hub (Boulder):

| | Via the core | Blend (0.5) | Hub to hub |
|---|---|---|---|
| **Slime mold** line length | 31 km | 32 km | 33 km |
| crosstown time | 29 min | 29 min | 29 min |
| crosstown trips via the core | 75% | 75% | 75% |
| slowdown if a core link fails | +22% | +22% | +17% |
| **Optimal transport** line length | 30 km | 32 km | 32 km |
| crosstown time | 27 min | 26 min | 26 min |
| crosstown trips via the core | 89% | 75% | 17% |
| slowdown if a core link fails | +105% | +33% | +24% |
| **Four-step** crosstown time | 27 min | 27 min | 44 min |
| crosstown trips via the core | 77% | 77% | 0% |
| slowdown if a core link fails | +11% | +3% | +4% |

Optimal transport moves its trips off the core as the topology opens and gets sturdier at the
core. On Boulder's street graph the slime mold's links barely change with the topology (the
streets between its attractors leave few alternatives). The four-step model spends the same
budget at every setting: hub to hub moves its lines off the core but spreads them over local
corridors, so its crosstown time rises.

## The model: seven regional steps

| Step (manual ch. 3) | In City Morph |
|---|---|
| 1. Determine repair domains | Each 100 m cell is classed by land use and street connectivity: connected fabric, cul-de-sac residential, commercial strips & parking, campus, industrial, open space. |
| 2. Preservation & reservation areas | Weighted penalties from FEMA flood zones, creek/lake setbacks, slope, prominence, wildfire exposure, nuisance buffers and the Blue Line; view corridors cap height. Hospitals, fire stations and police stations are quasi-nuisances: a small penalty nearby, nothing barred, nobody moved. School grounds and existing parks take no new floor area in sprawl repair. Floodways and prominences are T1 natural by default. |
| 3. Prioritize commercial nodes | Clusters of shops, offices and services are ranked (downgraded if hazard-exposed) and assigned tiers. Alternatively, centers are sited by landform alone (or a blend) and routed in the browser. |
| 4. Prioritize transit | Walking distance to bus stops raises intensity along corridors; the manual's 15 homes/acre bus threshold is tracked per center. A transit network is then designed for the plan by one of three methods (see above). |
| 5. Identify repair targets | Transect zones T3-T6 are set by walking distance to each center; capacity comes from zone standards (FAR, stories, coverage) minus penalties; growth fills the most suitable cells first. |
| 6. Transfer development rights | Managed retreat, with a switch, share and extent for each hazard: a share of the residents on flood, wildfire and nuisance land moves to the walk sheds of the core and town centers first. Exposed land takes no new homes. Flood and fire land becomes open space (O-2); nuisance buffers become a special district (SD) that keeps its jobs. |
| 7. Assemble the sector map | Cells become SmartCode sectors O-1, O-2, G-1 ... G-4, the G-5 sprawl-repair sector, and SD special districts around nuisances. |

The model is plain TypeScript over typed arrays (`web/src/sim/model.ts`; the clean slate
is `web/src/sim/cleanSlate.ts`, growth `web/src/sim/growth.ts`). It runs in a
Web Worker in about 10-100 ms, so sliders update the city as you drag.

## Architecture

```
pipeline/   Python: fetch + analyze -> compact per-city data bundle
  OSMnx        boundary, buildings, land use, water, POIs, bus stops, walk & drive graphs
  city2graph   network_cost_matrix: walking meters from every candidate center to
               every cell, and from every cell to the nearest bus stop
  walk graph   the pedestrian network itself (~1.3 MB, CSR, with a street class per arc:
               path, local, collector, arterial) so the browser can route
               from any terrain-sited center with Dijkstra in the worker
  road graph   the vehicle layer (~0.1-0.2 MB): arterials, collectors and motorways from the
               drive graph, joined to the walk graph, which transit lines route on
  momepy       street-enclosed blocks for block-scale massing
  USGS 3DEP    10 m DEM -> slope, topographic position (prominence), hillshade,
               Flatirons view sightlines and per-cell view quality
  FEMA NFHL    floodway / 100-yr / 500-yr hazard zones, and the share of each cell FEMA
               has mapped at all (`fema_cov`)
  HAND         where FEMA has not mapped: height above the nearest OSM river or stream
               from the 10 m DEM (`hand`), and the share of the cell within 2.5 m of it and
               300 m from it (`flood_est`), kept apart from the FEMA fields
  road names   merged named arterial and collector polylines with OSM route numbers
               (`roadNames` in layers.json), for the street labels
  gateways     nearby places, airports, universities, stations and park-and-rides,
               projected to the extent edge and gravity weighted (manifest `gateways`)
  USFS WRC     Wildfire Risk to Communities: burn probability, risk to potential
               structures, and direct-exposure / wildfire-transmission zones (30 m)
  DOT noise    National Transportation Noise Map, 2020 aviation layer, decoded from
               its rendered tiles into 45-90 dB bands
  quasi        OSM hospitals, fire and police stations (points get a 30 m footprint;
               clinics excluded) and hospital helipads, as distance fields; school
               grounds (schools, kindergartens, colleges that are not universities, and
               education land holding a school; points buffered to a typical site) and
               a facility share, as cell shares
  nuisances    OSM industrial land, airports (600 m+ of runway), ports, landfills,
               wastewater plants and power plants (not solar, wind or hydro), as
               distance fields so any buffer can be applied in the browser
web/        Vite + TypeScript + three.js app; the model runs in the browser
  public/data/<city>/    twelve prebuilt bundles (14-44 MB each, about a third of that gzipped)
  public/data/cities.json   the city picker's index
```

## Run it

```bash
cd web
npm install
npm run dev
```

Then open the printed URL. `npm test` runs the model tests, and `npm run build` makes a
static site in `web/dist` that you can host anywhere (for example, GitHub Pages).

GitHub Actions runs the checks on every pull request (`.github/workflows/ci.yml`):
TypeScript, the model tests and a production build for the app, and `ruff` and `pytest`
for the pipeline. Every push to `main` publishes the app, with the twelve prebuilt cities,
to GitHub Pages (`.github/workflows/pages.yml`).

## Releases

There are two kinds of releases. Each has its own tag, and neither needs the other.

### App releases (`vX.Y.Z`)

The app and the pipeline share one version number.

1. Move the notes under `## [Unreleased]` in `CHANGELOG.md` into a new `## [X.Y.Z] - date`
   section.
2. Run `python3 scripts/bump-version.py X.Y.Z` (or `npm run bump -- X.Y.Z` from `web/`). It
   sets `web/package.json`, `web/package-lock.json` and `pipeline/pyproject.toml`.
   `--check` tells you whether they agree.
3. Commit, merge to `main`, then tag: `git tag vX.Y.Z && git push origin vX.Y.Z`.

Pushing the tag runs `.github/workflows/release.yml`. It checks that the tag matches the
version files, runs `tsc`, `vitest`, `ruff` and `pytest`, builds the site, and creates a
GitHub Release with the changelog section as its notes (or generated notes if there is
none). The release holds a zip of the built site with its data, which you can host
offline, the pipeline wheel, and a `SHA256SUMS` file.

### Data releases (`data-YYYY-MM-DD`)

City data changes on its own schedule. After rebuilding cities with `citymorph-build`:

```bash
pip install -e pipeline
citymorph-release                      # pack and print the command; changes nothing on GitHub
citymorph-release --publish            # pack and run gh release create data-<today>
```

(`python -m citymorph_pipeline.release` does the same.) It writes to `release-data/`: one
`<slug>.tar.gz` per city, `cities.json`, `data.json` (per city: build date, fields, file
sizes, sources) and `SHA256SUMS`. Options: `--date YYYY-MM-DD`, `--data-dir`, `--out`,
`--repo OWNER/NAME`. Publishing needs the `gh` CLI signed in with access to the repository.

### Pinning the data and `npm run fetch-data`

`web/data-version` holds the data release the app uses, for example `data-2026-12-19`.
Changing the data is then a one-line change that can be reviewed and reverted.

```bash
cd web
npm ci
npm run fetch-data
npm run dev
```

`fetch-data` downloads `SHA256SUMS`, `cities.json` and every city archive from that
release, checks each file against its checksum, and unpacks them into `web/public/data/`.
It stops with an error on any mismatch. It does nothing when the files are already from
the pinned release. The Pages deploy and the release workflow run it before building, but
only when `web/data-version` exists.

Until the first data release exists, `web/data-version` is absent and the data stays
committed in `web/public/data/`. In that case `fetch-data` prints a message and does
nothing, and everything else works as before.

## Build another city

```bash
pip install -e pipeline
```

Rebuild one of the twelve prebuilt cities (raw downloads are cached in `.cache/`):

```bash
citymorph-build --city pasadena
```

Build any other place:

```bash
citymorph-build --place "Ithaca, New York, USA" --slug ithaca --view W
```

Each build also rewrites `web/public/data/cities.json`, which feeds the city picker; open
the app with `?city=ithaca` or pick it there. Useful options:
- `--view W|E|N|S`: direction of a mountain backdrop whose views are protected. Its face
  elevation is found from the terrain, or set it with `--backdrop <m>`.
- `--blue-line <m>`: an elevation above which development is barred.
- `--margin W S E N`: extent around the city limits, in meters.
- `--fill-buildings overture`: add Overture Maps building footprints where OSM has none (needs
  `pip install -e "pipeline[overture]"`; downloads are cached in `.cache/<slug>/`).

If an Overpass server is busy or resets the connection, the pipeline moves to the next
mirror. FEMA flood zones are fetched in tiles, with retries. The pipeline's own tests run
from the repository root with `PYTHONPATH=pipeline pytest pipeline`.

### Load any US city in the browser

Without installing anything: pick **Load another US city...** in the header's city picker,
search for a place, and the app builds it in a Web Worker (`web/src/live/`) from
sources that answer browser requests with CORS headers: Nominatim (the city limits),
an Overpass mirror (the one that last answered first, else `overpass.private.coffee`, then
`overpass-api.de` and its `lz4`/`z` mirrors; a busy mirror backs off with jitter) for buildings, streets, land use, water, shops and offices, bus stops
and nuisance land uses; AWS terrain tiles (terrarium) for elevation, slope, topographic
position and the hillshaded basemap; and the FEMA National Flood Hazard Layer. Residents
and jobs come from footprint x levels / floor area per person, as in the pipeline, and the
walking network, candidate centers, street names and blocks are derived from the OSM
streets (shortest paths run in the browser, in place of city2graph). A build takes a few
minutes and works for a city up to about 20 km across (Boulder's size).

The result is cached in IndexedDB. Cached cities appear in the picker under "Built in this
browser", and the same window lists them with a Remove button. Open one directly with
`?city=live-r<OSM relation id>`.

What a browser-built city lacks, compared with a prebuilt one: wildfire risk and aviation
noise (no CORS-friendly source), mountain view corridors and the Blue Line (no backdrop is
assumed), the Census calibration and metro area, and a 20 m raster, where the pipeline uses
10 m, for the derived fields. Where FEMA has not mapped (Zone D or no polygon), a live build
estimates the floodplain from the terrain exactly as the pipeline does (#68): the live FEMA
fetch also reads the non-hazard polygons (minimal-hazard Zone X, open water) as the
coverage mask (`fema_cov`), and height above the nearest OSM river or stream (`hand`,
`web/src/live/hydro.ts`, a port of `pipeline/citymorph_pipeline/hydro.py`) marks low ground
(within 2.5 m of the stream and 300 m of it, never over water) as `flood_est`. The test
`terrain flood estimate (#68)` matches the Python on the same synthetic valley. If FEMA cannot
be reached the build still succeeds, with no FEMA zones (the whole extent then counts as
unmapped, so the estimate covers every stream), and the app says so. The map and the model otherwise run unchanged.
`web/tests/live.test.ts` covers the rasterization and derivation steps on synthetic input.

Each tile asks Overpass for buildings, land, shops and offices, services and bus stops in
one merged query, split back apart at `out count` markers. If a mirror returns a complete
merged answer in the wrong format (as opposed to a truncated or timed-out one, which is
retried as usual), the build switches to the separate per-layer queries for the rest of the
build instead of spending its retry budget; unit tests cover both paths on synthetic
answers.

Live check (not yet passed): on Dec. 19, 2026, a ~1 km box in Golden, CO was sent to the
mirrors from the build environment. `overpass-api.de` and its `lz4`/`z` mirrors answered
HTTP 503 (blocked from there). `overpass.private.coffee` requires a descriptive
`User-Agent` (it answered HTTP 429 without one, which a browser sets itself). With one, it
answered the buildings query (509 elements in about 1.7 s) but the merged, land, POI,
services and bus queries failed with "open64: No such file or directory" (a broken backend,
as on the day the merged query was written). So the merged and per-layer counts could not be
compared, the merged query's format was not confirmed against a real mirror, and no timing
against the earlier 3-4 minute builds was taken. Rerun this check once a mirror is healthy.

## Assumptions and limits

- Today's population and jobs are **estimated from OSM footprints and levels**
  (110 m² per resident in detached homes, 48 m² in attached homes, 28 m² in dorms; job
  densities by building type). This gives about 114,000 residents for Boulder, against
  about 108,000 in the 2020 Census. The city table above shows how far each other city's
  estimate is from its Census count.
- New homes are 85 m² gross with 2.1 people per household.
- FEMA flood mapping is used where it exists. Where it has not mapped (Zone D, or no
  coverage: Pasadena's foothills, say), a **terrain estimate** takes over: land within 2.5 m
  of the nearest OSM river or stream (by elevation) and within 300 m of it, counted as 100-year
  land and labeled as an estimate in the inspector, the legend and the map. It is a screening
  aid, not a flood model: the "nearest" stream is the nearest by distance, not along the flow
  path, and channels missing from OSM give no estimate. See [docs/reference/validation.md](docs/reference/validation.md).
- Exposure is a share of each 100 m cell, and homes are assumed spread evenly across it.
  A cell joins a retreat once 15% of it is exposed.
- Wildfire exposure defaults to the Wildfire Risk to Communities *transmission zone*:
  wildland vegetation that carries fire to homes. Switching to *exposed* also counts land
  directly exposed to it, which takes in Boulder's foothill neighborhoods. Its values are
  relative indices, because the public image service rescales the published rasters for
  display.
- Hospitals and emergency stations are quasi-nuisances: default buffers 150 m (hospital,
  300 m around a helipad), 100 m (fire station) and 75 m (police station), a Step 2 weight
  of 0.3, no retreat and no ban on homes. The facilities stay: cells that are mostly a
  facility take no new floor. School grounds and, in sprawl repair, existing parks are
  ineligible for development: cells that are at least half school or park take no new
  floor (zone T2, sector O-2), smaller shares scale capacity down, and rehoused residents
  never move into them. A clean slate and a growth plan keep school grounds and facility
  sites as civic space. The metrics panel adds new homes next to hospitals and emergency
  stations, and homes within 800 m of a school.
- Default nuisance buffers: airports, ports, wastewater and power plants 300 m; landfills
  500 m; land at 60 dB or more of aviation noise. Industrial land is not a nuisance by
  default, because retrofitting it is a core sprawl-repair move and OSM does not tell
  light industry from heavy. Aviation noise is a 24-hour average (LAeq), not the
  day-night level (DNL) the FAA uses for its 65 dB guideline.
- A cell exposed to several hazards splits its retreat among them. The metrics panel
  reports aviation-noise retreat together with nuisance retreat. Retreat on a clean
  slate is still to come ([#17](https://github.com/brianckeegan/CityMorph/issues/17)).
- New building massings are illustrative. The metrics come from the cell model, not
  from the boxes.
- Regional prisms are drawn 3× taller than life so changes read from afar.
- The transit networks are sketches for comparing methods, not service plans. Trips are
  estimated from where people live and work, not from survey data. There are no
  frequencies, transfers or capacity limits. The routing grid is 1,600 nodes at most
  (about 300–600 m apart). The access, density and corridor effects of Step 4 on the plan
  still come from today's bus stops (repair) or the clean slate's own corridors.
- Growth's transect rings and intensities are assumptions, not calibrated to real cities.
  Its fractal dimension is measured on a 200 m lattice over boxes up to 3.2 km, so it reads
  lower than the 1.7 of large, unbounded DLA clusters. City limits and protected land
  dominate its form in tightly bounded cities such as Boulder.
- The clean slate's walking distances follow its own idealized grid (straight-line
  distance plus a 15% detour, around water and steep ground), not today's street network.

## Data and credits

How the wildfire, flood and aviation-noise layers compare with independent data is in
[docs/reference/validation.md](docs/reference/validation.md).


OpenStreetMap contributors (ODbL), USGS 3D Elevation Program, FEMA National Flood
Hazard Layer, USDA Forest Service Wildfire Risk to Communities (Scott, Dillon, Jaffe et
al.), U.S. DOT National Transportation Noise Map, [OSMnx](https://osmnx.com), [city2graph](https://city2graph.net),
[momepy](https://docs.momepy.org), [three.js](https://threejs.org). Method after
G. Tachieva, *Sprawl Repair Manual* (Island Press, 2010). Growth after T. A. Witten & L. M. Sander, "Diffusion-limited aggregation, a kinetic
critical phenomenon", *Phys. Rev. Lett.* 47:1400 (1981); L. Niemeyer, L. Pietronero &
H. J. Wiesmann, "Fractal dimension of dielectric breakdown", *Phys. Rev. Lett.* 52:1033
(1984); M. Batty, "Generating urban forms from diffusive growth", *Environment and Planning
A* 23:511 (1991); M. J. Vold, *J. Colloid Sci.* 18:684 (1963); F. Family & T. Vicsek,
*J. Phys. A* 18:L75 (1985); S. Kirkpatrick, C. D. Gelatt & M. P. Vecchi, "Optimization by
simulated annealing", *Science* 220:671 (1983); T. M. J. Fruchterman & E. M. Reingold,
"Graph drawing by force-directed placement", *Software: Practice and Experience* 21:1129
(1991); A. G. Wilson, *Entropy in Urban and Regional Modelling* (Pion, 1970); and M. Batty &
P. Longley, *Fractal Cities* (Academic Press, 1994). Transit network methods after
R. Kay, A. Mattacchione, C. Katrycz & B. D. Hatton, "Stepwise slime mould growth as a
template for urban design", *Scientific Reports* 12:1322 (2022), D. Leite & C. De
Bacco, "Similarity and economy of scale in urban transportation networks and optimal
transport-based infrastructures", *Nature Communications* 15:7981 (2024), and, for the
multi-commodity dynamics, A. Lonardi, E. Facca, M. Putti & C. De Bacco, "Designing optimal
networks for multicommodity transport problem", *Physical Review Research* 3:043010 (2021).
