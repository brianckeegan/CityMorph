# Live city builds

Without installing anything, **Load another US city...** in the header's city picker searches for a place and
builds it in a Web Worker (`web/src/live/`). A build takes a few minutes and works for a city up to about 20 km
across (Boulder's size).

## Sources

All sources answer browser requests with CORS headers:

| Data | Source |
|---|---|
| City limits, place search | Nominatim |
| Buildings, streets, land use, water, shops and offices, bus stops, nuisance land uses | An Overpass mirror: the one that last answered first, else `overpass.openstreetmap.fr`, then `overpass.private.coffee`, then `overpass-api.de` and its `lz4` and `z` mirrors. A busy mirror backs off with jitter |
| Elevation, slope, topographic position, hillshaded basemap | AWS terrain tiles (terrarium) |
| Flood | FEMA National Flood Hazard Layer |

Each tile asks Overpass for buildings, land, shops and offices, services and bus stops in one merged query, split
apart at `out count` markers. If a mirror returns a complete merged answer in the wrong format, the build switches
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

Residents and jobs come from footprint times levels over floor area per person, as in the pipeline. The walking
network, candidate centers, street names and blocks are derived from the OSM streets, with shortest paths run in
the browser in place of city2graph. The vehicle layer comes from the same streets (motorways and `foot=no` ways included, which the walk network leaves out), joined to the walking network by shared OSM node or within 15 m. Each TypeScript module mirrors its Python counterpart (`live/hydro.ts` is a port
of `pipeline/citymorph_pipeline/hydro.py`, and a test matches them on the same synthetic valley).

## Storage

The result is cached in IndexedDB (`live/store.ts`). Cached cities appear in the picker under "Built in this
browser", and the same window lists them with a Remove button. Open one directly with
`?city=live-r<OSM relation id>`. The database keeps its pre-rename name so cities built before the rename stay
cached.

## What a live city lacks

Compared with a prebuilt city: wildfire risk and aviation noise (no CORS-friendly source), mountain view corridors and
the Blue Line (no backdrop is assumed), the Census calibration and metro area, and a 20 m raster (the pipeline uses
10 m) for derived fields. The manifest's `live.unavailable` lists what is missing. Where FEMA has not mapped, the build
estimates the floodplain from the terrain exactly as the pipeline does. If FEMA cannot be reached the build still
succeeds with no FEMA zones, and the app says so.

## Tests

`web/tests/live.test.ts` covers the rasterization and derivation steps, the terrain flood estimate and both query
paths on synthetic input. A real-mirror check is not yet passed:

Last attempt: on Dec. 19, 2026, a ~1 km box in Golden, CO was sent to the mirrors from the build environment. `overpass-api.de` and its `lz4`/`z` mirrors answered HTTP 503 (blocked from there). `overpass.private.coffee` requires a descriptive `User-Agent` (it answered HTTP 429 without one, which a browser sets itself). With one, it answered the buildings query (509 elements in about 1.7 s) but the merged, land, POI, services and bus queries failed with "open64: No such file or directory" (a broken backend, as on the day the merged query was written). So the merged and per-layer counts could not be compared, the merged query's format was not confirmed against a real mirror, and no timing against the earlier 3-4 minute builds was taken. Rerun this check once a mirror is healthy.
