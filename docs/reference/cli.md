# Command line reference

The pipeline installs two commands (`pip install -e pipeline`). The pre-rename `civicmorph-build` and
`civicmorph-release` aliases were removed in the release after 0.3.0 (#79).

## `citymorph-build`

Also `python -m citymorph_pipeline`. Source: `pipeline/citymorph_pipeline/cli.py`.

```bash
citymorph-build                                   # Boulder
citymorph-build --city pasadena                   # one preset
citymorph-build --all                             # every preset, then the index
citymorph-build --place "Ithaca, New York, USA" --slug ithaca --view W
citymorph-build --index                           # only rewrite cities.json
```

| Option | Meaning |
|---|---|
| `--city SLUG` | Build one preset city (any of the [twelve](cities.md)) |
| `--all` | Build every preset, then the index. A failed city is reported and the batch continues |
| `--index` | Only rewrite `cities.json` |
| `--place NAME` | Any other place name, geocoded with OSM |
| `--slug SLUG` | Output folder name for `--place` (default: the first part of the name, slugified) |
| `--out DIR` | Output folder (default `web/public/data`) |
| `--cache DIR` | Download cache (default `.cache`) |
| `--cell METERS` | Model grid cell size (default 100) |
| `--blue-line METERS` | Elevation above which development is barred |
| `--backdrop METERS` | Elevation of the protected mountain backdrop's face (found from the terrain if omitted) |
| `--view W\|E\|N\|S` | Compass direction of a mountain backdrop whose views are protected |
| `--margin W S E N` | Extent margins around the city limits, in meters (default 2000 each for `--place`) |
| `--fill-buildings overture` | Add Overture Maps footprints where OSM has none (needs `pip install -e "pipeline[overture]"`, which adds DuckDB; downloads are cached in `.cache/<slug>/`) |

A preset build (`--city` or `--all`) also takes today's residents from the Census (the step below). A `--place` build
estimates residents from buildings.

Each build rewrites `cities.json` in the output folder.

## `python -m citymorph_pipeline.civic`

Adds the civic and institutional layer (`civic`, `civic_kind`) to existing bundles without a rebuild. A full
`citymorph-build` writes the same fields.

```bash
python -m citymorph_pipeline.civic --all                  # every preset
python -m citymorph_pipeline.civic --city boulder         # one preset
```

`--out` (default `web/public/data`) and `--cache` (default `.cache`) work as for `citymorph-build`.

## `python -m citymorph_pipeline.amenities`

Adds the everyday-amenity counts (`am_grocery`, `am_pharmacy`, `am_clinic`, `am_library`, `am_food`, `am_culture`) behind
the [15-minute city overlay](../concepts/fifteen-minute.md) to existing bundles without a rebuild. A full
`citymorph-build` writes the same fields.

```bash
python -m citymorph_pipeline.amenities --all              # every preset
python -m citymorph_pipeline.amenities --city boulder     # one preset
```

`--out` (default `web/public/data`) and `--cache` (default `.cache`) work as for `citymorph-build`.

## `python -m citymorph_pipeline.census`

Sets today's residents in existing preset bundles from 2020 Census block counts (see
[Population](../concepts/population.md)). Preset builds run it, so use it only on bundles you already have. It
downloads the state's redistricting file and one TIGER/Line block file per county, both public domain and keyless, and
caches them under `<cache>/census`. Running it twice gives the same result.

```bash
python -m citymorph_pipeline.census --all                 # every preset
python -m citymorph_pipeline.census --city boulder        # one preset
```

`--out` (default `web/public/data`) and `--cache` (default `.cache`) work as for `citymorph-build`. Without `--city` or
`--all` it does Boulder.

## `python -m citymorph_pipeline.acs`

Adds American Community Survey block-group demographics (`acs_owner`, `acs_renter`, `acs_burden`, `acs_detached`,
`acs_income`) behind the [Who retreats](../concepts/hazards.md#who-retreats) table to existing bundles without a
rebuild. A full `citymorph-build` does not write them, so run this afterward. It downloads the four 2023 5-year
summary tables (18 to 48 MB each, `www2.census.gov`, no key) and one TIGER/Line block-group file per state, caches them
under `<cache>/acs`, and writes the fields and a `manifest.acs` note (vintage, tables, method, totals).

```bash
python -m citymorph_pipeline.acs --all                    # every preset
python -m citymorph_pipeline.acs --city boulder           # one preset
```

`--out` (default `web/public/data`) and `--cache` (default `.cache`) work as for `citymorph-build`.

## `python -m citymorph_pipeline.transit`

Adds today's frequent transit (`frequent.json`, and the fields `d_freq` and `freq_stops`) to existing bundles; see
[Today's frequent transit](../concepts/transit.md#todays-frequent-transit). A full `citymorph-build` does not write it,
so run this afterward.

```bash
python -m citymorph_pipeline.transit --all                # every preset
python -m citymorph_pipeline.transit --city boulder       # one preset
```

`--osm` (with `--city`) uses the OpenStreetMap fallback instead of the agency feeds. `--out` (default
`web/public/data`) and `--cache` (default `.cache`) work as for `citymorph-build`.

## `citymorph-release`

Also `python -m citymorph_pipeline.release`. Packs bundles for a [data release](../architecture/releases.md#data-releases).

| Option | Meaning |
|---|---|
| `--data-dir DIR` | Bundles folder (default `web/public/data`) |
| `--out DIR` | Where to write the assets (default `release-data/`) |
| `--date YYYY-MM-DD` | Release date (default today) |
| `--repo OWNER/NAME` | Passed to `gh` (default: gh's own choice) |
| `--title TEXT` | Release title |
| `--publish` | Run `gh release create` (default: print the command) |

## Other commands

| Command | Where | What |
|---|---|---|
| `npm run dev` | `web/` | Vite dev server |
| `npm run build` | `web/` | Type-check, then a static site in `web/dist` |
| `npm test` | `web/` | Model tests (vitest) |
| `npm run fetch-data` | `web/` | Download the pinned data release (see [Releases](../architecture/releases.md#pinning-the-data-and-npm-run-fetch-data)) |
| `npm run bump -- X.Y.Z` | `web/` | Set the version everywhere (`scripts/bump-version.py`; `--check` verifies) |
| `npm run docs:shots` | `web/` | Regenerate the documentation screenshots |
| `npm run docs:settings` | `web/` | Regenerate the [settings reference](settings.md) from the control definitions (a test fails when it is stale) |
| `npm run docs:spec` | `web/` | Check the [model specification](model/index.md) against the code and rewrite its pages and `spec/graph.json` (a test fails when they are stale) |
| `PYTHONPATH=pipeline pytest pipeline` | repository root | Pipeline tests |
| `ruff check pipeline` | repository root | Pipeline lint |
| `sphinx-build -W --keep-going -b html docs docs/_build/html` | repository root | Build these docs |
