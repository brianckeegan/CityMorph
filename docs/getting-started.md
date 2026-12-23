# Getting started

## What City Morph is

City Morph is a web app that runs a planning model in your browser. It reads a prebuilt data
bundle for a city (terrain, flood and fire hazards, buildings, streets, bus stops), then
decides where a chosen number of new residents could live. You change the priorities with
sliders and the city is re-planned and redrawn in 3D in a fraction of a second.

It is a thinking tool, not a forecast. The model's rules come from the *Sprawl Repair Manual*
(see [the seven steps](concepts/seven-steps.md)), and its assumptions are listed in
[Assumptions and limits](concepts/population.md#assumptions-and-limits).

## Open it

Go to [www.brianckeegan.com/CityMorph](https://www.brianckeegan.com/CityMorph/). Boulder,
Colorado opens by default. Pick another of the [twelve prebuilt cities](reference/cities.md)
from the header, or open a link such as `?city=chapel-hill`. You can also build any US city
up to about 20 km across without installing anything: choose **Load another US city...** in the
header's city picker (see [Live city builds](architecture/live-builds.md)).

To run it yourself, see [Contributing](contributing.md#development-setup).

## What is on the screen

```{image} _static/shots/boulder-default.jpg
:alt: The City Morph screen: settings on the left, the 3D map, and metrics on the right
:class: screenshot
```

- **Plan and settings (left).** Choose a plan, a scenario and how many new residents to welcome, then work down
  the steps. Each setting has an *i* button that explains it in plain language.
- **The map (center).** Regional prisms far out; real building footprints and illustrative new
  buildings below about 4 km. Switch what is painted with the map-mode menu and the
  *Layers* menu at the top.
- **Metrics (right).** Population, homes, jobs, green space, access to centers, bus stops
  and green space, and more, each against today's city.
- **The inspector.** Hover any spot for a cell-by-cell explanation: zone, residents, hazards,
  penalty and why.

```{image} _static/shots/boulder-inspector.jpg
:alt: The inspector card describing one 100 m cell in Boulder
:class: screenshot
```

## The three plans

| Plan | What it does |
|---|---|
| **Sprawl repair** (default) | Retrofits today's city as mapped in OpenStreetMap, following the manual's seven steps. See [The seven steps](concepts/seven-steps.md). |
| **Clean slate** | Ignores every building, street and bus stop and lays out a new city on the same landform. See [Clean slate](concepts/clean-slate.md). |
| **Growth** | Grows a city on the same land with a physics-based growth model and no plan. See [Growth models](concepts/growth.md). |

Toggle *Today* in the map bar to compare any plan with the real city.

## A two-minute tour

(Steps 4 and 5 need the Intermediate and Advanced levels; switch in the header.)

1. Leave Boulder on *Sprawl repair* and read the population card: about +25,000 residents.
2. Hover a built-up block in the center of the map to see its inspector card.
3. Drag *New residents to welcome* up and down and watch new floor area appear in centers first.
4. Open step 2, *Preservation & reservation*, and raise the floodplain weight; watch growth move.
5. Switch the plan to *Clean slate*, then *Growth*, to compare the three on the same land.

Guided tutorials with screenshots, by experience level, are in [Tutorials](tutorials/index.md). The app also has a short tour for each level (*Take the tour* in the header).

## Where next

- How the model decides: [Concepts and modeling](concepts/index.md).
- How the pieces fit: [Architecture](architecture/index.md).
- Terms you meet in the app: [Glossary](reference/glossary.md).
