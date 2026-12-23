# Transit networks

Each time the model runs, the worker designs a transit network for the new plan: where people live and
work once growth, retreat and the clean slate's new neighborhoods are in place. Three generators each
build one; the map draws the active one as a transit map (routes, each in a color of its own, wider where they
carry more, with stops and transfers; see [How the map draws a network](#how-the-map-draws-a-network)) and the
metrics panel compares all three. Changing a network setting rebuilds only the network, not
the plan. Building one takes about 100 to 500 ms in the worker. Code: `web/src/sim/transport.ts`, with the
street routing in `web/src/sim/thoroughfare.ts`.

**The exact rules** are in the model specification: [Transit lines](../reference/model/rules.md#transit-lines), [Four-step generator](../reference/model/rules.md#four-step-generator), [Slime mold generator](../reference/model/rules.md#slime-mold-generator), [Optimal transport generator](../reference/model/rules.md#optimal-transport-generator). Decision trees: [How a designed transit network is made](../reference/model/decisions.md#how-a-designed-transit-network-is-made), [Where stops go on a designed network](../reference/model/decisions.md#where-stops-go-on-a-designed-network). Fixed values: [Numbers](../reference/model/numbers.md#simtransportts). This page explains the
reasons behind them.

## What the networks serve

A network serves **the city**. Trips, attractors, origins and destinations come from the cells inside the
city limits (cells more than half inside, the same test as "today's population"; see
[Population](population.md)), in every generator and every plan. Homes and jobs outside the limits count for
nothing, and nothing reaches for neighboring towns or the edge of the map.

Lines need not obey the limits, though. The routing grid keeps a **band** of land 1 km wide around the
city (`BAND = 1000` m, about two stop spacings), so a line may leave the city to take the better path between
two places inside it: cutting a corner of an irregular boundary, or going around an enclave. The band is
too narrow to reach another town.

```{note}
Earlier versions also reached beyond the limits (a *regional reach* setting, and *gateways* such as nearby
towns, airports and universities drawn from the data bundle). That was removed in
[#75](https://github.com/brianckeegan/CityMorph/issues/75). The manifest still lists `gateways` (see
[Manifest fields](../reference/manifest.md)); the transit code no longer reads them.
```

### Hubs in a grown city

A repaired city has its chosen centers and a clean slate its lattice of centers for the network to connect. A grown city has only
its **seeds** (3 by default, or the few biggest pieces the annealing model finds), and a network built on them
alone would join the seeds and leave the grown area unserved. In the growth plan the seeds are therefore kept
and the densest spots of the grown city (at least 1.2 km from every center, as the slime mold's density
attractors are) are added as neighborhood hubs, up to one hub per 10,000 residents (6 to 60 in all). Every
generator and every growth model uses them, so the network settings change the growth-plan network
([#93](https://github.com/brianckeegan/CityMorph/issues/93)). On Boulder at defaults the optimal-transport network of
the aggregation plan is 18 km long and reaches 38% of residents.

## The three generators

| Method | How it works | Settings (range, default) |
|---|---|---|
| **Four-step model** | The conventional travel-demand approach. Trips between up to 150 zones follow a production-constrained gravity model, $T_{ij} \propto R_i J_j\, d_{ij}^{-\gamma}$ (residents $R$, jobs $J$), assigned all-or-nothing to shortest paths. Lines grow from the busiest link onto the busiest adjoining link until the budget is spent. The budget is the length of the lines as drawn: in sprawl repair, where lines follow the streets, the selection is repeated (at most four routings) with the straight length scaled by the measured detour until the routed length is within about 3% of it, or the tries run out ([#94](https://github.com/brianckeegan/CityMorph/issues/94)). | Distance decay $\gamma$ (0.5 to 3, default 2); line budget (10 to 300 km; the default is about 1 km per 2,000 residents, in steps of 5 km, so 55 km for Boulder) |
| **Slime mold** (after Kay et al. 2022) | Each attractor is joined to its $p$ nearest attractors by the shortest walk on the street mesh (today's roads for a repaired city, the planned grid for a clean slate or a grown city). A minimum spanning tree links any islands. Links many pairs share carry the most. | Neighbors joined $p$ is 2 (no control); attractors: the plan's centers (default) or population peaks at least 1.2 km apart |
| **Optimal transport** (after Leite and De Bacco 2024) | Discrete dynamic Monge-Kantorovich dynamics on a grid whose links cost more on steep, wet or hazardous ground: $L(\mu)u=f$, $F_e=(\mu_e/\ell_e)(u_a-u_b)$, $\dot\mu_e=\lvert F_e\rvert^{\beta}-\mu_e$. The network is the links left with at least 1% of the peak conductivity and flow. At $\beta=1$ trips take direct lines; toward 2 they consolidate onto branching trunks. | Economy of scale $\beta$ (1 to 1.95, default 1.5); trips from the centers (default) or from every home |

Optimal transport is the default generator. The routing grid for the four-step model and optimal transport has
at most 1,600 nodes (300 to 600 m apart), covering the city and its band; routing costs are stretched by slope,
water and the plan's hazard penalty, so lines prefer easy, safe ground and cross water only where they must.

## Topology

All three share a **topology** setting from 0 (**via the core**: hub and spoke, and town-to-town trips
transfer downtown) to 1 (**hub to hub**: a wheel, with a ring linking the town centers plus spokes to the
core). The default is 0.5. Each method honors it its own way: the four-step model sends that share of trips
directly and the rest through the core; the slime mold adds ring and nearest-neighbor links, shortest first;
optimal transport adds trips to every hub (core and towns, up to eight), one commodity per hub, after Lonardi et
al. (2021). On the map, crosstown links are drawn dashed.

## How the map draws a network

The generators return a bag of short links, each with a load (its share of the busiest link). Drawn as they come, the
three methods looked unlike each other and none of them read as a network: the lines overlap, and a crossing and a
transfer look the same ([#158](https://github.com/brianckeegan/CityMorph/issues/158)). So the map reads every network the
same way before drawing it, and every generator, in every plan (sprawl repair, clean slate, growth), is drawn in the one
visual language below. **The method is named by the legend's title** (for example "Transit: Optimal transport, 9
routes"), never by a different color or drawing style.

This is presentation only. The routes are computed from the finished network in `web/src/sim/routes.ts`, and nothing
reads them back: the network, the metrics and the comparison are unchanged (a test compares the network byte for byte
before and after, and the Boulder defaults are pinned). Lines stay on the true geometry, on their streets, so they drape on
the terrain and follow tilt and rotation. We looked at drawing the networks with the transitive.js library and decided
against it: it lays a 2D schematic out in screen space and cannot sit on the 3D scene; the techniques that gave most of
the readability (routes, parallel offset, one set of symbols) work on the true geometry and are ported (see
`analysis/transit-schematic/REPORT.md`).

**Routes.** A route is a through-line a rider could stay on:

1. Link ends within a meter are welded into nodes, with one link per pair of nodes (the busiest load).
2. The graph is cut into *chains*: maximal paths whose inner nodes have exactly two links.
3. At each junction the chains are paired, cheapest first. A pairing costs its turn (nothing for straight on), 0.6 for
   each step of difference in load, and 0.8 when only one is a crosstown link; none crosses a turn sharper than about
   110 degrees from straight. So a trunk runs on through a junction, and lighter branches end at it.
4. A route shorter than 1.5 km that touches a longer one is folded into it, as a second pattern of that route.
5. Routes are numbered by load times length, so R1 is the busiest. Every link is in exactly one route.

**Widths: five classes by quantile of length, not by load.** Loads fall off fast from the busiest link, so cutting the
range of load into five equal steps (`floor(load * 5)`, as the map did before) put nearly every route of the four-step
model in the first class and drew it at the thinnest width. Now routes are sorted by their length-weighted load and each
takes the class of the share of the network's *length* at which it sits, so every width covers about a fifth of the
line length: the thinnest is the quietest fifth, the widest the busiest. Routes of equal load are one group and are
never split between two classes. In a network with only a few routes, not every width is used. The widths are 3, 5, 7, 9
and 12 pixels, a white halo around each, in screen pixels as before. The legend gives the load at which each step starts.

**Colors: the busiest six, the rest neutral.** One palette serves every generator: six hues (a blue, an orange, a
teal, a brown, a sky blue and a gold) chosen to stay apart for normal vision and for the common color-vision
deficiencies (every pair, with the neutral, is at least 10 on the OKLab scale in a test), with no red (red means removal
in this app), under a white halo so they read on the terrain. Six is as many as a categorical set can hold apart.
The four-step model builds its lines from a budget of independent corridor links, so on a gridded city it gives many
routes (18 in Boulder, 20 in Cambridge and 27 in Tempe at defaults; the slime mold and optimal transport give 4 to 8), more than any
palette can separate. The rule, applied to every generator the same way: **the six busiest routes get a color and a
label (R1 to R6) on the line, and every other route is drawn in one dark neutral**, with the same widths and symbols. A
network with six routes or fewer is entirely colored.

**Crosstown links are dashed**, at the route's width and color, so they survive a gray-scale printout where a lighter
tint does not. **Parallel routes are offset side by side.** Where two routes run alongside each other closer than their
drawn widths, the points of each are nudged sideways until the strips sit next to each other with a hairline between.
Points where routes meet or end stay put, and the nudge eases in over a stretch on either side, as on a metro map. The
offset is in meters at the current zoom, so the map redraws it as you zoom (a half step at a time).

**Symbols** are the same for every generator:

| Symbol | Meaning |
|---|---|
| Small white disc, dark ring | A **stop**: a place to board |
| Larger disc, heavy ring | A **terminal**: where a line ends |
| Largest disc, dark center | A **transfer**: two or more routes meet. A stop also serves the lines of any junction within 100 m |
| White disc, large dark center | The **core**: where crosstown trips through the center transfer (or, in optimal transport, the destination) |
| Squares, sized by weight | What the generator was built from: zones, attractors or trip origins |

This layer is the *designed* network. It is distinct from [today's frequent transit](#todays-frequent-transit),
which is drawn thinner, in the agencies' colors, muted, and under it; the dark neutral here is a different gray from
the one used there for a route with no color of its own.

## Routing on today's roads

In a repaired city, lines follow the roads buses would take. They route on the **vehicle layer**
([`roadgraph.bin`](../architecture/data-bundle.md)): the arterials and collectors of the drive graph plus
motorways, not the pedestrian network. The walk graph drops motorways, trunk roads and ways tagged `foot=no` or
`access=private`, so its roads are in pieces (in Cambridge, 72% of the arterial and collector length is missing
from it), and a line routed there broke into straight segments across blocks. The layer is one connected
network, so lines follow arterials end to end. Walking distances and sheds still use the pedestrian graph.

- The **slime mold** runs on the layer directly. Its cost prefers thoroughfares: arterials and motorways cost
  their length and collectors 1.2 times that. The cost only chooses the path; lengths, times and metrics use true
  meters.
- The **four-step model** and **optimal transport** compute their corridors on the coarse grid, and each segment
  is then laid onto the layer: its ends snap to a road node and the segment becomes the cheapest road path between
  them. Roads used by several segments appear once, at the load of the busiest.
- A grid node with no thoroughfare within 400 m (open land, a river edge) snaps to the nearest road within 1 km,
  and a segment that a river or motorway forces a long way round may take a detour of up to 12 times its straight
  length plus 3 km, so no corridor is drawn through open land.
- Where no road route exists at all (a node more than 1 km from any road), a straight link still joins the pieces,
  and the network records how many segments fell back (`fallbacks`, as `{links, of, unsnapped, unrouted}`). At
  default settings none of the twelve cities falls back.
- Bundles built before the layer existed keep routing on the walk graph's road arcs (local streets cost 4 times
  their length, footpaths are closed); older bundles with no street classes route on plain lengths.

**Stops** sit only where the layer meets the walk graph, so every stop is on a street pedestrians can reach.
Motorways carry lines but get no stops except at interchanges, where a ramp meets a thoroughfare. The map draws exactly these
stops, so an end or junction where people cannot board has no symbol, and the number on the map is the number in the panel.

A clean slate or a grown city has no roads to follow, so its lines run on the planned grid.

## Stops and metrics

All three share stops (at ends and junctions, then evenly along the line, about every 500 m; on streets, at the nearest intersection people can reach on foot) and metrics:

| Metric | Meaning |
|---|---|
| Line length, stops | The network's total length and number of stops |
| Residents near a stop | Residents within a 400 m walk of a stop: on today's streets in sprawl repair, and by the plan's own street detour in the other plans |
| Center to center | Mean door-to-door time between the main centers: walk to the nearest stop (4.8 km/h), ride at 22 km/h, walk off, or walk the whole way when that is quicker |
| Crosstown (hub to hub) | The same between hubs more than 1.5 km from the core |
| Crosstown trips via the core | The share of crosstown trips whose ride passes within 1 km of the core (each is a transfer there) |
| Slowdown if a link fails | Kay et al.'s measure: the mean rise in center-to-center time when one link is cut |
| Slowdown if a core link fails | The same when one of the links at the core fails |
| Traffic concentration | The Gini coefficient of line loads (0 even, 1 all on one link) |
| Branch points | The share of branch points (degree 3 or more) |

The four-step and optimal-transport networks differ visibly: the four-step model spends its whole budget on the
busiest corridors, while optimal transport gives only the trunks the flow needs. See the
[transit tutorial](../tutorials/advanced-transit.md) for a comparison on Boulder.

## Today's frequent transit

The designed networks start from where people live, not from today's service. To see what exists, every bundle
carries the lines that run **every 20 minutes or better** today (#159), built from each agency's published schedule
(GTFS) with `python -m citymorph_pipeline.transit --all`. Turn on **Today's frequent transit** in the Layers menu
(off by default) to see them as thin, muted lines under the designed network, in the agency's color; hover one for
its name and headway. Lines with no color in the feed, and any red one (red means removal here), are drawn gray.

How a route counts as frequent:

- For each feed the pipeline picks one **representative weekday**: of the Tuesdays, Wednesdays and Thursdays in the
  first 120 days of the feed's service, the most common set of running services, earliest first, so a holiday or a
  one-off schedule is never the day measured.
- A route and direction is measured at the stop inside the city's map that its trips call at most. The **headway** is
  the median gap between consecutive departures there in the **midday base period (10:00 to 15:00)**; the **AM
  peak (07:00 to 09:00)** is recorded too. A period needs at least three departures, and departures a minute apart
  count once. Trips described by `frequencies.txt` are expanded into their departures.
- A route is **frequent** when its midday headway is **20 minutes or less** in either direction. Rail and bus
  count by the same rule. A **frequent stop** is one such a route serves at that headway, so the thin outer end of a
  route does not count. The threshold and the periods are constants at the top of `pipeline/citymorph_pipeline/transit.py`.
- Shapes come from `shapes.txt` where the trips have one, and from the stops in order otherwise; they are clipped to
  the extent. A return direction on the same street is drawn once.

Each bundle gets `frequent.json` (the routes), the cell fields `d_freq` (walking distance to the nearest frequent stop,
found the way `d_bus` is) and `freq_stops` (frequent stops per cell), and a `transit` summary in the manifest with the
agencies, the feed dates, the service day, the counts and the attribution each license asks for. Headways are
**scheduled**, not observed, and a feed describes the schedule it was published for, so a bundle's service day can
be months old; the manifest records it.

The metric **Near today's frequent transit** (Intermediate and up) is the share of residents within a 5-minute walk
(400 m by `d_freq`) of frequent service, today and in the plan. Today's lines stay where they are in every plan, so
the proposed figure shows how a plan moves people toward or away from them. A sprawl-repair plan raises it where new
homes land near the lines; a clean slate or a grown city starts from the same lines but places its homes elsewhere.
The layer and the metric are not part of the settings (they change no result), and a bundle without
`frequent.json`, and every city built in the browser (a browser cannot fetch the feeds), hides both.

**Where OpenStreetMap stands in.** A city without a usable feed falls back to OpenStreetMap `type=route` relations
(bus, trolleybus, tram, light rail, subway, train) read through `overpass.openstreetmap.fr`, using the `interval` tag
(minutes) as the headway; only routes at 20 minutes or less are kept, with no AM figure. The manifest's
`transit.source` says which a city used. The data are credited to the agencies and, for the fallback, to
OpenStreetMap contributors; the layer's help names the sources.

## What the networks are, and are not

The networks are sketches for comparing methods, not service plans. Trips are estimated from where people live
and work, not from survey data. There are no frequencies, transfers or capacity limits (today's real frequencies are
only on the [frequent-transit layer](#todays-frequent-transit)). The access, density and
corridor effects of [Step 4](seven-steps.md#4-transit) on the plan still come from today's bus stops (repair) or
the clean slate's own corridors.

## References

Kay, Mattacchione, Katrycz and Hatton, "Stepwise slime mould growth as a template for urban design,"
*Scientific Reports* 12:1322 (2022). Leite and De Bacco, "Similarity and economy of scale in urban
transportation networks and optimal transport-based infrastructures," *Nature Communications* 15:7981
(2024). Lonardi, Facca, Putti and De Bacco, "Designing optimal networks for multicommodity transport
problem," *Physical Review Research* 3:043010 (2021). Ortuzar and Willumsen, *Modelling Transport* (Wiley).

## Today's frequent transit as a scaffold

Can today's frequent lines (above) serve as a scaffold for the plan: a prior on where centers go and on how the new network is laid
out, in place of designing both from scratch? Three options test it ([#160](https://github.com/brianckeegan/CityMorph/issues/160)). All
are **off by default**, and with them off every result is as before. Two have a control in the app, shown only where the city has
frequent lines: *Favor frequent transit* (Step 3, Advanced) and *Keep today's frequent network* (Step 4, from Intermediate). The third,
the prior, stays an experiment with no control. All are settings in `Params.scaffold`, carried in share links and listed in the
sensitivity inventory. They act only in sprawl repair, on a bundle that has frequent
lines; a clean slate, a grown city, a city built in the browser and a city with no frequent line (Baton Rouge) behave as if they
were off. Code: `web/src/sim/scaffold.ts`, with the nearness to transit from the shared transit anchor (`web/src/sim/transitAnchor.ts`).

| Option | Setting | What it does |
|---|---|---|
| Siting | `scaffold.siting` (0 to 0.5) | A candidate center's siting score is multiplied by `1 - w + w s`, where `s` rises toward a frequent stop (0 at a 600 m walk) and where several frequent routes meet within a walk. Hand-placed centers keep their priority. |
| Prior | `scaffold.prior` (0 to 1) | The four-step model and optimal transport route over a grid whose links along frequent lines cost up to 60% less (optimal transport also starts them with more conductivity); the slime mold's street search finds those streets cheaper. |
| Keep | `scaffold.keep` | The generators only add to today's frequent network: its lines join the generated ones, which are never removed. |

The siting slider stops at 0.5 because its effect levels off near 0.25, and it acts fully only with *Terrain only* and *Blend* siting; with
*Existing activity* it can only reorder today's clusters.

A network built with the prior or *keep* on records how much of its length lies within 60 m of a frequent line and how much is new; the note
under the switch reads them out. It also says when a kept line comes within 150 m of nothing else in the network, so riders on it cannot
transfer to the rest. On eleven
cities, siting moves centers toward the lines (3 km on average with terrain siting, where "near today's frequent transit" rises by
construction), the prior raises the network's share on today's lines from 44% to 62% (optimal transport) at some cost in
coverage, and keeping the network adds no new line length. Those runs predate the Census resident counts. The evaluation, the circularity it has to avoid and the recommendation
for each option are in [`analysis/transit-scaffold/REPORT.md`](https://github.com/brianckeegan/CityMorph/blob/main/analysis/transit-scaffold/REPORT.md).
