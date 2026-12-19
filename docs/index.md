# City Morph

**An interactive, regional-scale sprawl-repair simulator built on three.js.**
Open the app at [www.brianckeegan.com/CityMorph](https://www.brianckeegan.com/CityMorph/).

City Morph takes a real mid-sized city (Boulder, Colorado by default) and asks: *if we
welcomed tens of thousands more neighbors, where should they live?* It follows the regional
sector-mapping method of Galina Tachieva's *Sprawl Repair Manual* (Island Press, 2010):
growth is drawn into walkable centers, while floodplains, creeks, lakes, steep slopes,
hilltops and mountain views are protected. You set the priorities with sliders and watch the
city reorganize in 3D, with live metrics.

```{image} _static/shots/boulder-default.jpg
:alt: Boulder with the default settings: sprawl repair, +30,000 residents
:class: screenshot
```

These pages explain how City Morph works and how to build on it.

```{note}
These docs are being built in phases. The architecture, modeling, reference and contributing
pages are here now. The step-by-step tutorials, the how-to guides and the generated settings
reference come after the UI changes in progress for transit, growth models and onboarding
levels land (issue [#80](https://github.com/brianckeegan/CityMorph/issues/80)). Until then
the [README](https://github.com/brianckeegan/CityMorph#readme) remains the guide to the app's
controls.
```

::::{grid} 1 2 2 2
:gutter: 3

:::{grid-item-card} Getting started
:link: getting-started
:link-type: doc
What City Morph is, how to open it, and what the screen shows.
:::

:::{grid-item-card} Concepts and modeling
:link: concepts/index
:link-type: doc
The seven regional steps, the clean slate, growth, transit, hazards and the metrics.
:::

:::{grid-item-card} Architecture
:link: architecture/index
:link-type: doc
The data pipeline, the web app, live city builds, the data bundle and releases.
:::

:::{grid-item-card} Reference
:link: reference/index
:link-type: doc
Command line options, the twelve cities, bundle fields, glossary and validation.
:::

:::{grid-item-card} Tutorials
:link: tutorials/index
:link-type: doc
Step-by-step walk-throughs with screenshots (coming).
:::

:::{grid-item-card} Contributing
:link: contributing
:link-type: doc
Set up, test, add a city, a profile or a model, and write docs.
:::
::::

```{toctree}
:hidden:
:caption: Use

getting-started
tutorials/index
howto/index
```

```{toctree}
:hidden:
:caption: Understand

concepts/index
architecture/index
```

```{toctree}
:hidden:
:caption: Look up

reference/index
```

```{toctree}
:hidden:
:caption: Project

contributing
changelog
```
