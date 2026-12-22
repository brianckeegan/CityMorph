# Manifest and bundle fields

The reference for what is inside a [data bundle](../architecture/data-bundle.md). Types are in `web/src/types.ts`
(`Manifest`, `FieldName`). A field marked *newer* is absent in bundles built before it was added; the app treats
absence as "no data".

## `manifest.json`

| Key | Meaning |
|---|---|
| `name`, `place`, `slug` | Display name, the geocoded place name, and the folder name |
| `crs` | The projected coordinate system of the extent (a UTM zone) |
| `extent` | `[xmin, ymin, xmax, ymax]` in that CRS (m). Local coordinates are relative to the south-west corner |
| `cellSize`, `nx`, `ny` | Model grid: cell size (m, default 100), columns, rows. `n = nx * ny` |
| `fields` | The names of the `cells.bin` arrays, in file order |
| `heightmap` | `{w, h, res, min, scale}`: samples, spacing (m), minimum elevation (m) and meters per step (0.1) |
| `centers` | Candidate activity centers: `{name, x, y, activity}`, ranked; row *k* of `center_dist.bin` belongs to center *k* |
| `blueLine` | Elevation (m) above which development is barred, or null |
| `backdropElevation`, `viewDirection`, `viewTargets`, `backdropName` | The protected mountain backdrop: its face elevation, the compass direction (`W`, `E`, `N`, `S`, or null), the number of target points and its name |
| `state`, `placeFips`, `msa` | Descriptive: state, Census place FIPS code, metro area |
| `census2020` | The 2020 Census count for the place, for reference |
| `residents` | Where today's residents come from (absent when they are estimated from buildings): `source` (`census2020`), `blocks` (Census blocks touching the extent), `fromBuildings` (the city total the building estimate gave) and `unplacedByFloor` (residents in the study area placed in cells with no residential floor area) |
| `buildingFill` | Present when gaps in OSM were filled from Overture: `{source, release, osmBuildings, added, datasets}` |
| `assumptions` | `m2PerResident` by building type, `m2PerJob` by type, `floorHeight` (3.3 m) and `baselineNote`, the footnote on where residents and jobs come from |
| `baseline` | `{population, jobs, buildings}`: the sum over city cells (city share above one half) |
| `hazards` | Metadata for the hazard layers: `floodEstimate` (method, thresholds), `fireZones` and `fireNote`, `noiseBands` and `noiseNote`, `nuisanceReach` (3,000 m cap on distances), `nuisances` and `quasiNuisances` (label, count, up to 20 names per kind) |
| `schools` | `{count, names}` of school grounds found |
| `civic` | `{threshold, categories}`: the civic-cell threshold (0.5), and the count and some names of the sites found, by category (absent in older bundles) |
| `transit` | Today's frequent transit (*newer*, #159): `{source, file, headwayMax, middayHours, amHours, feeds, skipped, routes, lengthKm, stops, byMode, attribution, note}`; `source` is `gtfs` or `osm` (the fallback), and each `feeds` entry has the agency, license, attribution, feed dates, the service day used and the route counts (absent in older bundles and live builds) |
| `amenities` | Totals of the everyday-amenity counts by kind: `grocery`, `pharmacy`, `clinic`, `library`, `food`, `culture` (*newer*) |
| `acs` | A note on the American Community Survey figures: vintage, tables, source, method and city totals (*newer*) |
| `walkGraph` | `{nodes, arcs, cls}`: the size of `walkgraph.bin`, and whether it carries street classes |
| `roadGraph` | `{nodes, arcs}`: the size of `roadgraph.bin`, the vehicle layer transit routes on (*newer*; absent in format 1 bundles) |
| `formatVersion` | The bundle format: absent or 1 without the vehicle layer, 2 with it (*newer*) |
| `streetNames` | The street names that `street` field ids index into |
| `gateways` | Regional destinations beyond the extent (see below) |
| `live` | Only on browser-built cities: `{unavailable: [...], note}` |
| `sources` | Source credits shown in the app |
| `built` | Build date (YYYY-MM-DD) |

### `gateways` (unused)

Each entry stands for a place beyond the extent: `{name, x, y, weight, kind, distanceKm, inside}`. `kind` is `place`,
`airport`, `university`, `station` or `park_ride`. `weight` is a gravity weight: people and jobs, divided by
$(1 + \text{distance}/10\ \text{km})^2$. The transit generators no longer read them (they serve the city; see [Transit networks](../concepts/transit.md)), but
the pipeline still writes them and the field may go.

## Cell fields (`cells.bin`)

All are `float32` per 100 m cell. Shares are 0 to 1 of the cell's area. Distances are meters, capped at 3,000 for
nuisances.

### Footprint and terrain

| Field | Meaning |
|---|---|
| `city` | Share of the cell inside the city limits (a cell is "in the city" above 0.5) |
| `elev` | Mean elevation (m) |
| `slope`, `slope_p90` | Mean and 90th-percentile slope (degrees) |
| `tpi` | Topographic position: height (m) above the surroundings within 400 m. High values are prominences |

