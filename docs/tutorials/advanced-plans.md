# Advanced: three plans, growth models and Census calibration

*About thirty minutes. Start with [Intermediate](intermediate.md).*

Advanced shows everything. This tutorial compares the three plans on the same land, tunes each growth model,
and calibrates to the Census. Switch with the header; the Advanced tour (three plans, growth models, transit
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

The same 117,818 residents, three very different cities:

| Plan | Developed land | Homes per acre | 5-minute walk to a center | Near a bus stop |
|---|---|---|---|---|
| Today | 4,339 ha | 3.1 | 5% | 68% |
| Sprawl repair | 4,339 ha | 4.1 | 19% | 75% |
| Clean slate | 2,432 ha | 9.3 | 71% | 89% |
| Growth (directed aggregation, mean of 4 runs) | 1,612 ha | 14.1 | 10% | 20% |

The clean slate shows what the manual's principles buy when nothing is in the way. Growth shows how compact a
city gets from a physical rule alone, and how badly it serves people: the same people on a little over a third of the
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
| Directed aggregation | Directedness 0.35; sticking 0.80 | Directedness 0 for a compact, filled-in city (1,477 ha developed); directedness 1 with sticking 1 for more growth at the tips (1,567 ha) |
| Simulated annealing | Agglomeration $J$ 1.0; temperature $T$ 0.30 | The default and $T=0.05$ both give 10 pieces; $T=1.5$ scatters the city into 30 |
| Gravity and springs | Gravity 0.60; spring stiffness 0.30 | Stiffness 1 gives 32 evenly spread pieces (2 at the defaults); gravity 1 gives 3 pieces, the largest holding 95% of the city |

Directed aggregation and gravity start from **Seeds** (1 to 8, default 3); annealing finds its own centers. For the seeded models you can
turn on **Edit centers on map** (Step 3): click open land to add a seed, click a seed for its options (move, make it the
core, remove after a confirmation), drag it to move it, Esc to finish. Every edit can be undone. The metrics panel reports the fractal dimension, the number of
separate pieces and the largest piece's share. The tables in [Growth models](../concepts/growth.md#example-boulder)
list the results for these settings.

## 3. Calibrate to the Census

Today's population is estimated from OpenStreetMap building footprints: 92,818 for Boulder, against the 2020 Census
count of 108,250 (14% short). Turn on **Calibrate to Census** (below the growth slider) to scale every cell's residents by one
factor so the total matches the Census.

```{image} ../_static/shots/advanced-calibrate.jpg
:alt: The Calibrate to Census switch on, with the note under it giving the Census count
:class: screenshot
```

With it on, today's population is 108,250, so the default +25,000 gives 133,250 residents instead of 117,818, and every
percentage on the growth slider and in the metrics is measured against the Census base. Residents in the
100-year floodplain rise from 10,086 to 11,765 and the share within a 5-minute walk of a center moves from 19% to
17%. Cities whose estimate is more than 20% above or below the Census (Berkeley and New Haven) open with calibration on. The switch is
absent for a city without a Census count (a live-built city). See
[Population](../concepts/population.md#census-calibration).

## Settings to reproduce this tutorial

| Setting | Value |
|---|---|
| City, level | Boulder, Advanced |
| Plan | Sprawl repair, Clean slate, Growth |
| Profile, new residents | Courtyard city, +25,000 |
| Growth models | Directed aggregation (0.35, 0.80), simulated annealing (1.0, 0.30), gravity and springs (0.60, 0.30); 3 seeds; 4 runs to average |
| Calibrate to Census | On, in step 3 |

## Where next

[Design a transit network](advanced-transit.md), then [hazards](advanced-hazards.md).
