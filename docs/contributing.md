# Contributing

## Development setup

You need Node 22 and, for the pipeline, Python 3.11 or newer (the docs need 3.13; see below).

```bash
git clone https://github.com/brianckeegan/CityMorph
cd CityMorph/web
npm ci
npm run dev        # then open the printed URL
```

The prebuilt city data is committed in `web/public/data/` until a data release is pinned (see
[Releases](architecture/releases.md#pinning-the-data-and-npm-run-fetch-data)); if `web/data-version` exists, run
`npm run fetch-data` first.

Pipeline:

```bash
pip install -e pipeline pytest "ruff==0.16.9"
```

## Checks

Continuous integration (`.github/workflows/ci.yml`) runs these on every pull request. Run them before you push:

| What | Command | From |
|---|---|---|
| Types | `npx tsc --noEmit -p .` | `web/` |
| Model tests | `npx vitest run` | `web/` |
| Production build | `npx vite build` | `web/` |
| Pipeline lint | `ruff check pipeline` | repository root |
| Pipeline tests | `PYTHONPATH=pipeline pytest pipeline` | repository root |
| Docs | `sphinx-build -W --keep-going -b html docs docs/_build/html` | repository root |

## Adding a city

1. Add a preset to `PRESETS` in `pipeline/citymorph_pipeline/cli.py`: the OSM place name, state, Census place FIPS code,
   the 2020 Census count, the metro area, the `view` direction and `backdrop` name if a mountain backdrop is worth
   protecting, extent `margins` (west, south, east, north, m), and optionally `blue_line_m`, `backdrop_m` and
   `fill_buildings`.
2. For a state no preset is in yet, add it to `STATES` in `pipeline/citymorph_pipeline/census.py`.
   Then run `citymorph-build --city <slug>`. It writes the bundle, takes today's residents from the 2020 Census and
   refreshes `cities.json`. Then add the two layers the build does not write: `python -m citymorph_pipeline.acs --city <slug>` and
   `python -m citymorph_pipeline.transit --city <slug>`.
3. Open `?city=<slug>` and check it: the resident total against the Census count, the hazard layers, the centers.
4. If OSM is thin, try `--fill-buildings overture`, which affects jobs and where residents are placed.
5. Add the city to the [cities table](reference/cities.md) if it becomes a preset, and cut a
   [data release](architecture/releases.md#data-releases).

## Adding a scenario or a model

- **A scenario** is an entry in `PROFILES` in `web/src/sim/presets.ts`: a label, group, blurb, a one-line goal, the five
  scalars (intensity, green, transit, street conversion, terrain sensitivity) and a `tweak` naming only what it
  changes. Add a test in `web/tests/profiles.test.ts`.
- **A model setting** is a field of `Params` in `web/src/types.ts` with a default in `defaultParams`, a control in
  `web/src/ui/controls.ts` and an entry in `web/src/ui/help.ts` (the `i` button text; `help.test.ts` checks them). Write the
  explanation in everyday words and American English.
- **A growth model** goes in `web/src/sim/growth.ts` (see [Growth models](concepts/growth.md)); **a transit generator** in `web/src/sim/transport.ts`
  (see [Transit networks](concepts/transit.md)).
- **A new cell field** is added in `pipeline/citymorph_pipeline/build.py`, the `FieldName` type, and, if the live builder can
  derive it, `web/src/live/derive.ts`. Make the model tolerate bundles that lack it.

Model code is pure functions over typed arrays so it runs the same in the Worker and in tests; keep DOM and three.js out
of `src/sim/`.

## The changelog

Add a line under `## [Unreleased]` in `CHANGELOG.md` for every user-visible change, citing the issue (for example `(#80)`).
Releases move those lines into a dated section (see [Releases](architecture/releases.md)).

## Writing the docs

### Why Sphinx with MyST and Furo

The docs are Markdown pages built with [Sphinx](https://www.sphinx-doc.org/) and
[MyST](https://myst-parser.readthedocs.io/), in the [Furo](https://pradyunsg.me/furo/) theme.

- **Sphinx** gives cross-references that fail the build when they break (so broken internal links are errors), and
  autodoc can document the Python pipeline later if wanted. **MkDocs** is lighter but checks links less strictly.
- **MyST** keeps pages in plain Markdown, with directives for diagrams, grids, admonitions and math.
- **Furo** is a Read-the-Docs-style layout (sidebar, search, "edit on GitHub", light and dark), maintained, and
  accessible. The classic `sphinx_rtd_theme` would also work.
- It builds unchanged on [readthedocs.org](https://readthedocs.org) (`.readthedocs.yaml`) and on GitHub Pages.

### Build and preview

The pinned Sphinx needs Python 3.13 or later.

```bash
python -m venv .venv-docs && . .venv-docs/bin/activate
pip install -r docs/requirements.txt
sphinx-build -W --keep-going -b html docs docs/_build/html     # what CI runs
python -m http.server -d docs/_build/html 8000                 # open http://localhost:8000
```

`-W` turns warnings into errors, including unresolved links to other pages and to headings (`myst_heading_anchors = 3`).
`docs/_build/` is not committed. Diagrams are Mermaid blocks (` ```{mermaid} `), rendered in the browser, so previewing
them needs network access to the Mermaid script. To check external links as well, run
`sphinx-build -b linkcheck docs docs/_build/linkcheck`.

### Screenshots

Screenshots are generated, not hand-made, so they stay current as the UI changes.

```bash
cd web
npm ci
npm run docs:shots            # all shots; or: npm run docs:shots -- boulder-inspector
```

`docs/shots/shots.cjs` starts a Vite server on port 5196, opens the app in headless Chromium (software WebGL) at 1280 by 800
CSS pixels (1.25x scale for whole screens, 2x for panel clips), waits for the model to finish, drives each documented state and writes JPEGs (quality 55) to
`docs/_static/shots/`. It needs Playwright with Chromium installed (`npm i -g playwright && npx playwright install chromium`).
To add a shot, add an entry to `SHOTS` with a name, a city, an experience `level`, an optional `clip` and a `prepare(page, h)` function (the header of the script lists the helpers), and embed it:

````markdown
```{image} _static/shots/my-shot.jpg
:alt: What it shows
:class: screenshot
```
````

The script also writes the README picture, `docs/screenshot.jpg` (larger, and kept under about 900 KB).

`docs/shots/numbers.cjs` gathers the figures the pages quote, so update them from a run and not from memory. It
applies each tutorial's settings in the app and saves what it shows as JSON (the header of the script says where):

```bash
cd web
node ../docs/shots/numbers.cjs            # all sections; or name some: beginner transit
```

Commit the regenerated images with the UI change that made them stale. Keep them under about 250 KB each, cropping panels with `clip`.

### Settings reference

`docs/reference/settings.md` is generated from the app's control definitions, help text and `CONTROL_LEVELS`: run
`npm run docs:settings` in `web/` after changing a control, its range, default, level or help text, and commit the result.

## The model specification

[`spec/`](reference/model/index.md) describes every setting, constant, data field, rule and figure in the model. `web/tests/spec.test.ts`
compares it with the code and says what to add when something is missing or its value differs. After a change to the model:

1. Update the entry in `spec/settings.json`, `constants.json`, `fields.json`, `outputs.json` or `rules.json`. Say what the item means, its unit, and
   where the value comes from. If no one knows, leave `source` empty: the page counts those.
2. Run `npm run docs:spec` in `web/` and commit the pages and `spec/graph.json`.
3. If you added a setting or changed what one does, measure its effects again. This takes about five minutes a city:

   ```bash
   for city in boulder new-haven tempe; do npx tsx analysis/spec/effects.ts --city $city; done
   npx tsx analysis/spec/effects.ts --merge
   ```

4. If you fixed an [audit finding](reference/model/audit.md), set its `status` to `fixed` in `spec/findings.json`. To close one without a fix, set
   `closed` and give a `reason`.

5. If a change should not move any result, prove it. `fingerprint.ts` records about 48,000 results over every prebuilt city and plan, and compares them:

   ```bash
   npx tsx analysis/spec/fingerprint.ts save before.json      # on the old code
   npx tsx analysis/spec/fingerprint.ts compare before.json   # on the new code
   ```

   A change that does move results lists the figures before and after in the changelog.

The test cannot check everything. Decision trees and unnamed numbers are kept by hand, so read them when you change a rule they describe.
A vitest test (`web/tests/settingsDoc.test.ts`) fails when the committed page is stale, and a control level without a
description in `web/scripts/settingsDoc.ts` makes the generator stop.

### Style

American English, everyday words, short sentences. Describe the code as it is and name the file. Do not state numbers you
have not checked against the app or the data; say where a number comes from.

### Publishing

`.github/workflows/pages.yml` builds the docs after the app and puts them in `web/dist/docs/`, so every push to `main`
publishes them at `www.brianckeegan.com/CityMorph/docs/`.
