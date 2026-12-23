# The web app

`web/` is a Vite and TypeScript app that uses three.js for the 3D map and no UI framework: the interface is
typed DOM builders (`ui/dom.ts`). Everything runs in the browser; there is no server.

## Modules

| Folder | Role |
|---|---|
| `src/data/` | `load.ts` fetches a city's bundle (or reads a live one from IndexedDB) and assembles typed arrays into `CellData` |
| `src/sim/` | The model, as pure functions over typed arrays: `model.ts` (runs the seven steps), one file per step (`domains.ts`, `penalty.ts`, `centers.ts`, `zones.ts`, `moves.ts`, `sectors.ts`), `metrics.ts` (the figures, for every plan), `standards.ts` (the shared numbers), `cleanSlate.ts`, `growth.ts`, `newCity.ts` (what those two share), `streets.ts`, `hazards.ts`, `mitigate.ts`, `siting.ts`, `network.ts` (walking distances), `transport.ts` (transit generators), `thoroughfare.ts`, `today.ts`, `compare.ts`, `presets.ts` (profiles and defaults), and the optional layers in `overlays/` |
| `src/scene/` | three.js rendering: `world.ts` (renderer, camera, controls), `terrain.ts` (heightmap mesh with three draped layers), `cells.ts` (regional prisms), `buildings.ts` and `placement.ts` (footprints and illustrative massings), `overlays.ts` (map modes), `transit.ts`, `centers.ts`, street labels |
| `src/ui/` | Panels and controls: `controls.ts` (the seven steps), `metrics.ts`, `legend.ts`, `inspector.ts`, `help.ts` (every plain-language explanation), `viewcluster.ts` (compass, tilt, relief), `units.ts` (metric and imperial formatting), `liveCity.ts` |
| `src/live/` | The in-browser city builder; see [Live city builds](live-builds.md) |
| `src/main.ts` | The `App` class that wires it all together; exposed as `window.citymorph` for debugging and scripted tours |
| `src/storage.ts` | Settings kept in localStorage |
| `src/types.ts` | The shared types: `Manifest`, `CellData`, `Params` (every setting), `SimResult` and `Metrics` |

## The Worker and `SimClient`

The model never runs on the main thread.

```{mermaid}
sequenceDiagram
  participant UI as Controls (main thread)
  participant C as SimClient
  participant W as Worker (sim/worker.ts)
  UI->>C: run(params)
  C->>W: init(CellData) once
  C->>W: run(id, params)
  W->>W: runSimulation(data, params)
  W-->>C: result (typed arrays transferred)
  C-->>UI: onResult
  W->>W: build transit networks, one generator per task
  W-->>C: transport(generator, network)
  W-->>C: compare(retreat vs. mitigation)
```

- `SimClient` (`sim/client.ts`) **coalesces** requests: while a run is in flight only the most recent parameters
  are kept, so dragging a slider never queues stale work.
- After each run the worker builds the three transit networks, active one first, yielding between them so a newer
  request can cancel the rest, and then the retreat-versus-mitigation comparison.
- Result arrays are transferred, not copied. Changing only a network setting calls `transport()` and rebuilds the
  networks without re-running the plan.

## Settings (`Params`)

All settings live in one `Params` object (`types.ts`), with defaults and scenarios (`PROFILES`) in `sim/presets.ts`. The nested
objects are updated in place (`assignInPlace`) so controls holding a reference keep writing to what the model reads.
A **scenario** (a *profile* in the code) names only what it changes; everything else returns to the defaults. The ten scenarios are courtyard
city, transit corridors, bike supergrid, green weave, park city, safe ground, transit first, 15-minute city, missing
middle and compact and low-carbon.

## Rendering

- **Terrain.** A mesh from the DEM heightmap. Its material blends three draped layers in the shader so each updates
  at its own pace: a static hillshaded basemap, a one-texel-per-cell model layer recolored on every run, and a
  vector overlay (streams, floodplains, boundaries) that redraws only when layers change.
- **Two scales.** Far out, each built hectare is a **prism** whose height is the cell's building height (drawn 3
  times taller than life). Below about 4 km the view switches to the real building footprints (`buildings.json`)
  plus illustrative new liner buildings placed on actual blocks (`blocks.json`).
- **Coordinates.** Local meters, x east and y north of the extent's south-west corner; three.js uses X = x, Z = -y.

## Tests

`web/tests/*.test.ts` run under vitest: the model, hazards, growth, transport, live-build steps on synthetic
input, units, storage and so on. A units test scans modules other than `ui/units.ts` for stray unit names.
