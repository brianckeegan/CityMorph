# CivicMorph

[![CI](https://github.com/brianckeegan/CivicMorph/actions/workflows/ci.yml/badge.svg)](https://github.com/brianckeegan/CivicMorph/actions/workflows/ci.yml)

**An interactive, regional-scale sprawl-repair simulator built on three.js.**
**Try it: [www.brianckeegan.com/CivicMorph](https://www.brianckeegan.com/CivicMorph/)**

CivicMorph takes a real mid-sized city (Boulder, Colorado by default) and asks: *if we
welcomed tens of thousands more neighbors, where should they live?* It follows the
regional sector-mapping method of Galina Tachieva's *Sprawl Repair Manual* (Island Press,
2010): growth is drawn into walkable centers, while floodplains, creeks, lakes, steep
slopes, hilltops and mountain views are protected. You set the priorities with sliders
and watch the city reorganize in 3D, with live metrics.

![CivicMorph showing where growth goes in Boulder](docs/screenshot.jpg)

## Ten prebuilt cities

Boulder is the default. Nine peers come from the similar-to-Boulder cohort in
[charting-boulder](https://github.com/brianckeegan/charting-boulder/blob/main/2025-06%20Population/similar-boulder.json),
chosen to vary in landform and sprawl pattern. Pick one from the header, or open
`?city=<slug>`.

| City | Slug | Landform | Protected backdrop | OSM estimate | 2020 Census |
|---|---|---|---|---|---|
| Boulder, CO | `boulder` | Mountain front, creeks, Blue Line | Flatirons (west) | 113,684 | 108,250 |
| Ann Arbor, MI | `ann-arbor` | Huron River valley | none | 132,479 | 123,851 |
| Cambridge, MA | `cambridge` | Charles River, dense and small | none | 123,160 | 118,403 |
| Berkeley, CA | `berkeley` | Bay shore to hills | Berkeley Hills (east) | 93,587 | 124,321 |
| Madison, WI | `madison` | Isthmus between lakes | none | 298,115 | 269,840 |
| Durham, NC | `durham` | Piedmont creeks, dispersed growth | none | 257,495 | 283,506 |
| Pasadena, CA | `pasadena` | Foothills and Arroyo Seco | San Gabriel Mountains (north) | 187,669 | 138,699 |
| Fort Collins, CO | `fort-collins` | Foothills, Poudre floodplain | Horsetooth foothills (west) | 169,695 | 169,810 |
| Tempe, AZ | `tempe` | Desert flats, Salt River | none | 218,547 | 180,587 |
| Eugene, OR | `eugene` | Willamette valley, buttes | Spencer Butte & South Hills (south) | 226,888 | 176,654 |

The model's baseline is always the OSM estimate, which uses Boulder-calibrated floor
area per resident. Census counts are shown in the app for reference. Six cities fall
within 10% of the Census count. Berkeley is 25% low, and Pasadena, Eugene and Tempe are
21-35% high, where homes are larger per resident than in Boulder. The default growth
target is about a quarter of each city's estimated population.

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
  public view parks on the best vantage points · wildfire (the wildland vegetation
  near homes) · nuisances: airports and their noise, ports, landfills, wastewater and
  power plants.
- **Retreat from hazards.** Step 6 moves a share of the residents on flood, wildfire and
  nuisance land to the core and town centers (managed retreat, through transfer of
  development rights). Floodway and wildland become open space; land near nuisances keeps
  its jobs as a special district but takes no new homes. Floodway retreat starts at 25%;
  wildfire and nuisance retreat start off.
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

If the first plan cannot house everyone, the clean slate adapts before it gives up. It adds
infill neighborhoods on pockets of buildable land the lattice skipped. Then it raises
planned intensity in steps, at centers and along transit first and at the suburban edge
last, always within each zone's height and coverage standards. The app says when it did
either. If even that falls short, it says what binds and what to change.

For Boulder at +30,000 residents, this houses about 144,000 people and today's
~125,000 jobs on about 2,300 ha of developed land, against about 4,350 ha today. 99% of
residents are within 400 m of green space, 73% are within a 5-minute walk of a center, and
34 of 38 centers reach the manual's 15 homes/acre transit threshold.

## The model: seven regional steps

| Step (manual ch. 3) | In CivicMorph |
|---|---|
| 1. Determine repair domains | Each 100 m cell is classed by land use and street connectivity: connected fabric, cul-de-sac residential, commercial strips & parking, campus, industrial, open space. |
| 2. Preservation & reservation areas | Weighted penalties from FEMA flood zones, creek/lake setbacks, slope, prominence, wildfire exposure, nuisance buffers and the Blue Line; view corridors cap height. Floodways and prominences are T1 natural by default. |
| 3. Prioritize commercial nodes | Clusters of shops, offices and services are ranked (downgraded if hazard-exposed) and assigned tiers. Alternatively, centers are sited by landform alone (or a blend) and routed in the browser. |
| 4. Prioritize transit | Walking distance to bus stops raises intensity along corridors; the manual's 15 homes/acre bus threshold is tracked per center. |
| 5. Identify repair targets | Transect zones T3-T6 are set by walking distance to each center; capacity comes from zone standards (FAR, stories, coverage) minus penalties; growth fills the most suitable cells first. |
| 6. Transfer development rights | Managed retreat: a share of the residents on flood, wildfire and nuisance land moves to the walk sheds of the core and town centers first. Exposed land takes no new homes. Flood and fire land becomes open space (O-2); nuisance buffers become a special district (SD) that keeps its jobs. |
| 7. Assemble the sector map | Cells become SmartCode sectors O-1, O-2, G-1 ... G-4, the G-5 sprawl-repair sector, and SD special districts around nuisances. |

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
  USFS WRC     Wildfire Risk to Communities: burn probability, risk to potential
               structures, and direct-exposure / wildfire-transmission zones (30 m)
  DOT noise    National Transportation Noise Map, 2020 aviation layer, decoded from
               its rendered tiles into 45-90 dB bands
  nuisances    OSM industrial land, airports (600 m+ of runway), ports, landfills,
               wastewater plants and power plants (not solar, wind or hydro), as
               distance fields so any buffer can be applied in the browser
web/        Vite + TypeScript + three.js app; the model runs in the browser
  public/data/<city>/    ten prebuilt bundles (14-44 MB each, about a third of that gzipped)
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
for the pipeline. Every push to `main` publishes the app, with the ten prebuilt cities,
to GitHub Pages (`.github/workflows/pages.yml`).

## Build another city

```bash
pip install -e pipeline
```

Rebuild one of the ten prebuilt cities (raw downloads are cached in `.cache/`):

```bash
civicmorph-build --city pasadena
```

Build any other place:

```bash
civicmorph-build --place "Ithaca, New York, USA" --slug ithaca --view W
```

Each build also rewrites `web/public/data/cities.json`, which feeds the city picker; open
the app with `?city=ithaca` or pick it there. Useful options:
- `--view W|E|N|S`: direction of a mountain backdrop whose views are protected. Its face
  elevation is found from the terrain, or set it with `--backdrop <m>`.
- `--blue-line <m>`: an elevation above which development is barred.
- `--margin W S E N`: extent around the city limits, in meters.

If an Overpass server is busy or resets the connection, the pipeline moves to the next
mirror. FEMA flood zones are fetched in tiles, with retries. The pipeline's own tests run
from the repository root with `PYTHONPATH=pipeline pytest pipeline`.

## Assumptions and limits

- Today's population and jobs are **estimated from OSM footprints and levels**
  (110 m² per resident in detached homes, 48 m² in attached homes, 28 m² in dorms; job
  densities by building type). This gives about 114,000 residents for Boulder, against
  about 108,000 in the 2020 Census. The city table above shows how far each other city's
  estimate is from its Census count.
- New homes are 85 m² gross with 2.1 people per household.
- FEMA flood mapping is used where it exists. A DEM-derived fallback is not built yet.
- Exposure is a share of each 100 m cell, and homes are assumed spread evenly across it.
  A cell joins a retreat once 15% of it is exposed.
- Wildfire exposure defaults to the Wildfire Risk to Communities *transmission zone*:
  wildland vegetation that carries fire to homes. Switching to *exposed* also counts land
  directly exposed to it, which takes in Boulder's foothill neighborhoods. Its values are
  relative indices, because the public image service rescales the published rasters for
  display.
- Default nuisance buffers: airports, ports, wastewater and power plants 300 m; landfills
  500 m; land at 60 dB or more of aviation noise. Industrial land is not a nuisance by
  default, because retrofitting it is a core sprawl-repair move and OSM does not tell
  light industry from heavy. Aviation noise is a 24-hour average (LAeq), not the
  day-night level (DNL) the FAA uses for its 65 dB guideline.
- The controls for exposure extents, buffers and the hazard map are still to come
  ([#18](https://github.com/brianckeegan/CivicMorph/issues/18)); so is retreat on a clean
  slate ([#17](https://github.com/brianckeegan/CivicMorph/issues/17)).
- New building massings are illustrative. The metrics come from the cell model, not
  from the boxes.
- Regional prisms are drawn 3× taller than life so changes read from afar.
- The clean slate's walking distances follow its own idealized grid (straight-line
  distance plus a 15% detour, around water and steep ground), not today's street network.

## Data and credits

OpenStreetMap contributors (ODbL), USGS 3D Elevation Program, FEMA National Flood
Hazard Layer, USDA Forest Service Wildfire Risk to Communities (Scott, Dillon, Jaffe et
al.), U.S. DOT National Transportation Noise Map, [OSMnx](https://osmnx.com), [city2graph](https://city2graph.net),
[momepy](https://docs.momepy.org), [three.js](https://threejs.org). Method after
G. Tachieva, *Sprawl Repair Manual* (Island Press, 2010).
