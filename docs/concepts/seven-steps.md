# The seven regional steps

City Morph's sprawl-repair plan follows the regional sector-mapping method in chapter 3 of
Galina Tachieva, *Sprawl Repair Manual* (Island Press, 2010). Each step is a function in
`web/src/sim/model.ts`, with each step's rules in a file of its own.

| Step (manual ch. 3) | In City Morph | Code |
|---|---|---|
| 1. Determine repair domains | Each 100 m cell is classed by land use and street connectivity. | `classifyDomains` |
| 2. Preservation and reservation areas | Weighted penalties from hazards and landscape features; view corridors cap height. | `penalties` |
| 3. Prioritize commercial nodes | Centers are chosen and ranked. | `chooseCenters` |
| 4. Prioritize transit | Walking distance to bus stops raises suitability; a transit network is designed for the plan. | `runSimulation`, `transport.ts` |
| 5. Identify repair targets | Transect zones T3 to T6 by walking distance to each center; capacity from zone standards; growth fills the most suitable cells first. | `assignZones`, `runSimulation` |
| 6. Transfer development rights | Managed retreat from flood, wildfire and nuisance land. | `managedRetreat` |
| 7. Assemble the sector map | Cells become SmartCode sectors. | `sectors` |

```{mermaid}
flowchart LR
  D[1 Domains] --> P[2 Penalties]
  P --> C[3 Centers]
  C --> Z[5a Transect zones]
  P --> R[6 Retreat]
  Z --> S[5b Capacity and suitability]
  R --> S
  S --> A[5c Allocate residents]
  A --> M[7 Sectors and metrics]
  A -.-> T[4 Transit network]
```

## 1. Repair domains

