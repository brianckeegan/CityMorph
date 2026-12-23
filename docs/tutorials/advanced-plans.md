# Advanced: three plans and the growth models

*About thirty minutes. Start with [Intermediate](intermediate.md).*

Advanced shows everything. This tutorial compares the three plans on the same land and tunes each growth model. Switch with the header; the Advanced tour (three plans, growth models, transit
design, the network table, hazards, mitigation, tilt and relief, and another city) runs once by itself.

```{note}
The screenshots in this tutorial use Metric. A browser set to US English opens the app in Imperial, so your
numbers may read in feet and miles; press the **Metric** or **Imperial** button in the header to change them
(see [Switch units](../howto/units.md)).
```

## 1. Sprawl repair, clean slate and growth

The **Plan** switch at the top of the left panel chooses how the same people are housed on the same land:

| Plan | What it does |
|---|---|
| **Sprawl repair** | Retrofits today's city as mapped in OpenStreetMap |
| **Clean slate** | Ignores every building, street and land use, and lays out a new city for today's residents and jobs plus the growth target |
| **Growth** | Ignores them too, and lets a city grow by a simple physical rule, with no plan |

Start from Courtyard city and +25,000 residents. Click **Clean slate**:

```{image} ../_static/shots/advanced-clean-slate.jpg
:alt: Boulder as a clean slate: a new city for the same people on the same land
:class: screenshot
```

Then **Growth** (directed aggregation at its defaults):

```{image} ../_static/shots/advanced-growth-aggregation.jpg
:alt: Boulder grown by directed aggregation at the default settings
:class: screenshot
```

The same 133,142 residents (108,142 from the 2020 Census and 25,000 new), three very different cities:

| Plan | Developed land | Homes per acre | 5-minute walk to a center | Near a bus stop |
|---|---|---|---|---|
| Today | 4,259 ha | 4.5 | 5% | 70% |
| Sprawl repair | 4,247 ha | 5.6 | 18% | 76% |
| Clean slate | 2,697 ha | 9.4 | 66% | 83% |
| Growth (directed aggregation, mean of 4 runs) | 2,413 ha | 10.6 | 8% | 18% |

The clean slate shows what the manual's principles buy when nothing is in the way. Growth shows how compact a
city gets from a physical rule alone, and how badly it serves people: the same people on under three fifths of the
land, but few of them near a center or a bus stop, since nothing planned centers or lines. Sprawl repair is the only one that
has to keep today's buildings, which is why it uses about as much land as today. See
[Clean slate](../concepts/clean-slate.md) and [Growth models](../concepts/growth.md).

## 2. Tune a growth model

With **Growth** selected, the **Growth model** menu chooses the rule, and each has two settings. By default the app
runs the model four times (**Runs to average**) and reports the mean and range; the map shows the median run.
**Grow again** picks a new random seed, so you can see how much a particular city is chance.

```{image} ../_static/shots/advanced-growth-annealing.jpg
:alt: Boulder grown by simulated annealing at the default settings
:class: screenshot
```

```{image} ../_static/shots/advanced-growth-gravity.jpg
:alt: Boulder grown by gravity attraction with spring repulsion at the default settings
:class: screenshot
```

| Model | Settings (default) | Try |
|---|---|---|
| Directed aggregation | Directedness 0.35; sticking 0.80 | Directedness 0 for a compact, filled-in city (2,239 ha developed); directedness 1 with sticking 1 for long fingers and more growth at the tips (2,843 ha) |
| Simulated annealing | Agglomeration $J$ 1.0; temperature $T$ 0.30 | The default gives a city of about 12 pieces on 2,545 ha; $T=1.5$ scatters it into about 15 on 2,935 ha |
| Gravity and springs | Gravity 0.60; spring stiffness 0.30 | Stiffness 1 spreads the city out, from 2,808 ha to 2,960 ha; gravity 1 draws it in, to 2,746 ha, with half of it in the largest piece |

Directed aggregation and gravity start from **Seeds** (1 to 8, default 3); annealing finds its own centers. For the seeded models you can
turn on **Edit centers on map** (Step 3): click open land to add a seed, click a seed for its options (move, make it the
core, remove after a confirmation), drag it to move it, Esc to finish. Every edit can be undone. The metrics panel reports the fractal dimension, the number of
separate pieces and the largest piece's share. The tables in [Growth models](../concepts/growth.md#example-boulder)
list the results for these settings.

## Settings to reproduce this tutorial

| Setting | Value |
|---|---|
| City, level | Boulder, Advanced |
| Plan | Sprawl repair, Clean slate, Growth |
| Scenario, new residents | Courtyard city, +25,000 |
| Growth models | Directed aggregation (0.35, 0.80), simulated annealing (1.0, 0.30), gravity and springs (0.60, 0.30); 3 seeds; 4 runs to average |

## Where next

[Design a transit network](advanced-transit.md), then [hazards](advanced-hazards.md).
