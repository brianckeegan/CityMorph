# Advanced: design a transit network

*About fifteen minutes.*

Step 4 designs a transit network for whichever plan is on the map, by one of three methods, and the metrics panel
scores all three on the same plan. This tutorial compares them on repaired Boulder and tries the topology setting.
The background is in [Transit networks](../concepts/transit.md).

```{note}
The screenshots in this tutorial use Metric. A browser set to US English opens the app in Imperial, so your
numbers may read in feet and miles; press the **Metric** or **Imperial** button in the header to change them
(see [Switch units](../howto/units.md)).
```

## What the networks serve

A network serves the city: homes, jobs and centers inside the limits, plus a 1 km band of land beyond them so a
line can cut a corner of the boundary. In sprawl repair the lines follow today's arterials, collectors and
motorways, and stops sit only where a road meets a street people can walk to. On a clean slate or a grown city the
lines run on the planned grid.

## 1. Pick a design

Open **Transit and infrastructure** (Step 4). **Network design** offers:

| Design | Settings (default) |
|---|---|
| **Four-step** | Distance decay 2.0; line budget (55 km for Boulder) |
| **Slime mold** | Attractors: centers (neighbors joined is fixed at 2) |
| **Optimal transport** (the default) | Economy of scale 1.5; trips from the centers |

All three share **Topology**: 0 routes crosstown trips through the core (hub and spoke), 1 links the town centers
directly (a wheel); the default is 0.5.

```{image} ../_static/shots/advanced-transit-fourstep.jpg
:alt: The four-step transit network on the repaired Boulder plan
:class: screenshot
```

```{image} ../_static/shots/advanced-transit-slime.jpg
:alt: The slime mold transit network on the repaired Boulder plan
:class: screenshot
```

The map draws the active design as named routes. Each of the six busiest is colored and labeled (R1, R2 and so on)
and any others are dark; width shows how much a route carries, in five steps. Symbols mark stops, terminals and
transfers. Changing a network setting rebuilds only the network; the plan underneath does not move.

## 2. Compare the three

The metrics panel's **Transit network** table scores each design on the same plan; click a column to make it the
active one.

```{image} ../_static/shots/advanced-network-table.jpg
:alt: The table that compares the three transit network designs
:class: screenshot
```

On Boulder, Courtyard city, +25,000 at the default settings:

| Measure | Four-step | Slime mold | Optimal transport |
|---|---|---|---|
| Line length | 53 km | 32 km | 32 km |
| Stops | 59 | 38 | 42 |
| Residents within 400 m of a stop | 58% | 48% | 45% |
| Center to center (door to door) | 23.3 min | 18.7 min | 24.1 min |
| Crosstown (hub to hub) | 28.2 min | 22.3 min | 28.8 min |
| Slowdown if a link fails | +22% | +28% | +55% |
| Share of branch points | 6% | 5% | 4% |

The four-step model spends its budget on the busiest corridors, so it reaches the most people and is the sturdiest,
at about two thirds more line than the others. The budget is the length of the lines as drawn on the
streets; here the 55 km slider gives 53 km of line. The slime mold is lean: the fastest between centers, at about
three-fifths of the four-step length. Optimal transport consolidates trips onto trunks; here it has the
lowest coverage, the longest trips between centers and the biggest slowdown if a link fails. Each network also records how many of its links had to fall back to a straight segment because no road route existed; at these
settings none does.

## 3. Tune a design

- **Four-step:** raise the line budget to reach more people at the cost of length; lower distance decay to send
  more trips across the region.
- **Slime mold:** each attractor is joined to its 2 nearest neighbors (there is no control for this number; it
  never changed the network by more than a hair). Attractors can be the plan's centers or the peaks of where people live.
- **Optimal transport:** economy of scale 1 gives direct lines; toward 2 trips consolidate onto fewer, branching
  trunks. Trips can start at the centers or at every home.
- **Topology:** slide toward hub to hub to add a ring linking the town centers; crosstown time falls and fewer
  crosstown trips pass through the core. Crosstown links are dashed on the map.

- **Keep today’s frequent network** (Step 4, sprawl repair; off by default) keeps the frequent lines that run now
  and adds the designed ones to them. The design itself does not change: a designed line that already follows a frequent one is
  not drawn twice. On Boulder the optimal transport network becomes 62 km with 71 stops, and
  residents within 400 m of a stop rise from 45% to 59%; four-step reaches 63% (78 km) and slime mold 60% (59 km). The rise is by
  construction, because today’s stops now count.
- **Favor frequent transit** (Step 3, sprawl repair; off by default) makes the model prefer centers near today’s
  frequent stops. It acts fully with *Terrain only* or *Blend* siting; with *Existing activity* it only reorders today’s clusters.

The networks are sketches for comparing methods, not service plans: no frequencies, transfers or capacity limits.

## Settings to reproduce this tutorial

| Setting | Value |
|---|---|
| City, level, plan | Boulder, Advanced, Sprawl repair |
| Profile, new residents | Courtyard city, +25,000 |
| Network design | Four-step, Slime mold, Optimal transport (each at its defaults) |
| Topology | 0.5 (the default) |

## Where next

[Hazards: retreat and flood mitigation](advanced-hazards.md).
