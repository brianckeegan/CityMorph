# City Morph

[![CI](https://github.com/brianckeegan/CityMorph/actions/workflows/ci.yml/badge.svg)](https://github.com/brianckeegan/CityMorph/actions/workflows/ci.yml)

**An interactive, regional-scale sprawl-repair simulator built on three.js.**
**Try it: [www.brianckeegan.com/CityMorph](https://www.brianckeegan.com/CityMorph/)**
**Docs: [www.brianckeegan.com/CityMorph/docs](https://www.brianckeegan.com/CityMorph/docs/)**
**Slides: [PDF decks for residents, policymakers and planners](https://www.brianckeegan.com/CityMorph/docs/slides.html)** (sources in [docs/slides](docs/slides/README.md))

City Morph takes a real mid-sized city (Boulder, Colorado by default) and asks: *if we
welcomed tens of thousands more neighbors, where should they live?* It follows the
regional sector-mapping method of Galina Tachieva's *Sprawl Repair Manual* (Island Press,
2010): growth is drawn into walkable centers, while floodplains, creeks, lakes, steep
slopes, hilltops and mountain views are protected. You set the priorities with sliders
and watch the city reorganize in 3D, with live metrics.

City Morph was called CivicMorph until December 2026
([#47](https://github.com/brianckeegan/CityMorph/issues/47)). GitHub redirects the old
repository address; the old site address, `www.brianckeegan.com/CivicMorph/`, does not.

![City Morph showing where growth goes in Boulder](docs/screenshot.jpg)

What you can do:

- Repair today's city (**sprawl repair**), lay out a new one on the same land (**clean slate**), or let one
  **grow** by a simple physical rule, and compare the three.
- Choose how much you see: **Beginner** (three scenario cards, three main sliders, center editing and the overlay switches), **Intermediate** (all ten
  scenarios and the main settings) or **Advanced** (everything), each with a short guided tour.
- Protect floodplains, creeks and views, move people out of hazards (managed retreat) or shrink the floodplain
  (flood mitigation), and design a transit network by three methods.
- Switch among twelve prebuilt cities, or load another US city in your browser (up to about 20 km across).

## Quick start

Use it online at [www.brianckeegan.com/CityMorph](https://www.brianckeegan.com/CityMorph/), or run it yourself:

```bash
cd web
npm install
npm run dev
```

Then open the printed URL. `npm test` runs the model tests, and `npm run build` makes a static site in
`web/dist` that you can host anywhere (for example, GitHub Pages). To build another city with the Python
pipeline, see
[Build a city](https://www.brianckeegan.com/CityMorph/docs/architecture/pipeline.html#build-a-city).

## Twelve prebuilt cities

Boulder (the default), Ann Arbor, Cambridge, Berkeley, Madison, Chapel Hill, Pasadena, Fort Collins, Tempe,
Eugene, New Haven and Baton Rouge: eleven peers from the similar-to-Boulder cohort in
[charting-boulder](https://github.com/brianckeegan/charting-boulder/blob/main/2025-06%20Population/similar-boulder.json),
chosen to vary in landform and sprawl pattern. Pick one from the header, or open `?city=<slug>`.

Today's residents in these cities are 2020 Census block counts, placed within each block by residential floor area.
Jobs are estimated from OpenStreetMap buildings. A city you load in the browser has no Census step, so it estimates
both from buildings. The full table, with sizes and Census counts, is in the
[cities reference](https://www.brianckeegan.com/CityMorph/docs/reference/cities.html).

## Documentation

The [docs](https://www.brianckeegan.com/CityMorph/docs/) cover:

- [Getting started](https://www.brianckeegan.com/CityMorph/docs/getting-started.html) and
  [tutorials](https://www.brianckeegan.com/CityMorph/docs/tutorials/index.html) for each level
- [How-to guides](https://www.brianckeegan.com/CityMorph/docs/howto/index.html): share a view, units, touch
  gestures, levels and tours
- [Concepts and modeling](https://www.brianckeegan.com/CityMorph/docs/concepts/index.html): the seven regional
  steps, the clean slate, growth, transit, hazards, population
- [Settings reference](https://www.brianckeegan.com/CityMorph/docs/reference/settings.html) (generated from the
  code), [FAQ with assumptions and limits](https://www.brianckeegan.com/CityMorph/docs/reference/faq.html),
  [command line](https://www.brianckeegan.com/CityMorph/docs/reference/cli.html) and
  [validation](https://www.brianckeegan.com/CityMorph/docs/reference/validation.html)
- [Architecture](https://www.brianckeegan.com/CityMorph/docs/architecture/index.html) (pipeline, web app, live
  city builds, data bundle, releases) and
  [contributing](https://www.brianckeegan.com/CityMorph/docs/contributing.html)
- [Data and credits](https://www.brianckeegan.com/CityMorph/docs/reference/credits.html)

The sources are in [`docs/`](docs/) (Sphinx and MyST); see [docs/contributing.md](docs/contributing.md) to build
them. Changes are listed in [CHANGELOG.md](CHANGELOG.md).