Exact rule: [Domain](../reference/model/rules.md#domain). As a decision tree: [What kind of land is this cell today?](../reference/model/decisions.md#what-kind-of-land-is-this-cell-today).

Cells outside the city limits (city share at or below one half) are ignored. For each city cell,
the first rule that applies sets the domain:

1. **Preserve**: open space plus water over 60% of the cell, or above the Blue Line with little floor area.
2. **Campus**: at least half civic or institutional land. It takes no new floor area.
3. **Industrial**: more than 40% industrial land.
4. **Commercial strips and parking**: commercial land plus parking over 35%, or mostly non-residential floor area.
5. **Vacant** (or **Preserve** if open space is above 30%): almost no buildings.
6. **Walkable (connected fabric)**: dense intersections (at least 55 per km2) and few dead ends.
7. **Cul-de-sac residential**: everything else.

Each domain has a repair potential that feeds suitability in step 5.

## 2. Preservation and reservation areas

Exact rules: [Land penalty](../reference/model/rules.md#land-penalty), [Land that takes no new building](../reference/model/rules.md#land-that-takes-no-new-building), [Natural by default](../reference/model/rules.md#natural-by-default). As a decision tree: [Which land takes no new building?](../reference/model/decisions.md#which-land-takes-no-new-building).

Each feature gets a **weight** (0 to 1: how strongly it repels development; 1 prohibits) and an
**offset or threshold**. The model multiplies what is left after each feature, so penalties compound:

$$
\text{keep} = \prod_f \bigl(1 - \operatorname{clamp}(w_f \cdot s)\; e_f\bigr), \qquad
\text{penalty} = 1 - \text{keep}
$$

where $w_f$ is the feature's weight, $s$ is the scenario's terrain sensitivity and $e_f$ is the cell's
exposure to the feature, from 0 to 1. The features are:

| Feature | Exposure $e_f$ | Offset or threshold |
|---|---|---|
| Floodplains (FEMA, or the terrain estimate) | Floodway and 100-year share, 0.45 of the 500-year share, plus 0.6 of the share within the offset of the 100-year zone | Offset from the 100-year zone (m) |
| Creeks and rivers | Share of the cell within the setback | Setback (m) |
| Lakes, reservoirs, wetlands | Share within the setback | Setback (m) |
| Steep slopes | Smooth step on mean and 90th-percentile slope | Slope threshold (degrees) |
| Hilltops and prominences | Smooth step on topographic position (TPI) | Height above the surroundings (m) |
| Wildfire | Share on exposed land, widened by the fire buffer | Exposure extent, buffer (m) |
| Nuisances | Share inside the buffers (airports, ports, landfills, wastewater, power, optional industry) and the aviation noise level | One buffer (m) with a kind picker, noise band (45, 50, 55, 60, 70 or 80 dB, or off) |
| Hospitals, fire and police stations | A softer nuisance: never barred, nobody moved | Hospital buffer (m) |
| Mitigated floodplain | Residual-risk share, weighted by the mitigation penalty | See [Hazards](hazards.md) |
| The Blue Line | Barred entirely above the elevation | Elevation (m) |

**View corridors** work differently: they cap height rather than reduce land. A cell under a
protected sightline from a public park may not rise above the cap (weight 1 is strict; lower weights
add up to eight stories of leeway). The pipeline finds the sightlines; see
[The pipeline](../architecture/pipeline.md).

**Natural by default.** Cells mostly in the regulatory floodway, and prominences above the
threshold, are zoned T1 natural (sector O-1) with no new growth. Existing homes stay. Each rule
has its own switch. School grounds and, in sprawl repair, existing parks take no new floor area.
**View parks** (in every plan) open the best vantage points on prominences to the public. The number is not a control; the scenarios
set it (Green weave 10, Park city 20, the rest 4).

## 3. Centers

Exact rules: [Score center sites](../reference/model/rules.md#score-center-sites), [Choose centers](../reference/model/rules.md#choose-centers). As a decision tree: [Where do centers go?](../reference/model/decisions.md#where-do-centers-go).

Three tiers of centers each get a real walking shed on the street network: regional **cores**,
**town centers** and **neighborhood centers**. One slider, **Number of centers**, sets how many; its top is the number of candidate centers the city's data holds, or 24 if it holds more (Boulder's data lists 18, and the
model places up to 17 of them). At Advanced, a
**Tier mix** (downtown-led, balanced or neighborhood-led) says how that number splits among the three kinds. The
three counts are still stored separately, so a scenario can set its own. Centers can be sited three
ways:

- **Existing activity**: clusters of shops, offices and services in OpenStreetMap, ranked by activity and
  downgraded if hazard-exposed. These are the pipeline's candidate centers, with walking distances
  precomputed by city2graph.
- **Terrain only**: flat, even ground well clear of creeks, lakes, floodplains and hilltops, using the Step 2
  setbacks. Cores stay 2.4 km apart, town centers 1.6 km, neighborhood centers 800 m. Distances are routed
  in the browser with Dijkstra over the walk graph (`siting.ts`, `network.ts`).
- **Blend** of the two.

Where a city has frequent transit today, **Favor frequent transit** (Advanced, sprawl repair, off by default) also
raises the score of sites near it (see [the scaffold](transit.md#todays-frequent-transit-as-a-scaffold)).

### Editing centers

A click on a center only **selects** it: the map flies there and a small popover gives its name, tier and homes per
acre, today and after the plan. Nothing is removed by a click, with a mouse, a finger or the keyboard. The Step 3 list
works the same way: a row selects its center.

Turn on **Edit centers on map** (Step 3, at every level, in all three plans) to change them:

- **Add.** Click open land (on a touch screen, press and hold). A marker shows the spot, snapped to the nearest buildable
  ground within 200 m, with a chooser (neighborhood, town or core) and **Add** or **Cancel**. In sprawl repair the added centers come on top of **Number of centers**, and a computed center too close to one gives way to it
(within 2.4 km if the computed center is a core, 1.6 km for a town center, 800 m for a neighborhood center). In a clean slate they join
the lattice, and a lattice center within half a lattice step gives way.
- **Options.** Click a center for **Move**, **Change tier**, **Make core** and **Remove...**. Remove asks
  first, except for a center you placed. The other centers keep their place and tier, no new one is added, and they take in
  the growth the removed center would have had. Dragging a center moves it.
- **Undo.** Every edit shows a toast with **Undo** for about 8 seconds, and Ctrl or Cmd+Z undoes the last edit while
  the mode is on. **Esc** or **Done** leaves the mode.

A removed center goes to the **Dropped** group under the list, where each one can be restored, or all at once. The
clean slate's civic core anchors the plan and cannot be removed or moved. A computed center that is moved becomes a
center you placed (the old one is dropped). Changing how centers are sited resets the dropped centers and tier
choices, because their ids belong to the siting; centers you placed stay. The edits are part of a shared link. In the
growth plan the centers are the seeds, and the edits go to the same hand-placed seeds as before (see
[Placing seeds](growth.md#placing-seeds)).

With no edits the results are exactly what they were before the mode existed.

## 4. Transit

Walking distance to a bus stop raises a cell's suitability (and so intensity along corridors). The
manual's 15 homes per acre threshold for frequent bus service is tracked for each center, within its
quarter-mile (400 m) walk shed. A transit network is then designed for the plan; see
[Transit](transit.md).

## 5. Repair targets

Exact rules: [Transect zones, repair](../reference/model/rules.md#transect-zones-repair), [Room for new floor area](../reference/model/rules.md#room-for-new-floor-area), [Rank the sites](../reference/model/rules.md#rank-the-sites), [Fill the best sites](../reference/model/rules.md#fill-the-best-sites). As decision trees: [Which transect zone does a cell get?](../reference/model/decisions.md#which-transect-zone-does-a-cell-get), [Where does new floor go?](../reference/model/decisions.md#where-does-new-floor-go).

**Transect zones.** Each cell's zone follows its walking distance to the nearest center, by tier:

```{include} ../reference/model/parts/rings.md
```

These distances are assumptions that follow the SmartCode's zones; they are not fitted to real cities.

A cell takes the highest zone any center gives it. Beyond every center's rings it is T3 (sub-urban).
Three further rules adjust that:

- Land zoned natural by default, and Preserve domains, are T1 natural. Cells with a penalty of 0.95 or more, school grounds and existing parks are T2 reserved.
- A cell within $220 \times$ **Transit emphasis** meters of a bus stop is at least T4, unless it is already
  walkable fabric (Step 4).
- A penalty above 0.6 caps the zone at T3; above 0.35, at T4. The 500-year floodplain does not count toward the 0.35: such land holds
  less, but flood rules do not regulate it and much of it lies behind levees, so it can still be an urban center.

**Zone standards** (gross figures over a whole 1 ha cell, including streets):

```{include} ../reference/model/parts/zones.md
```

They are assumptions too: no source gives these exact values.

**Capacity** is the new floor area a cell can take, after the intensity slider $k$ (0.3 to 1.3), the height limit (2 to 10 stories) and
every protection:

$$
\text{room} = \max\Bigl(0,\; \min\bigl(\text{FAR}\cdot k,\; \text{stories}\cdot\text{coverage}\cdot\text{net land}\bigr)\cdot \text{buildable}\cdot(1-\text{penalty})\cdot A - \text{existing}\Bigr)
$$

with $A$ the cell area, net land = 1 minus streets minus the green share (6% times **Green budget**),
and "stories" the least of the zone's, the height limit (Step 5) and any view cap (Step 2).

**Suitability** orders cells for growth:

```{include} ../reference/model/parts/suitability.md
```

where *access* is the best of $\text{tier weight} \times (1 - d/\text{reach})$ over the centers (distance $d$ in
walking meters; reach and tier weight are in the ring table above), *transit* is
$1 - d_\text{bus}/800$ (floored at 0) times the transit emphasis, *potential* is the domain's repair potential
plus 0.5 times the parking share plus street conversion, and *connectivity* is intersection density over 100.
The weights are judgments, not fitted to data. Repair potential is 1.0 for commercial strips, 0.75 industrial, 0.7 cul-de-sac residential,
0.35 walkable fabric and 0.3 vacant. Cells with room above 50 m2 and suitability above 0.05 are filled
in descending order until the target is met. New homes are 85 m2 gross with 2.1 people per household.
If capacity runs out, the app reports the shortfall and the limits that held back the most room: the
Step 2 protections, the height limit, view caps or intensity.

Instead of a target, **Build out the zoning** fills every cell with room to its planned intensity, sites with a low
suitability too, and reports the resulting population.

**Consolidation.** The slider under *New residents to welcome* moves people who already live in outlying,
low-density areas into the centers, on top of the new residents (0 to 50%, default off; sprawl repair only).
The sending areas are cells in the cul-de-sac residential domain (Step 1) that are still T3 sub-urban after the
rules above and lie outside the T4 walk shed of every center. The share applies to the residents retreat
(Step 6) leaves behind, so a cell that is both exposed and outlying loses each resident at most once. The movers'
homes come out, and the lots under them (the cell minus streets, open land, water and the part workplaces stand on, in proportion to the
share who leave) become open space. Workplaces and their jobs stay, and the cell takes no new homes. They join the placement goal next to the retreated
residents and are housed first, in the T4 walk sheds of the core and town centers, before any new resident. When those are
full, the rest go wherever homes fit, and the note under the sliders says how many the centers had room for. The
population is conserved: today's residents plus the new ones. The change map shows the cells they leave as it
shows retreat, striped red.

**Provocations (Intermediate and Advanced).** The three primary sliders (the target and the two under it) also run the other
way, below *None*, as clearly marked provocations that show what the opposite choices cost. They are not
recommendations, and the track, the label ("Provocation: ...") and the help say so. With each at 0, results are
unchanged.

- **A falling population.** *New residents to welcome* goes down to -25% of today's residents (build-to-target mode;
  sprawl repair, clean slate and growth). Sprawl repair removes the people, a cell at a time, from the land that
  suits residents least: first cells exposed to flood, wildfire or a nuisance (the more exposed, the earlier), then
  the least central (lowest access to a center), with cul-de-sac residential land ahead of walkable fabric. A cell
  is vacated whole before the next begins, so most of the loss reads as removed buildings (the red ghosts) rather
  than a thin loss everywhere, and the vacated lots become open space. Retreat and consolidation take their share
  first, so no one leaves twice, and no one is rehoused: the city ends at today's residents minus the target.
- **Dispersal to the edge.** *Move outlying residents to centers* goes down to -25%: that share of the residents
  in the T4 walk sheds of every center leaves, each of those cells losing that share of its homes. The centers still take new residents, but
  each cell has room for fewer, by the same share. They are housed in new
  low-density development (T3) outside every walk shed, on vacant land first, then on other T3 cells with room,
  the farthest from the city's center of population first. Only as many move as the edge has room for, so the
  population is conserved. Developed land and impervious cover rise, and the share of residents in a center's
  walk shed falls.
- **Into hazard zones.** See [Hazards](hazards.md#provocation-into-hazard-zones).

**Parking reform (Intermediate and Advanced; sprawl repair).** *Parking reform* (0 to 1, default 0) sets how much of
today's surface parking the plan may redevelop, and how far parking minimums are relaxed (Shoup 2005; Gabbe et
al. 2020). At 0 nothing changes: results are identical to a plan without it. Each cell's `parking` field is the
share of its area that is surface parking. At the setting *s*:

- **Land released.** *s* x 80% of each cell's parking share (the rest stays for access, accessible spaces and
  loading) is redeveloped. The split is fixed, not a second setting: in a cell that takes new homes, up to 70% of the
  released land is built on, no more than the new buildings cover, and the rest becomes green and stormwater land; in any other cell (it takes no homes, or
  the target is met before it is used) all of it becomes green. The green land adds to the green space and
  nearby-green measures and takes the same area off impervious cover. A fixed split keeps the control to one
  slider; the Green budget (above) is the place to tune the green share of new building.
- **Capacity.** The built part counts as buildable land (it adds to the share of the cell a building may cover), and
  the floor-area ratio rises by up to 15% where a quarter of the cell or more is parking, because the plan no longer
  has to provide a minimum number of spaces for each home. Capacity and the new floor area placed rise with *s*.
- **Suitability and the block-scale view.** The parking term in a cell's suitability (0.5 x its parking share) rises to
  0.75 at *s* = 1, and the redevelopment score that picks the best blocks (see
  [Building forms](building-forms.md)) weighs parking 50% more at *s* = 1, so the two agree.
- **Report and map.** The note under the slider gives the land area redeveloped, and how much was built on and how much
  became green land. On the change map, cells with at least 5% of their area recovered show in teal, striped where new
  floor area also goes there; the inspector gives the share.

This is a model of the land and a simple allowance, not a count of spaces: the data hold parking area, not stalls or
curb parking.

## 6. Transfer of development rights

See [Hazards, retreat and mitigation](hazards.md). Residents who move are rehoused first, in the T4
walk sheds of the core and town centers. Consolidation (Step 5) uses the same receiving areas and the same
change-map path. The top-level slider **Move people out of hazard zones** sets all three retreat shares at once;
the switches and shares in this step are its per-hazard overrides.

## 7. Sectors

Exact rule: [Sectors](../reference/model/rules.md#sectors). As a decision tree: [Which sector does a cell get?](../reference/model/decisions.md#which-sector-does-a-cell-get).

Cells become SmartCode sectors:

| Sector | Meaning |
|---|---|
| O-1 | Preserved open |
| O-2 | Reserved open (hazard land to become open, parks, detention basins, restored corridors) |
| G-1 | Restricted growth: no new building, outside the T4 to T6 zones or on penalized land (sprawl repair) |
| G-2 | Controlled growth: new building in T3 and T4, and T4 to T6 land with no new building (sprawl repair) |
| G-3 | Intended growth: new building in T5 and T6 |
| G-4 | Infill growth, inside the T5 ring of a core or town center (not neighborhood centers) |
| G-5 | Sprawl repair: commercial and cul-de-sac cells that take new floor area |
| SD | Special district: nuisance buffers, where jobs stay and homes are not added, and the airports and seaports a new city keeps |
| CI | Civic and institutional land: schools, universities, hospitals and civic buildings, kept as they are |

The rules are the same in all three plans, so a color means the same when you switch. G-1, G-5 and the school and hazard reserves of O-2 need
today's city, so only sprawl repair has them; in a new city, unbuilt land is O-1 or O-2.

### Civic and institutional land (CI)

After the SmartCode's *Civic Space* and *Civic Building* designations, schools, universities, hospitals and civic
or municipal buildings stay as they are in every plan. The data layer (`civic`, from OpenStreetMap) covers
education (`amenity=school`, `kindergarten`, `college`, `university`, `landuse=education`), health care
(`hospital`, `clinic`), and civic and municipal sites (`townhall`, `courthouse`, `library`, `fire_station`,
`police`, `post_office`, `community_centre`, `social_facility`, `office=government`, `building=civic`,
`government` and `public`, `landuse=institutional`), plus military land (`landuse=military`). A point mapped
without an outline gets a typical site (a school by its level, a hospital a 30 m radius, a clinic 20 m, other buildings 25 m).

- **Places of worship are not civic land.** They are private, often sit beside the large parking lots that
  sprawl repair reuses, and are mapped as points by the thousand. The model treats them as ordinary land.
- **Military land is civic land.** Bases are federal property that a city plan cannot clear or redevelop.
- A cell with **at least half** civic land (`CI_THRESHOLD`, 0.5) is sector CI. It takes no new floor area, and its
  buildings, residents and jobs are never removed: no retreat, consolidation, dispersal, decline, block replacement
  or parking recovery, whatever the plan and the settings. It also takes no detention basin.
- A **partly civic** cell exempts only its civic share: its capacity falls by that share, retreat and the
  other moves apply to the rest of its residents. In the zoomed-in view, where 5% or more of the cell is civic, buildings with a
  footprint of 400 m² or more stay and its block is not rebuilt as one large building; smaller buildings there can be
  replaced ([Building forms](building-forms.md#replacing-existing-buildings)).
- In a **clean slate or growth plan**, the new city is built around the civic land. Its residents and jobs stay and
  count toward the totals, so the new city houses the rest; the zoomed-in view keeps its buildings.
- Civic land no longer depends on the school protection weight (Step 2), which now governs existing parks and
  bundles without the layer.
- **Universities and colleges** used to be the *campus* repair domain, intensified like a commercial strip. They are
  now civic land: this lowers the new floor area and homes a plan can place in college towns (Ann Arbor, Chapel Hill,
  Cambridge and Berkeley most) and raises nothing. The *campus* domain on the Domains map is the civic land.

Bundles built before the layer have no `civic` field, and the model then works as it did.

How much it changes, for the twelve prebuilt cities at their default settings (the default plan adds about a quarter
to the population, which every city still fits) and at **build-out**, which fills every buildable cell:

| City | Civic cells | Residents kept on civic land | Default plan: new floor area | Build-out: homes | Build-out: jobs | Build-out: green space |
|---|---|---|---|---|---|---|
| Boulder | 479 | 10,448 | -0.5% | 183,360 to 174,961 (-4.6%) | -1.0% | +3.8% |
| Ann Arbor | 971 | 17,559 | -0.2% | 280,676 to 257,501 (-8.3%) | -3.2% | +3.6% |
| Cambridge | 247 | 21,437 | -2.9% | 89,090 to 84,363 (-5.3%) | -1.3% | -1.3% |
| Berkeley | 295 | 10,310 | -1.6% | 109,968 to 104,295 (-5.2%) | -2.6% | +3.5% |
| Madison | 1,037 | 15,208 | -0.3% | 610,941 to 598,408 (-2.1%) | -0.8% | +0.5% |
| Chapel Hill | 480 | 8,551 | -0.5% | 210,878 to 197,543 (-6.3%) | -5.7% | 0.0% |
| Pasadena | 263 | 1,825 | -0.3% | 202,212 to 198,799 (-1.7%) | -0.8% | -0.1% |
| Fort Collins | 700 | 7,217 | -0.7% | 387,616 to 372,064 (-4.0%) | -2.7% | -0.1% |
| Tempe | 570 | 9,233 | -0.4% | 240,591 to 232,147 (-3.5%) | -0.7% | +2.5% |
| Eugene | 450 | 6,153 | -0.6% | 348,504 to 343,715 (-1.4%) | -0.9% | +0.1% |
| New Haven | 419 | 8,606 | -0.5% | 163,803 to 156,406 (-4.5%) | -2.0% | +0.1% |
| Baton Rouge | 1,761 | 14,737 | -0.1% | 433,845 to 423,771 (-2.3%) | -0.2% | +5.0% |

Homes, jobs and green space are the plan's totals, before (the campus domain, as before this layer) and after. Green space
rises where build-out would otherwise have covered open civic land. Build-out
loses the most in college towns (Ann Arbor, Chapel Hill, Cambridge) where universities and hospitals fill whole cells.