### Water and flood

| Field | Meaning |
|---|---|
| `d_stream_min`, `d_stream_max` | Minimum and maximum distance (m) from points in the cell to a river or stream |
| `d_lake_min`, `d_lake_max` | The same for lakes, reservoirs, wetlands and open sea |
| `ditch` | Share covered by canals, ditches and drains |
| `water` | Share of open water |
| `flood_fw`, `flood_100`, `flood_500` | Shares in the FEMA regulatory floodway, 100-year and 500-year zones |
| `d_flood_min`, `d_flood_max` | Distance (m) to the 100-year zone |
| `fema_cov` | Share of the cell FEMA has mapped at all (*newer*) |
| `hand` | Mean height (m) above the nearest stream (*newer*) |
| `flood_est` | Share estimated as floodplain from terrain where FEMA is unmapped; the app adds it to `flood_100` when loading (*newer*) |

### Land use

| Field | Meaning |
|---|---|
| `open` | Open space: parks, nature reserves, golf courses, forest, meadow, cemeteries, protected areas (excluding water) |
| `park` | Parks, commons, gardens, playgrounds, recreation grounds |
| `parking` | Parking lots |
| `campus` | Universities, colleges, education and institutional land |
| `lu_res`, `lu_com`, `lu_ind`, `farm` | Residential, commercial and retail, industrial and railway, and farmland land use |

### Hazards and nuisances

| Field | Meaning |
|---|---|
| `fire_bp`, `fire_rps` | Wildfire Risk to Communities burn probability and risk to potential structures (relative indices) |
| `fire_direct`, `fire_wild` | Shares in the "direct exposure" and "wildfire transmission" zones |
| `noise_av` | Aviation noise: the lower bound (dB) of the cell's median band, 0 below 45 dB |
| `d_<kind>_min`, `d_<kind>_max` | Distance (m) to the nearest nuisance, for kind = `industry`, `airport`, `port`, `landfill`, `wastewater`, `power` |
| `d_<kind>_min`, `d_<kind>_max` (quasi) | The same for kind = `hospital`, `fire_station`, `police`, `helipad` (*newer*) |
| `facility` | Share under a hospital, fire station or police station (*newer*) |
| `school` | Share under school grounds (*newer*) |
| `civic` | Share that is civic and institutional land: education, health care, civic and municipal sites, military (*newer*, #135) |
| `civic_kind` | The category with the most land in the cell: 1 education, 2 health care, 3 civic and municipal, 4 military; 0 none (*newer*) |

A buffer of *b* meters covers the share $(b - d_\min)/(d_\max - d_\min)$ of the cell, clamped to 0 to 1 (`withinShare` in
`hazards.ts`).

### Buildings and population

| Field | Meaning |
|---|---|
| `bldg_cov` | Share covered by building footprints |
| `floor_res`, `floor_nonres` | Residential and non-residential floor area (m2) of buildings whose representative point is in the cell |
| `pop0` | Today's residents in the cell: 2020 Census block counts in preset bundles, else estimated from buildings |
| `jobs0` | Estimated jobs in the cell |
| `bldg_h` | Mean building height (m), weighted by footprint |

### Streets and access

| Field | Meaning |
|---|---|
| `int_density` | Intersections per km2 within about 400 m of the cell (street connectivity) |
| `deadend` | Share of intersections-and-dead-ends within that radius that are dead ends |
| `road` | Share covered by road surface (22 m arterials, 15 m collectors, 11 m local) |
| `d_bus` | Walking distance (m) to the nearest bus stop (up to 1,600 m; 65535 beyond) |
| `d_freq` | Walking distance (m) to the nearest stop of a route that runs every 20 minutes or better at midday today (up to 1,600 m; 65535 beyond) (*newer*, #159) |
| `freq_stops` | Number of such frequent stops in the cell (*newer*) |
| `poi` | Count of points of interest (shops, offices, services) |
| `am_grocery`, `am_pharmacy`, `am_clinic`, `am_library`, `am_food`, `am_culture` | Count of everyday amenities of each kind in the cell, for the 15-minute city (*newer*, #129) |
| `snap` | Distance (m) from the cell to its nearest walk-graph node (9999 if none within 250 m) |
| `street` | Index into `manifest.streetNames` of the nearest named street, or -1 |

### Demographics

| Field | Meaning |
|---|---|
| `acs_owner`, `acs_renter` | Owner- and renter-occupied households in the cell, from the American Community Survey (*newer*) |
| `acs_burden` | Renter households paying 30% or more of income on rent (*newer*) |
| `acs_detached` | Households in detached homes, estimated (*newer*) |
| `acs_income` | Median household income of the block group with most of the cell's residential floor area (*newer*) |

### Views

| Field | Meaning |
|---|---|
| `view_score` | Share of backdrop targets visible from the cell at eye height (0 when there is no backdrop) |
| `view_cap` | Maximum building height (m) allowed by protected sightlines from public park viewpoints; 999 where none |
