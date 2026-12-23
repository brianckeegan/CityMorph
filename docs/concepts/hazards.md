# Hazards, retreat and mitigation

Hazards enter the model three ways: as **Step 2 penalties** that keep new growth off exposed land (see
[the seven steps](seven-steps.md#2-preservation-and-reservation-areas)), as **Step 6 managed retreat** that moves
residents out of it, and as **flood mitigation** that shrinks the mapped floodplain. Code:
`web/src/sim/hazards.ts`, `moves.ts` (`managedRetreat`) and `mitigate.ts`. The data behind the layers is checked
in the [validation note](../reference/validation.md).

**The exact rules** are in the model specification: [Exposed land](../reference/model/rules.md#exposed-land), [Managed retreat](../reference/model/rules.md#managed-retreat), [Flood mitigation](../reference/model/rules.md#flood-mitigation). Decision trees: [Who leaves a cell, and where do they go?](../reference/model/decisions.md#who-leaves-a-cell-and-where-do-they-go). Fixed values: [Numbers](../reference/model/numbers.md#simhazardsts). This page explains the
reasons behind them.

## What counts as exposed

Exposure is a share of each 100 m cell, and homes are assumed spread evenly across it. A cell joins a retreat
once at least 15% of it is exposed (`RETREAT_MIN_EXPOSURE`).

| Hazard | Source | Extent options | Default |
|---|---|---|---|
| Flood | FEMA NFHL zones; where FEMA has not mapped, a terrain estimate | Floodway, 100-year or 500-year | Floodway |
| Wildfire | USFS Wildfire Risk to Communities | Transmission zone ("wildland"), or that plus directly exposed land; an optional buffer (default 400 m) widens it into neighboring built areas for the Step 2 penalty and one metric (retreat uses the extent without it) | Transmission zone |
| Nuisances | OSM land uses as distance fields | Buffer per kind: airports, ports, wastewater and power plants 300 m; landfills 500 m; industry off | See left |
| Aviation noise | DOT National Transportation Noise Map, 2020 aviation | Threshold, default 60 dB (24-hour average, LAeq) | 60 dB |
| Hospitals, fire and police stations | OSM | A softer, never-barred nuisance: hospital 150 m (helipad 300 m), fire station 100 m, police 75 m, Step 2 weight 0.3 | n/a |

How hard wildfire and nuisance land repels new homes is set by two sliders (from Intermediate), **Avoid wildfire land** and **Avoid nuisance land** (the Step 2 weights for those hazards, default 60%; Safe ground uses 100%). They act in all
three plans, whether or not a retreat switch is on.

Industrial land is not a nuisance by default, because retrofitting it is a core sprawl-repair move and OSM
does not tell light industry from heavy.

**Terrain flood estimate.** Where FEMA has not mapped (Zone D, or no polygon), land within 2.5 m of the nearest
OSM river or stream by elevation (height above nearest drainage, HAND) and within 300 m of it, never over water,
counts as 100-year land and is labeled as an estimate in the inspector, legend and map. It is a screening aid, not
a flood model: the "nearest" stream is the nearest by distance, not along the flow path, and channels missing
from OSM give no estimate.

## Managed retreat (Step 6)

Each hazard has a switch, a share of residents who move, and an extent. In each cell, each enabled hazard
relocates its share of the residents on its exposed land. A cell exposed to several loses
$1-\prod_h(1-s_h e_h)$ of its residents, split among the hazards in proportion.

- Residents who move are rehoused first, in the T4 walk sheds of the core and town centers (the receiving
  areas), through transfer of development rights.
- Exposed land takes no new homes while that hazard's retreat is on, whether or not anyone lives there today.
- Flood and fire land becomes open space where homes come out: their lots, not the streets, land that is open already, or workplaces, which stay
  with their jobs. A cell is shown as reserved open land (sector O-2) once at least half of its residents leave, or if nothing is built on it. Nuisance buffers become a special
  district (SD) that keeps its jobs but takes no new homes.
- Defaults: floodway retreat 25%; wildfire and nuisance retreat off.
- Aviation-noise retreat is counted together with nuisance retreat.

**One slider for all three.** At every level, including Beginner, **Move people out of hazard zones** (0 to 100%,
under *New residents to welcome* and *Move outlying residents to centers*; sprawl repair only) sets the same share for flood,
wildfire and nuisance retreat. It adds no setting: it writes `retreat.flood`, `retreat.fire` and `retreat.nuisance`
together, the way *Number of centers* writes the three tier counts. The extents behind it are the Step 6 settings
(floodway, wildfire transmission zone and the nuisance buffers and noise contour, at their defaults at Beginner),
and the help says so in plain words. The label shows how many residents move once the model has run. The per-hazard switches (from Intermediate) and shares (Advanced) stay as overrides: a share above 0 is what a switch
being on means, so they cannot disagree. When the three shares differ the slider reads **Custom, up to** the
largest, and moving it replaces all three with its value (none turns all three switches off, and switching a
hazard back on restores the share it last had). Today's default, floodway retreat at 25% alone, is therefore
shown as *Custom, up to 25%*; no default changed. In Boulder, 50% on all three moves about 1,400 residents
(1,100 from flood land, 350 from nuisance buffers) and 100% about 2,900; in Tempe, 50% moves about 1,700 and 100%
about 3,300, most of them from nuisance buffers.

[Consolidation](seven-steps.md#5-repair-targets) moves residents of outlying low-density cells into the same
receiving areas. Retreat comes first, and consolidation takes its share of whoever is left, so a resident moves
at most once. The Step 5 note reports the two counts apart ("N move out of hazard zones, M move from outlying
areas").

## Who retreats

Retreat moves people, and who they are matters. At Intermediate and Advanced, the metrics panel has a **Who retreats**
table for sprawl repair. For the residents each retreat moves (flood, wildfire and nuisance, and all of them together
when more than one moves anyone) it gives the share who rent, the share of renters paying 30% or more of their income
on rent (cost-burdened, the Census's measure) and the median household income with the middle half under it. The
result also carries the share living in a detached house (`acs_detached`), which the panel does not show. The same figures cover the residents left on exposed land, and the whole city sits at
the top of the table for comparison. It is a report: nothing in the model reads it, and every result is identical with
or without it.

The figures come from the American Community Survey 5-year estimates (2019 to 2023) for block groups, from the Census
keyless summary files (tenure B25003, rent as a share of income B25070, units in structure B25024, median household
income B19013). `python -m citymorph_pipeline.acs --all` adds them to the bundles as five cell fields (`acs_owner`,
`acs_renter`, `acs_burden`, `acs_detached`, `acs_income`):

- **Counts are spread by residential floor area.** A block group's households go to the 100 m cells it overlaps, in
  proportion to each cell's residential floor area (by land area where it has none in the map). A block group the map
  cuts through puts only the share of itself inside the map on the grid. Detached households are estimated from the
  block group's share of detached units, because the table counts units, not households.
- **Median income is not split.** Each cell takes the median of the block group with most of its residential floor
  area, and the table reports resident-weighted quartiles of those medians, so it is a median of medians.
- **Shares, not counts.** The table weights each cell's composition by the residents who move or stay, so the
  shares come from the ACS; the bundle's resident counts only set the weights.

These are estimates, and they are approximate twice over: each block-group figure carries an ACS margin of error that
is large for small block groups, and spreading it over cells assumes households live where the floor area is. A
group of a few hundred residents (a default flood retreat in a small city) rests on a handful of block groups, so read
its shares as a rough indication. The app never shows a demographic value for a single cell, and there is no map layer
for them. Bundles without the fields, and the clean slate and growth plans, show no table.

## Provocation: into hazard zones

At Intermediate and Advanced, **Move people out of hazard zones** also runs below *None*, to -100%, as a
provocation: a way to see what building where the manual says not to would do, not a recommendation.
Moving it below 0 sets `hazardInto` (0 to 1) and puts all three retreat shares at 0; turning any retreat share on
again sets `hazardInto` back to 0, so the two never run together. In sprawl repair, with `hazardInto` = *s*:

- The Step 2 weights for flood, wildfire and nuisance land shrink by a factor of 1 - *s*, and the natural-by-default
  floodway protection is lifted, so those cells can be zoned and built on. Hospitals, schools, parks, slopes,
  streams, views and the Blue Line keep their protections.
- Exposed land becomes more suitable for new homes by 0.6 *s* times its exposure (the largest of its flood,
  wildfire and nuisance shares), on top of the relaxed penalty, so the new residents you welcome fill it first.
  The slider moves new residents only: with no new residents to welcome, nothing moves.
- The exposure itself, and the metrics that count it, are unchanged: residents in the floodplain, on wildfire land
  and near nuisances rise as more people live there. The result reports `intoHazard`, the new residents on exposed
  land by hazard (a cell exposed to several splits its residents in proportion), and the note says "N residents
  moved into flood, wildfire and nuisance zones".

Population is conserved: today's residents plus the new ones.

Retreat, [consolidation](seven-steps.md#5-repair-targets) and the [provocations](seven-steps.md#5-repair-targets) that remove residents (a falling population, dispersal to the edge) are the only steps that move residents out, and this section is about the buildings they empty. The zoomed-in view also
replaces buildings that stand where new ones go, without moving anyone in the model (see [Building forms](building-forms.md#replacing-existing-buildings)). On the
Repaired view, a building that retreat or another move empties is flagged by the share of its cell's residents who leave: **removed** at 90%
or more, **partly vacated** below that, **kept** at zero. As the camera closes from about 1.9 mi to 1 mi (the flags
fade in smoothly between), removed buildings reappear as translucent striped red ghosts at their old height, partly
vacated ones turn light red, and new massings turn green, the same red and green as the change map. The stripes
keep the removed buildings readable without color. Today never shows the flags, and the legend lists them while
they show. Hovering a cell reports how many buildings it removes.

Only sprawl repair moves people, so only it shows the retreat shares. On a clean slate nobody is moved: a hazard's
retreat switch only decides whether homes are kept off that hazard's land (flood and wildfire land stays unbuilt; nuisance buffers
may still hold jobs), and the share behind it is ignored. The
growth plan ignores retreat altogether; there the hazards act only through the Step 2 penalties (the wildfire and
nuisance settings, and flood mitigation), so the panel shows those and hides the retreat switches and shares.

## Relocating a nuisance (provocation)

At Advanced, the Step 6 nuisance block asks *What if the facility itself left?* It has one switch for each of the
airport, landfills, wastewater plants and power plants (`relocate.airport`, `relocate.landfill`,
`relocate.wastewater`, `relocate.power`), all off by default. Ports are left out because a port cannot move away from
its water, and industry because it is land use, not one facility. Like [the provocations above](#provocation-into-hazard-zones),
it is a what-if, not a recommendation.

With a kind on, the model reads the city as if that facility were gone:

- Its buffer stops counting as nuisance exposure everywhere: the Step 2 penalty, Step 6 retreat and its flags, the
  *Move people out of hazard zones* slider, the clean slate and the metrics. In the code the kind's buffer is 0 in the settings the model reads.
  An airport takes its aviation noise contour with it. Other kinds keep their buffers. The *Today* column still has the
  facility, so the change shows.
- The facility's own footprint becomes ordinary developable land. In sprawl repair, grounds the bundle calls open
  space become bare land that can take new homes and no longer counts as green space; on a clean slate, an airport is no longer fixed regional
  infrastructure (the default keeps airports and seaports as unbuilt footprints), and the footprint and buffer are
  built on like the rest. In the growth plan, too, the grounds and the buffer can be built on.
- No center is added by rule. Freed airport land does not get one automatically; the usual center scoring decides,
  and the results say how many centers landed on freed land.

**Footprints.** The bundles hold no footprint polygons, only each cell's nearest and farthest distance to every kind
of facility (`d_<kind>_min`, `d_<kind>_max`). A cell whose minimum distance is 0 touches the facility, so those cells,
weighted by their city share, stand for the footprint. The real footprint is a little smaller, by the fringe of those
cells. Former buffer land is the rest of the cells at least 15% inside the buffer, as retreat counts them.

**Metrics** (a group that shows only while a kind is on, at Advanced): the land freed (the footprints and the buffer
land that is no longer a nuisance), the residents no longer exposed (today's residents inside the counted buffers and
the airport's noise contour, as retreat counts them), the jobs on the footprint cells (they would move with the
facility), and the centers placed on freed land. In Boulder, relocating the airport frees about 54 ha of grounds and
54 ha of buffer, and about 700 residents are no longer exposed, with about 420 jobs at the site.

The model does not place the new facility. It has to go somewhere else in the region, and moving it moves its burden
onto another community, often one with less say in the matter. The help text says so at every level. A landfill also
needs decades of monitoring before it can be built on, and a plant is expensive to rebuild, so the freed land is a ceiling, not a forecast.

## Flood mitigation

Mitigation is an alternative or complement to retreat: engineered measures change the mapped 100- and 500-year
floodplains so land can stay in use. The regulatory floodway never changes (building in it raises flood heights
elsewhere). Mitigated land is **residual risk**, not safe ground: the map draws it striped teal, the inspector
says "Mitigated: residual risk", and a Step 2-style penalty (default 0.25) still weighs on it. One measure is
used at a time. A *reduction* slider sets the share of the city's own floodplain the measure takes on; nothing is spent outside the city limits.
The setback from the 100-year zone moves with its new edge. At zero reduction every
result is unchanged.

| Measure | What it does |
|---|---|
| Channel improvements | Remove a share of both extents, nearest the channel first |
| Levees and floodwalls | Remove land from the 100-year extent only; the 500-year extent stays as mapped. The model can also treat the levee as failed (the mapped extents return for exposure, and the metrics count who is exposed again), but that setting is no longer in the panel: it showed in one metric only |
| Detention basins | Lower both extents like channel work but cost land: whole cells of unbuilt, unmapped land within about 2 km of the channel, area 0.3 times the floodplain removed. The reduction scales down if too little land fits. Basin land becomes open space |
| Fill | Raised ground takes 100-year cells out of the floodplain (the most populated first); fill displaces storage, so 15% of the filled footprint pushes the nearest 500-year cells into the 100-year extent. Fill volume is the footprint times 0.6 m |
| Stream restoration | Takes half the effect of channel work but gains greenway: unbuilt land within 300 m of the channel becomes open space |

A relative cost index (in points) and a retreat-versus-mitigation comparison table are reported. The shrunken
extents feed the penalties, retreat, the clean slate and the metrics alike. This screens by distance to the
creek (no flood depth), so it is not an engineering design.

## Seeing hazards

The map's "Hazards and nuisances" mode colors flood classes in blues (mitigated land in striped teal, land that fill pushes into the floodplain in striped orange), wildfire in a purple ramp (red is kept for removal), nuisance
buffers in ochre and aviation noise in striped ochre. Land under retreat is drawn solid; exposed land that
stays is faint. Hovering a cell lists its exposure to each hazard and why it retreated.
