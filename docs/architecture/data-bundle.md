# The data bundle format

A city is a folder `web/public/data/<slug>/` of eleven files, written by the
[pipeline](pipeline.md) (or by a [live build](live-builds.md)) and read by `web/src/data/load.ts`. An index,
`web/public/data/cities.json`, feeds the city picker. Prebuilt bundles are 14 to 65 MB each, about a third of that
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
| `roadgraph.bin` | The vehicle layer: arterials, collectors and motorways, for routing transit (format 2 and later; see below) |
| `layers.json` | Vector layers in local meters |
| `frequent.json` | Today's frequent transit: the routes that run every 20 minutes or better (*newer*, #159; see below) |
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

The browser routes with Dijkstra over this graph from any terrain-sited center. It is a pedestrian network, so it
leaves out motorways, trunk roads and ways tagged `foot=no` or `access=private`; its road arcs (classes 1 to 3) fall
into many pieces, which is why transit does not route on it.

## `roadgraph.bin`

The **vehicle layer** (format 2, [#85](https://github.com/brianckeegan/CityMorph/issues/85)): the arterials,
collectors and motorways of the drive graph (`network_type="drive"`, one connected network in every city) as an
undirected network of its own. Roads are simplified to 8 m, so a curved road keeps its shape. Concatenated typed
arrays, with sizes from `manifest.roadGraph` (`nodes`, `arcs`):

1. `xy`: `float32 [nodes*2]`, node coordinates;
2. `offsets`: `uint32 [nodes+1]`, CSR row starts;
3. `targets`: `uint32 [arcs]`, arc heads;
4. `walkNode`: `int32 [nodes]`, the index of the `walkgraph.bin` node this node meets, or -1;
5. `cls`: `uint8 [arcs]`, the road class of each arc: 2 collector (secondary, tertiary and their links), 3 arterial
   (primary, trunk and their links), 4 motorway (and motorway links).

Arc lengths are not stored; the loader computes them from the coordinates. A node joins a walk node by the OSM
node they share, else by lying within 15 m of one. **Stop policy:** transit stops sit only on nodes with a
`walkNode`, so riders arrive on streets pedestrians can use. A node that only motorways reach never joins, so a
motorway carries lines (express runs) but has no stops, except at an interchange, where a ramp or road meets a
thoroughfare. Pedestrian metrics (walking distances, the 5- and 10-minute sheds) keep using `walkgraph.bin`, so no
one walks a motorway. Boulder's layer is 83 KB, Cambridge's 182 KB.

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

## `frequent.json`

Today's frequent transit, added by `python -m citymorph_pipeline.transit --all` (see [Transit networks](../concepts/transit.md#todays-frequent-transit)).
`{formatVersion, headwayMax, routes, stopNames}`. Each route has `id` (`<feed>:<route_id>`), `short` and `long` names,
`mode` (bus, tram, metro, rail, ...), `agency`, `color` (`#rrggbb` or null), `midday` and `am` (median headways in
minutes; `am` is null when the peak has too few trips), `lines` (polylines of `[x, y]` in local meters, clipped to the
extent) and `stops` (`[id, x, y]` of the stops where the route also runs every 20 minutes or better). The manifest's
`transit` summary says where it came from; a bundle without it hides the layer and the metric.

## `buildings.json`

`{ coords, starts, heights, kind }`: one flat coordinate array, the start index of each footprint, heights in meters
and a use code. It loads lazily, after the city is on screen.

## Compatibility

Fields absent in older bundles (`flood_est`, `fema_cov`, `hand`, `fire_*`, `noise_av`, `am_*`, `acs_*`, `d_freq`, `freq_stops`, quasi-nuisance fields, `roadNames`,
`gateways`, street classes, the vehicle layer) are treated as "no data", so old bundles still run. A bundle without
`manifest.roadGraph` (format 1) has no `roadgraph.bin`, and transit routes on the walk graph's road arcs as before. When you add a field, make the model
tolerate its absence.

## Pinning and releases

The committed data may be replaced by a pinned [data release](releases.md#data-releases).
