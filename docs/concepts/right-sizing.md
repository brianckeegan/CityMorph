# Right-sizing (overlay)

Right-sizing is an *overlay* on the seven steps: a framework you can switch on alone or together with other
overlays, in the **Overlays** section of the settings panel. It answers a question the seven steps do not ask.
When a city has more street, more pipe and more lots than its residents can support, which parts should it keep,
which should it rebuild, and which should it empty? It is the one framework that subtracts. It follows the
planned-shrinkage literature and Detroit Future City's sorting of neighborhoods into areas to stabilize and areas
to transform (see the [research report](https://github.com/brianckeegan/CityMorph/blob/main/analysis/frameworks/REPORT.md),
section 2.11, and [Alternative frameworks](alternatives.md)).

**The exact rules** are in the model specification: [Right-sizing](../reference/model/rules.md#right-sizing), [Right-sizing a grown city](../reference/model/rules.md#right-sizing-a-grown-city). Decision trees: [Right-sizing: which tier a cell falls in](../reference/model/decisions.md#right-sizing-which-tier-a-cell-falls-in). Fixed values: [Numbers](../reference/model/numbers.md#simoverlaysrightsizets). This page explains the
reasons behind them.

With the overlay off (the default) every result is identical to what it was before it existed;
`web/tests/rightsize.test.ts` checks this on Boulder, Tempe and Madison. The code is
`web/src/sim/overlays/rightsize.ts`, called from Step 5b in `web/src/sim/model.ts` (and from `growth.ts`).

## Settings

| Setting | Range | Default | What it does |
| --- | --- | --- | --- |
| Right-size the city (`rightsize.on`) | on or off | off | Turns the overlay on. Available from Beginner. |
| Share transformed (`rightsize.threshold`) | 5% to 60% | 20% | The share of the cells people live in that is designated *transform*. From Intermediate. |
| Freed land becomes (`rightsize.reuse`) | green space, stormwater, productive, a mix | green space | What the lots of emptied cells become. From Intermediate. |

The settings travel in share links as `rightsize.on`, `rightsize.threshold` and `rightsize.reuse`.

## Distress and the three tiers

Every cell people live in (outside open land and civic grounds) gets a distress score from 0 to 1, the weighted
average of four percentile ranks among those cells (ties share the middle rank):

| Measure | Weight | A cell scores high when |
| --- | --- | --- |
| Residential density | 30% | few people live there |
| Floor area | 20% | the buildings hold little floor |
| Vacant land or parking | 25% | much of it is parking, or the land is vacant or thinly built |
| Street per resident | 25% | its pavement is long relative to the residents it serves |

Land no one lives on, such as parking lots, shopping strips and vacant lots, has no tier. It is the land sprawl repair builds on, and
this overlay leaves it to the other steps.

The cells are ranked by score. The most distressed `threshold` share is **transform**. The next band, as large
as the transform tier or half of what is left, whichever is smaller, is **reinvent**. The rest is **stabilize**.
Percentile ranks make the score relative to the city: it says which cells are thin *for this city*, not
whether any of them is too thin to keep.

The change map (Map colors, *Change*) shows the tiers: transform in dark reddish purple (striped where the cell
empties), reinvent in orange, stabilize in blue. The inspector gives the tier and score for a cell.

## What happens to residents

**With a negative target** (*New residents to welcome* below zero, the shrinking-city provocation of
[issue #121](https://github.com/brianckeegan/CityMorph/issues/121)), the ranking replaces that provocation's
fixed rule (most exposed land first, then least central). The people who leave come from the most distressed cells
first, a whole cell at a time, and the last cell is partly emptied. The population falls by exactly the target.

In either case the transform tier takes no new homes, and [access hubs](fifteen-minute.md#access-hubs-overlay-on-sprawl-repair) stay out of it.

**With a target of zero or more**, the transform tier's residents move into the stabilize tier: consolidation
([issue #116](https://github.com/brianckeegan/CityMorph/issues/116)) by a rule instead of by a share. They are
rehoused in the stabilize tier's remaining room, best sites first, and the rest of the plan places the target on
top. The move is limited to the room the stabilize tier has left after retreat, consolidation and
dispersal are housed, so no one is lost. The population is today's plus the
target.

Retreat, consolidation and dispersal run first, so a resident never moves twice. Moving residents toward the edge
(a negative *Move outlying residents to centers*) works against this overlay: it spreads out the people that this
one tries to gather.

In both cases the buildings in emptied cells are flagged as removed (the red ghosts when zoomed in), as they
are for retreat, and the inspector says why.

## What the freed land becomes

The lots (the cell's land that is not street, open space or water) of every cell that loses residents, less the share its workplaces keep, take the
use that *Freed land becomes* names:

| Use | Counts as | Notes |
| --- | --- | --- |
| Green space | open space | |
| Stormwater land | open space, and the parking on it is lifted | Counts as green stormwater land. With the water overlay on, it stores storm water 15 cm deep, like that overlay's swales, and a mix goes wholly to it |
| Productive landscape | half open space | Gardens, orchards and meadows: cultivated, so counted as half |
| A mix | by what the land is | Low or wet land (in a floodplain, or within 100 m of a stream) to stormwater, sprawl residential lots to production, the rest to green space |

Open space shows up in the green and impervious-cover results, as it does for retreat. The form of the land and
of any buildings that stay follows [Building forms and land use](building-forms.md).

## What it reports

- The cells in each tier, the residents who left or moved, and how many were housed in how many stabilize cells.
- The hectares freed, split by use.
- The street length and service area that could be decommissioned: for each cell that is emptied (at least 95% of
  its residents gone and no workplaces left), its street area at 15 m² per meter of street, and its whole area. (The cities' own
  streets work out at 15 to 17 m² per meter.) These are
  counts of what stops being needed, not a cost, and they say nothing about the cost of removing it.

## Other plans

- **Clean slate:** the overlay is off, and its card is hidden. There is nothing to shrink.
- **Growth:** the plan builds a new city, so there is no one to remove. The overlay applies to the grown city's
  thinnest cells: the transform tier is the thinnest share of the cells that hold residents (few residents, little
  floor, long street per resident). Their homes and workplaces move into the stabilize tier's remaining room. A cell is either emptied
  whole or left alone, and an emptied cell reverts to open land, streets and all. The land freed is that whole cell, and the street and service figures use the
  grown city's own streets. A growth plan averaged over several runs shows this table for the median run.

## Fairness

Planned shrinkage has a contested history, and the model cannot settle that. The case for it is that cities that
lost population cannot maintain infrastructure for their peak footprint, and that low-cost greening of vacant lots
has measurable benefits (Branas et al. 2018, a randomized trial in Philadelphia, found reduced gun violence).
The case against is about who bears it. Schemes that withdraw services from some neighborhoods or move their
residents have fallen mostly on poor and minority neighborhoods that had little say in the matter, and the
evidence for the full program, as opposed to the greening, is thin and contested (Hollander and Németh 2011).

So use it as a what-if, not as a plan. The overlay ranks cells by physical measures and knows nothing about who
lives there, who owns the land, whether people want to stay, or what it would cost them to leave. It shows how many
people move and where they go so that you can ask those questions. A real program would need the consent of the
people it moves, fair compensation, a right of return, and a process that gives residents a voice. Treat the
transform tier as the cells the *physical* picture points to, not the ones that should be emptied.

## Not modeled

- Time. Emptying and rehousing are shown as an end state. A real program takes years.
- Vacancy, tax delinquency and population change over time (tract-level data from the American Community Survey
  could add these); the score uses what is in the city's data today.
- The cost of decommissioning, relocating or greening.
- Who lives where. The overlay never reads income, tenure or race. (The [Who retreats](hazards.md#who-retreats) table reports tenure, rent burden and income for managed retreat only, and not for this overlay.)
