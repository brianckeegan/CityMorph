# Transit networks

```{admonition} Regional reach is being removed
:class: warning

The current code also reaches beyond the city limits (the *regional reach* setting and the *gateways* in
the data bundle). Issue [#75](https://github.com/brianckeegan/CityMorph/issues/75) removes that and
focuses the networks on city connections that need not obey city boundaries. This page covers the
parts that stay, and only notes the regional parts. It will be updated when #75 lands. Code:
`web/src/sim/transport.ts`.
```

Each time the model runs, the worker designs a transit network for the new plan: where people live and
work once growth, retreat and the clean slate's new neighborhoods are in place. Three generators each
build one; the map draws the active one (lines in the method's color, wider where they carry more, plus
stops) and the metrics panel compares all three. Changing a network setting rebuilds only the network, not
the plan. Building one takes about 100 to 500 ms in the worker.

## The three generators

| Method | How it works | Settings |
|---|---|---|
| **Four-step model** | The conventional travel-demand approach. Trips between about 150 zones follow a production-constrained gravity model, $T_{ij} \propto R_i J_j\, d_{ij}^{-\gamma}$ (residents $R$, jobs $J$), assigned all-or-nothing to shortest paths. Lines grow from the busiest link onto the busiest adjoining link until the budget is spent. | Distance decay $\gamma$; line budget (km) |
| **Slime mold** (after Kay et al. 2022) | Each attractor is joined to its $p$ nearest attractors by the shortest walk on the street mesh (today's streets for a repaired city, the planned grid for a clean slate). In a repaired city the lines route on the **vehicle layer** (today's arterials, collectors and motorways from the drive graph, which stays one network; arterials and motorways at their length, collectors times 1.2). Bundles without the layer route on the walk graph's roads (local streets times 4, footpaths closed). A minimum spanning tree links any islands. Links many pairs share carry the most. | Neighbors joined $p$; attractors (centers, or population peaks at least 1.2 km apart) |
| **Optimal transport** (after Leite and De Bacco 2024) | Discrete dynamic Monge-Kantorovich dynamics on a grid whose links cost more on steep, wet or hazardous ground: $L(\mu)u=f$, $F_e=(\mu_e/\ell_e)(u_a-u_b)$, $\dot\mu_e=\lvert F_e\rvert^{\beta}-\mu_e$. The network is the links left with at least 1% of the peak conductivity and flow. At $\beta=1$ trips take direct lines; toward 2 they consolidate onto branching trunks. | Economy of scale $\beta$; trips from (the other centers, or every home) |

## Topology

All three share a **topology** setting from 0 (**via the core**: hub and spoke, and town-to-town trips
transfer downtown) to 1 (**hub to hub**: a wheel, with a ring linking the town centers plus spokes to the
core). Each method honors it its own way: the four-step model sends that share of trips directly and the rest
through the core; the slime mold adds ring and nearest-neighbor links, shortest first; optimal transport adds
trips to every hub (core and towns, up to eight), one commodity per hub, after Lonardi et al. (2021). On the
map, crosstown links are drawn in a lighter shade.

## Routing on today's roads

In a repaired city, lines follow the roads buses would take. They route on the **vehicle layer**
([`roadgraph.bin`](../architecture/data-bundle.md)), the arterials and collectors of the drive graph plus
motorways, not on the pedestrian network. The walk graph drops motorways, trunk roads and ways tagged
`foot=no` or `access=private`, so its roads are in pieces (in Cambridge, 72% of the arterial and collector length
is missing from it) and a line routed there broke into straight segments across blocks. The layer is one
connected network, so lines follow arterials end to end. Walking distances and sheds still use the pedestrian
graph. The grid methods' corridors are laid onto the layer; the slime mold runs on it directly. A grid node with no
thoroughfare within 400 m (open land, a river edge) snaps to the nearest road within 1 km, and a segment that a
river or motorway forces a long way round takes the detour, so no corridor is drawn through open land. Where no
road route exists at all (a node more than 1 km from any road), a straight link still joins the pieces, and the
network records how many segments fell back (`TransitNetwork.fallbacks`, split into `unsnapped` and `unrouted`);
at default settings none of the twelve cities falls back. Bundles without the layer keep routing on the walk graph's road arcs.

**Stops** sit only where the layer meets the walk graph (a node with a `walkNode`), so every stop is on a street
pedestrians can reach. Motorways carry lines but get no stops except at interchanges, where a ramp meets a
thoroughfare.

## Stops and metrics

All three share stops (at every end and junction, then about every 500 m) and metrics: line length; stops;
residents within 400 m of a stop; the mean door-to-door time between the main centers (walk to the line, ride
at 22 km/h, walk off, or walk the whole way when that is quicker); crosstown time between hubs more than
1.5 km from the core; the share of crosstown trips whose ride passes within 1 km of the core; Kay et al.'s
vulnerability (the mean rise in center-to-center time when one link is cut); the Gini coefficient of line
loads; and the share of branch points.

## What the networks are, and are not

The networks are sketches for comparing methods, not service plans. Trips are estimated from where people live
and work, not from survey data. There are no frequencies, transfers or capacity limits, and the regional grid
has at most 1,600 nodes (300 to 600 m apart). The access, density and corridor effects of
[Step 4](seven-steps.md#4-transit) on the plan still come from today's bus stops (repair) or the clean
slate's own corridors.

## Regional reach (being removed)

Today, a **regional reach** setting from 0 to 1 scales how much homes and jobs beyond the city limits count,
lines may cross the limits, and **gateways** (nearby towns, airports, universities and stations the pipeline
finds within about 40 km) act as external destinations. The manifest still lists them (see
[Manifest fields](../reference/manifest.md)). This is the part #75 removes.

## References

Kay, Mattacchione, Katrycz and Hatton, "Stepwise slime mould growth as a template for urban design,"
*Scientific Reports* 12:1322 (2022). Leite and De Bacco, "Similarity and economy of scale in urban
transportation networks and optimal transport-based infrastructures," *Nature Communications* 15:7981
(2024). Lonardi, Facca, Putti and De Bacco, "Designing optimal networks for multicommodity transport
problem," *Physical Review Research* 3:043010 (2021).
