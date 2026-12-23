# Live city builds

Without installing anything, **Load another US city...** in the header's city picker searches for a place and
builds it in a Web Worker (`web/src/live/`). A build takes a few minutes and works for a city up to about 20 km
across (Boulder's size).

## Sources

All sources answer browser requests with CORS headers:

| Data | Source |
|---|---|
| City limits, place search | Nominatim |
| Buildings, streets, land use, water, shops and offices, everyday amenities, bus stops, nuisance land uses | An Overpass mirror: the one that last answered first, else `overpass.openstreetmap.fr`, then `overpass.private.coffee`, then `overpass-api.de` and its `lz4` and `z` mirrors. A busy mirror backs off with jitter |
| Elevation, slope, topographic position, hillshaded basemap | AWS terrain tiles (terrarium) |
| Flood | FEMA National Flood Hazard Layer |

Each tile asks Overpass for buildings, land, shops and offices, services, bus stops and the everyday amenities in one
merged query, split apart at `out count` markers. The amenities are their own section (`queries.amenities`, one
`nwr` selector per OSM key), with the same kinds and tags as the pipeline's `amenities.py`; a test compares the two
lists. The derive step counts them into the six `am_*` fields per 100 m cell with the pipeline's rule (a feature counts
once, in the first kind it matches, in the cell holding its point or polygon center), so the 15-minute city overlay
reads real amenities in a live city, as it does in a prebuilt one. Shapes are asked for in two parts, ways and then relations: `out tags geom`
leaves out a relation's members, and with them the outline of every multipolygon. Civic and institutional land (schools, health care, town halls,
libraries, government offices, military land) comes with the services. If a mirror returns a complete merged answer in the wrong format, the build switches
to separate per-layer queries for the rest of the build. Truncated answers are retried.

## Pipeline

```{mermaid}
flowchart LR
  P[Place search] --> S[Download sources]
  S --> C[classify.ts: buildings, nuisances, centers]
  S --> R[raster.ts: fine raster to 100 m cells]
  C --> D[derive.ts: fields, walk graph, centers, layers]
  R --> D
  D --> B[bundle.ts: CityBundle]
  B --> I[(IndexedDB)]
```

Residents and jobs come from footprint times levels over floor area per person or job, as in the pipeline's `build` step.
The same tables apply: which tags count as homes, default levels, floor area per resident and job, FEMA flood classes and civic land. Tests compare each
with the pipeline's source, so the two cannot drift apart. The pipeline's Census step is not run, so residents stay an estimate. The walking
network, candidate centers, street names and blocks are derived from the OSM streets, with shortest paths run in
the browser in place of city2graph. The vehicle layer comes from the same streets (motorways and `foot=no` ways included, which the walk network leaves out), joined to the walking network by shared OSM node or within 15 m. Each TypeScript module mirrors its Python counterpart (`live/hydro.ts` is a port
of `pipeline/citymorph_pipeline/hydro.py`, and a test matches them on the same synthetic valley).

## Storage

The result is cached in IndexedDB (`live/store.ts`). Cached cities appear in the picker under "Built in this
browser", and the same window lists them with a Remove button. Open one directly with
`?city=live-r<OSM relation id>`. The database keeps its pre-rename name so cities built before the rename stay
cached.

## What a live city lacks

Compared with a prebuilt city (the `am_*` amenity counts are not on this list: a live city has them): wildfire risk and aviation noise (no CORS-friendly source), mountain view corridors and
the Blue Line (no backdrop is assumed), today's frequent transit (a browser cannot fetch the feeds), the American
Community Survey figures, Census resident counts and metro area, and a 20 m raster (the pipeline uses
10 m) for derived fields. The manifest's `live.unavailable` lists what is missing. Where FEMA has not mapped, the build
estimates the floodplain from the terrain exactly as the pipeline does. If FEMA cannot be reached the build still
succeeds with no FEMA zones, and the app says so.

## Tests

`web/tests/live.test.ts` covers the rasterization and derivation steps, the terrain flood estimate and both query
paths on synthetic input. The merged query passed a real-mirror check on Dec. 19, 2026 (#66):

- **Merged against per-layer.** Golden, CO, framed as `buildCity` frames it (4 tiles), was fetched through `overpass.openstreetmap.fr` both ways. The merged path (one `queries.tile` request plus one roads request per tile) took 10.1 s. The per-layer path (`queries[layer]` for each layer, plus roads, per tile) took 14.1 s. After removing duplicates, the two gave the same feature counts: 15,415 buildings, 12,029 roads, 5,883 land features, 506 POIs, 92 bus stops and 58 services.
- **Full build in the browser.** "Load another US city…" built Golden in 20 s with no retries and no page errors. The OpenStreetMap stage took about 12 s, with the progress text naming the mirror for each tile. Terrain took under 1 s and the FEMA flood zones (18 tiles) about 6 s. Earlier builds took 3-4 minutes.

The build was compared with a prebuilt bundle on Dec. 23, 2026 (#188): Boulder's extent, fetched and derived by the browser code, against the
committed bundle, inside the city limits. Land uses, parks, open land, water, ditches, civic land, amenities, FEMA zones, floor area and jobs were each
within 6% of the bundle's totals. Residents were 87% of the Census count, since the browser estimates them from buildings.

An earlier attempt the same day failed. `overpass-api.de` and its `lz4` and `z` mirrors answered HTTP 503 from the build environment, and `overpass.private.coffee` answered "open64: No such file or directory" to every query but buildings. The OSM France mirror now leads the rotation (#143).

Amenities were added to the live build on Dec. 19, 2026 (#146). Golden, CO built through the city picker in 19.7 s
(17.8 s before the change, a difference within the mirror's run-to-run variation) and counted 26 grocery, 1 pharmacy,
12 clinic, 2 library, 162 food and 8 culture features. With the overlay off, the share of residents with all six
functions within 15 minutes of walking today went from 0 (no health care destination at all under the proxies) to
0.25; with the overlay on, the plan's share went from 0.71 to 0.76.
