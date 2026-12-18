# CivicMorph

**An interactive, regional-scale sprawl-repair simulator built on three.js.**

CivicMorph takes a real mid-sized city (Boulder, Colorado by default) and asks: *if we
welcomed tens of thousands more neighbors, where should they live?* It follows the
regional sector-mapping method of Galina Tachieva's *Sprawl Repair Manual* (Island Press,
2010): growth is drawn into walkable centers, while floodplains, creeks, lakes, steep
slopes, hilltops and mountain views are protected. You set the priorities with sliders
and watch the city reorganize in 3D, with live metrics.

![CivicMorph showing where growth goes in Boulder](docs/screenshot.jpg)

## What you can do

- **Pick a plan.** *Sprawl repair* (the default) retrofits today's city as mapped in
  OpenStreetMap. *Clean slate* ignores every building, street, land use and bus stop and
  lays out a new city on the same landform, for today's residents and jobs plus the growth
  target (see [Clean slate](#clean-slate) below). Toggle *Today* to compare either plan
  with the real city.
- **Set a growth target.** "+30,000 residents" is placed on the most suitable land first
  until the target is met (or capacity runs out, which the app tells you).
- **Protect the landscape.** Every feature has a *weight* (how strongly it repels
  development; 1 = prohibit) and an *offset* or threshold:
  FEMA floodplains (offset from the 100-yr zone) · creeks (riparian setback) · lakes,
  reservoirs & wetlands (shoreline setback) · steep slopes (degree threshold) ·
  hilltops & prominences (height above the surrounding 800 m) · Flatirons view
  corridors (height caps under sightlines from public parks) · Boulder's Blue Line ·
  public view parks on the best vantage points.
- **Choose centers.** Regional urban cores, town centers and neighborhood centers each
  get a real walking shed on the street network. Site them three ways:
  *existing activity* (clusters of shops, offices and services in OpenStreetMap),
  *terrain only* (flat, even ground well clear of creeks, lakes, floodplains and knolls,
  using your Step 2 setbacks; cores stay 2.4 km apart, town centers 1.6 km, neighborhood
  centers 800 m), or a *blend* of the two. Click a center to drop it.
- **Compare profiles.** The four original CivicMorph profiles (courtyard city, transit
  corridors, bike supergrid, green weave) are slider presets.
- **Read the results.** Population, homes, jobs, green space (total, per resident, within
  a 5-minute walk), share of residents within a 5-minute walk of a center or near a bus
  stop, centers reaching the manual's 15 homes/acre transit threshold, residents in the
  100-year floodplain, new floor area inside setbacks, view-corridor conflicts,
  impervious cover.
- **Zoom in.** Far out, each hectare is a prism. Below ~4 km the view switches to the
  real building footprints plus illustrative new liner buildings on actual blocks.
  Hover any spot for a cell-by-cell explanation.

## Clean slate

The clean slate asks what the manual's principles would build if nothing were there yet.
It keeps only the landform and its hazards, and it uses the same Step 2 sliders:

- **Land.** Anything above the Blue Line or in the floodway, any cell more than 60%
  penalized, and open water is never built. It becomes greenway and natural land.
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

For Boulder at +30,000 residents, this houses about 144,000 people and today's
~124,000 jobs on about 2,600 ha of developed land, against about 4,350 ha today. Every
resident is within 400 m of green space, 61% are within a 5-minute walk of a center, and
46 of 49 centers reach the manual's 15 homes/acre transit threshold.

## The model: seven regional steps

| Step (manual ch. 3) | In CivicMorph |
|---|---|
| 1. Determine repair domains | Each 100 m cell is classed by land use and street connectivity: connected fabric, cul-de-sac residential, commercial strips & parking, campus, industrial, open space. |
| 2. Preservation & reservation areas | Weighted penalties from FEMA flood zones, creek/lake setbacks, slope, prominence, the Blue Line; view corridors cap height. |
| 3. Prioritize commercial nodes | Clusters of shops, offices and services are ranked (downgraded if hazard-exposed) and assigned tiers. Alternatively, centers are sited by landform alone (or a blend) and routed in the browser. |
| 4. Prioritize transit | Walking distance to bus stops raises intensity along corridors; the manual's 15 homes/acre bus threshold is tracked per center. |
| 5. Identify repair targets | Transect zones T3-T6 are set by walking distance to each center; capacity comes from zone standards (FAR, stories, coverage) minus penalties; growth fills the most suitable cells first. |
| 6. Transfer development rights | A share of floodway residents is relocated to the centers; their land becomes greenway. |
| 7. Assemble the sector map | Cells become SmartCode sectors O-1, O-2, G-1 ... G-4 and the G-5 sprawl-repair sector. |

The model is plain TypeScript over typed arrays (`web/src/sim/model.ts`; the clean slate
is `web/src/sim/cleanSlate.ts`). It runs in a
Web Worker in about 10-100 ms, so sliders update the city as you drag.

## Architecture

```
pipeline/   Python: fetch + analyze -> compact per-city data bundle
  OSMnx        boundary, buildings, land use, water, POIs, bus stops, walk & drive graphs
  city2graph   network_cost_matrix: walking meters from every candidate center to
               every cell, and from every cell to the nearest bus stop
  walk graph   the pedestrian network itself (~1.3 MB, CSR) so the browser can route
               from any terrain-sited center with Dijkstra in the worker
  momepy       street-enclosed blocks for block-scale massing
  USGS 3DEP    10 m DEM -> slope, topographic position (prominence), hillshade,
               Flatirons view sightlines and per-cell view quality
  FEMA NFHL    floodway / 100-yr / 500-yr hazard zones
web/        Vite + TypeScript + three.js app; the model runs in the browser
  public/data/boulder/   prebuilt Boulder bundle (~14 MB)
```

## Run it

```bash
cd web
npm install
npm run dev
```

Then open the printed URL. `npm test` runs the model tests, and `npm run build` makes a
static site in `web/dist` that you can host anywhere (for example, GitHub Pages).

## Build another city

```bash
pip install -e pipeline
```

```bash
civicmorph-build --place "Fort Collins, Colorado, USA" --slug fort-collins --out web/public/data
```

Then open the app with `?city=fort-collins`. Useful options: `--blue-line <m>` (an
elevation above which development is barred), `--backdrop <m>` (elevation of the
mountain face whose views are protected), `--margin W S E N` (extent around the city
limits, in meters). Raw downloads are cached in `.cache/`. If the public Overpass server
is busy, the pipeline tries mirrors.

## Assumptions and limits

- Today's population and jobs are **estimated from OSM footprints and levels**
  (110 m² per resident in detached homes, 48 m² in attached homes, 28 m² in dorms; job
  densities by building type). This gives about 114,000 residents for Boulder, against
  about 108,000 in the 2020 Census.
- New homes are 85 m² gross with 2.1 people per household.
- FEMA flood mapping is used where it exists. A DEM-derived fallback is not built yet.
- New building massings are illustrative. The metrics come from the cell model, not
  from the boxes.
- Regional prisms are drawn 3× taller than life so changes read from afar.
- The clean slate's walking distances follow its own idealized grid (straight-line
  distance plus a 15% detour, around water and steep ground), not today's street network.

## Data and credits

OpenStreetMap contributors (ODbL), USGS 3D Elevation Program, FEMA National Flood
Hazard Layer, [OSMnx](https://osmnx.com), [city2graph](https://city2graph.net),
[momepy](https://docs.momepy.org), [three.js](https://threejs.org). Method after
G. Tachieva, *Sprawl Repair Manual* (Island Press, 2010).
