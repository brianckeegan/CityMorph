# Clustering (an overlay)

Clustering is an **overlay**: a layer that stacks on the [seven steps](seven-steps.md) and on the other
overlays ([alternatives](alternatives.md)). It sets **how new, denser development sits relative to itself**, from
*spread out* (new density pushed apart as gentle infill across many neighborhoods) to *clustered* (new density pulled
together into a few intense nodes), and it anchors the clustering on **transit routes**. The code is
`web/src/sim/overlays/cluster.ts`, with the transit anchor in `web/src/sim/transitAnchor.ts`.

**The exact rules** are in the model specification: [Transit anchor](../reference/model/rules.md#transit-anchor), [Spread out or cluster](../reference/model/rules.md#spread-out-or-cluster), [Cluster the density of new blocks](../reference/model/rules.md#cluster-the-density-of-new-blocks). Decision trees: [How clustering moves floor area in sprawl repair](../reference/model/decisions.md#how-clustering-moves-floor-area-in-sprawl-repair). Fixed values: [Numbers](../reference/model/numbers.md#simoverlaysclusterts). This page explains the
reasons behind them.

Unlike the other overlays it has no switch. One slider, at every level, runs from -1 (*Spread out*) through 0
(*As today*, the overlay does nothing) to +1 (*Clustered on transit*). A pull of 0 gives exactly the plan the seven
steps give, in every plan (`web/tests/cluster.test.ts` checks it on Boulder, Tempe and Madison).

## Two ideas of density

The choice is among the oldest in regional planning.

- **Gentle density** and the *missing middle* spread modest increases (accessory units, duplexes, small apartment
  houses) over many neighborhoods. Change in each place is small, and no neighborhood takes most of it.
- **Nodal transit-oriented development** (Calthorpe, *The Next American Metropolis*, 1993) gathers density at
  stations and along main streets, where frequent transit and walkable shops can serve it. The density, diversity and
  design that shorten trips (the "3 Ds" of Cervero and Kockelman, 1997) are strongest at the nodes.

Each has costs, and the overlay shows them rather than choosing:

- **Clustering** supports frequent transit and walkable main streets, but concentrates change, and the pressure that
  comes with it on rents and on the people who live there, in fewer neighborhoods.
- **Spreading out** spreads change thinly, but it cannot support frequent service on its own (a few new homes on
  every block do not fill a bus), and it can leave transit lines without riders.

## The settings

| Setting | Range | Default | Level |
| --- | --- | --- | --- |
| Spread out or cluster (`cluster.pull`) | -1 to +1 | 0 (as today) | Beginner |
| Follow transit (`cluster.transit`) | 0 to 1 | 0.7 | Intermediate |
| Reach of the pull (`cluster.reach`) | 200 to 2,000 m | 800 m | Advanced |

*Follow transit* sets how much of the pull follows transit. At 0 new density gathers or spreads by itself, with no
regard to routes. At 1 it gathers only along routes and around stops; when spreading out, it still prefers cells near
some stop, so new homes spread across the transit network and not into car-only land. *Reach* is how far one site's
pull or push carries, along the street grid or the transit line. See the [settings reference](../reference/settings.md).

## Sprawl repair

Step 5c places new floor greedily, best site first, by a score for each cell (its *suitability*) that does not depend
on where other new floor has gone. With a pull, the allocation runs in 12 batches, and each batch ranks the cells again
with what the earlier batches changed:

- **Clustered** (pull > 0). A cell gains suitability in proportion to how much new floor is already near it
  (`1 - exp(-S)`, where S is the new floor within reach, weighted by distance). With *Follow transit* above 0 that
  crowding is measured on the **route network** instead of a plain radius: a node of new floor raises the cells further
  along the same line and around the next stops, so density forms nodes strung along corridors, "beads on a string",
  rather than blobs. A fixed anchor (closeness to a stop or a line) also counts, from the first batch.
- **Spread out** (pull < 0). A cell loses suitability near new floor, most within a **soft minimum spacing** of 40% of
  the reach, and no site takes more than part of its capacity (35% at -1) until the last batch is placed, so the floor spreads thin. What
  the caps leave over fills in wherever the last ranking puts it. With *Follow transit* above 0 the anchor still counts, and a cell off the
  network counts as crowded by the new floor around it, so following transit more closely always leaves fewer homes far from it.
- **Zero**. The single pass that was always there. The code does not even run the batches.

Every resident is placed either way: the overlay moves where the floor goes, not how much there is. With *Build out the zoning*
the slider has no effect in sprawl repair, because every site fills.

### The route network

Where the bundle has today's frequent transit ([#159](https://github.com/brianckeegan/CityMorph/issues/159)), the
anchor is the **frequent lines** and their stops (the lines in `frequent.json`, and each cell's walk to a stop,
`d_freq`). For a city without it, the anchor is **every stop**, found as the cells where the walk to a stop
(`d_bus`) is smallest, each joined to its few nearest neighbors. The lines become a graph with a node about every 150 m,
joined where two lines meet, and the pull between two nodes is `exp(-d / reach)` over their distance *along* it,
counted out to 2.5 reach. The graph and its distances are built once per city (and per reach) and cached, so the
overlay adds about 20 ms to a Boulder run and about 100 ms to a Madison one in sprawl repair.

## Clean slate and growth

These two plans build a new city from bare land, and have no greedy pass to iterate. The same anchor reshapes them,
from the plan's own corridors and stops (`transitNetwork`, `corridorStops`; in growth, the corridors between the seeds):

- **Clean slate.** The planned density of each block is tilted by e^(2.2 *pull* (*a* - *ā*)), where *a* is how close the
  block is to a stop (blended with how close it is to its center, by *Follow transit*) and *ā* is the plan's average, so
  clustered piles the massing toward the planned corridor stops. Spread out flattens the density gradient: each block's
  density moves toward the plan's average by up to 70%. The blocks together still house as many people as
  before, so clustering saves land by putting homes nearer the stops, not by building more. The target is still met, with fewer or more neighborhoods.
- **Growth.** The sites the city grows onto are weighted toward the corridors between the seeds (clustered: a linear or
  star city) or away from them (spread out: evenly between them), and once the city has grown, the density of its blocks is tilted as in the
  clean slate, with the same room for residents. If that leaves too little room for workplaces, the city grows on and its density is tilted again, so spreading
  out takes more land. Density rises above the plan's own only when the land growth can reach has run out, as with a pull of 0. At *Follow transit* 0, a pull makes directed aggregation compact (less branching toward open land) and a push makes it
  branch out. In annealing and gravity the overlay mostly moves the density of the blocks, and weights sites only if the city must
  still grow outward after it is laid out.

## What the note reports

The note under the card (Intermediate and up) reports where the new floor went. It shows with a pull of 0 too, so the
slider has a "today":

- the number of **nodes**: groups of adjacent cells (8-connected) that each gain at least 0.3 of floor area
  ratio, the share of the new floor they hold together, and the share the largest holds. A plan spread thinly enough has few
  nodes too, because few cells reach that much floor; the share they hold together tells the two apart (Tempe at -1: 1 node
  with 0.2% of the new floor);
- the share of **new homes within a 5-minute walk of frequent transit** (a quarter mile, in the active units): today's
  frequent stops in sprawl repair, and the plan's own stops in the other two plans (every bus stop where the bundle has
  no frequent data);
- the **concentration** of the new floor across neighborhoods, a Gini index over blocks about 500 m square: 0 for the
  same floor in every block, toward 1 for all of it in one.

In a clean slate or a grown city, all of the city is new, so these describe the whole plan, and its node count follows
the plan's lattice more than the pull. The concentration index is the clearer signal there. On a clean slate developed land
falls as the pull rises (Tempe: 6,560 ha at -1, 6,140 at 0, 5,540 at +1). In a grown city it is not a reliable signal: spreading out uses more land in most
cities, but clustering along corridors can stretch the city out and use as much land as no pull at all (Madison). On Boulder at the defaults, in sprawl repair, moving the pull from -1 to +1 takes the node count from
about 37 to about 7, the largest node's share of new floor from 18% to 51%, and the concentration index from 0.89
to 0.97.

## What it does not model

It moves where the plan puts the floor area it already houses. It does not ask whether a node would sell, what the
displacement pressure on the people living near it would be, or whether the transit would really come. A node
the overlay builds is a place the plan is *ready* for frequent service, not a service the model provides. The *Gather new buildings on fewer blocks (drawing)* slider (Step 5, from Intermediate) is a different thing: it changes only how the
same floor area is drawn on blocks in the zoomed-in view, and moves no homes or jobs.
