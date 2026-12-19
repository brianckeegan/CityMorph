# The data bundle format

A city is a folder `web/public/data/<slug>/` of eight files, written by the
[pipeline](pipeline.md) (or by a [live build](live-builds.md)) and read by `web/src/data/load.ts`. An index,
`web/public/data/cities.json`, feeds the city picker. Prebuilt bundles are 12 to 57 MB each, about a third of that
gzipped. Local coordinates are meters east and north of the extent's south-west corner, and every grid array has
row 0 at the south.

| File | Contents |
|---|---|
| `manifest.json` | Extent, grid, field list, centers, assumptions, baseline, hazards metadata, gateways, sources. See [Manifest fields](../reference/manifest.md) |
| `cells.bin` | One `float32` (little-endian) array of `nx*ny` values per field, concatenated in the order of `manifest.fields`. Field *k* starts at byte `k * n * 4` |
| `center_dist.bin` | `uint16` array `[n_centers, nx*ny]` of walking meters from each candidate center to each cell; 65535 means beyond reach (2,400 m) |
| `heightmap.bin` | `uint16` elevations in 0.1 m steps above `manifest.heightmap.min` (times `scale`), `w` by `h` samples at `res` meters |
| `basemap.jpg` | Hillshaded terrain, north-up |
| `walkgraph.bin` | The pedestrian network in CSR form (see below) |
| `layers.json` | Vector layers in local meters |
| `buildings.json` | Existing footprints |
| `blocks.json` | Street-enclosed blocks, as polygon rings |

## `walkgraph.bin`

Concatenated typed arrays, with sizes from `manifest.walkGraph` (`nodes`, `arcs`, `cls`):

1. `xy`: `float32 [nodes*2]`, node coordinates;
2. `offsets`: `uint32 [nodes+1]`, CSR row starts;
3. `targets`: `uint32 [arcs]`, arc heads;
4. `lengths`: `float32 [arcs]`, arc lengths (m);
5. `cellNode`: `int32 [nx*ny]`, the nearest node to each grid cell, or -1 when none is within 250 m;
6. `cls`: `uint8 [arcs]` (only when `walkGraph.cls` is true), the street class of each arc: 0 path, 1 local,
   2 collector, 3 arterial.

The browser routes with Dijkstra over this graph from any terrain-sited center.

## `layers.json`

| Key | Contents |
|---|---|
| `boundary` | City limits rings |
| `roads` | Polylines by class: `arterial`, `collector`, `local`, `path` |
| `roadNames` | Merged named arterial and collector polylines with OSM names and route numbers, for street labels (absent in older bundles) |
| `streams`, `ditches`, `lakes` | Water |
| `flood` | Floodway, 100-year and 500-year polygons |
| `open` | Open-space polygons |
| `nuisances` | Footprints of nuisance land uses by kind (absent in older bundles) |
| `busStops` | Flat `[x, y, ...]` |
| `viewpoints`, `viewTargets`, `sightlines` | Public view parks, backdrop targets and the protected sightlines |

## `buildings.json`

`{ coords, starts, heights, kind }`: one flat coordinate array, the start index of each footprint, heights in meters
and a use code. It loads lazily, after the city is on screen.

## Compatibility

Fields absent in older bundles (`flood_est`, `fema_cov`, `hand`, `fire_*`, `noise_av`, quasi-nuisance fields, `roadNames`,
`gateways`, street classes) are treated as "no data", so old bundles still run. When you add a field, make the model
tolerate its absence.

## Pinning and releases

The committed data may be replaced by a pinned [data release](releases.md#data-releases).
