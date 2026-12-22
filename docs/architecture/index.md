# Architecture

City Morph has two halves joined by a file format:

- a **Python pipeline** (`pipeline/`, package `citymorph_pipeline`) that fetches public data for a city and
  writes a compact **data bundle**; and
- a **web app** (`web/`, Vite, TypeScript, three.js) that loads a bundle and runs the planning model in the
  browser.

```{mermaid}
flowchart LR
  subgraph sources[Public data]
    OSM[OpenStreetMap]
    DEM[USGS 3DEP DEM]
    FEMA[FEMA NFHL]
    WRC[USFS WRC]
    DOT[DOT noise map]
    GTFS[Transit feeds]
    ACS[Census ACS]
  end
  sources --> PIPE[Pipeline: citymorph-build]
  PIPE --> BUNDLE[(Data bundle per city)]
  BUNDLE --> REL[Data release data-YYYY-MM-DD]
  REL -->|npm run fetch-data| PUB[web/public/data]
  BUNDLE --> PUB
  PUB --> APP[Web app: model in a Worker]
  LIVE[Live build in the browser] --> APP
  sources -.-> LIVE
```

The repository layout:

| Path | Contents |
|---|---|
| `pipeline/` | The Python data pipeline, its tests and `pyproject.toml` |
| `web/` | The app: `src/` (sim, scene, ui, live, data), `tests/` (vitest), `public/data/` (the prebuilt bundles) |
| `docs/` | This documentation, plus `docs/validation/` scripts and `docs/shots/` screenshot script |
| `scripts/` | Version bump and changelog helpers |
| `.github/workflows/` | CI, Pages deploy and release workflows |

```{toctree}
:maxdepth: 1

pipeline
web-app
live-builds
data-bundle
releases
```
