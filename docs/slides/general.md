---
title: Where could new neighbors live?
subtitle: Sprawl repair in {{city_name}}, shown on a map
footer: City Morph. An exploratory simulation, not a forecast or a proposal.
note: An exploratory simulation. It is not a forecast, and not a proposal for any real place.
---

{{include shared/what-it-is.md}}

## Sprawl is land where almost every errand needs a car

Sprawl spreads homes, shops and jobs apart. Streets often dead-end, and large parking lots sit between buildings.

**Sprawl repair** works with what is there:

- It adds homes and shops near a few walkable centers.
- It keeps most new building away from creeks, flood zones and steep hills.
- It links the centers with transit.

::: source
The idea of repairing sprawl: Galina Tachieva, *Sprawl Repair Manual*, Island Press, 2010.
:::

## Today, South Broadway has low buildings and wide parking lots

::::: columns
::: {.column width="74%"}
![South Broadway today, seen from above: large flat buildings and open pavement by the creek, with streets of houses behind](../_static/shots/slides-before.jpg){width=100%}
:::
::: {.column width="26%"}
**Gray:** buildings that stand today.

**Blue:** the creek and mapped flood hazard.
:::
:::::

::: notes
Buildings and streets are from OpenStreetMap. Flood hazard is from the FEMA National Flood Hazard Layer.
:::

## In one version of repair, new blocks fill a shopping area

::::: columns
::: {.column width="74%"}
![The same view after repair: rows of new green buildings fill the shopping area and nearby blocks, the buildings they replace are striped red, and a few houses in the flood channel are tinted light red](../_static/shots/slides-after.jpg){width=100%}
:::
::: {.column width="26%"}
**Green:** new buildings.

**Striped red:** buildings they replace.

**Light red:** homes some would leave over flooding.

**Blue:** flood hazard. The default settings limit new building there but do not rule it out.
:::
:::::

::: notes
Default settings, the same camera as the slide before. The building shapes are illustrations of floor area, not designs. Some of the buildings replaced are homes, and the model does not count the people in them as displaced. Some new buildings stand on mapped flood land at the edge of the creek: a good place to ask what the rules should be. The Safe ground scenario is stricter. The dashed line is a possible transit line.
:::

## The model protects some land and fills the rest near centers

1. It marks land to protect: floodways, creeks, lakes, steep slopes and views.
2. It picks centers, places within a short walk of many people.
3. It adds homes close to those centers first.
4. It draws transit lines to link them.

You can change the priorities and watch the map change.

::: notes
This is a plain version of the manual's seven regional steps. The manual is by Galina Tachieva (Island Press, 2010).
:::

## {{city_name}} could add neighbors without using new land

```stats
target_residents | more residents in this example, on top of {{today_population}} today
repair_developed | acres of developed land after repair, about the same as today
repair_moved | people would move out of the floodway, and be housed elsewhere
```

::: source
City Morph at its default settings. Today's residents: 2020 Census.
:::

::: notes
{{target_residents}} is the default in the model, not a forecast. Developed land stays about the same because new buildings go on land that is already developed.
:::

## More people could walk to a center, but most still could not

```chart title="Share of residents within a 5-minute walk of a center" max="1"
Today | today_walk | today
After repair | repair_walk
```

A 5-minute walk is about a quarter mile. A center here is one of the places the model picks for new homes and shops.

::: source
City Morph at its default settings. These are model results, not measurements.
:::

::: notes
Source: City Morph. Walking distance is measured along streets to the centers chosen for the repair plan, both today and after.
:::

## Change has costs, and they fall on some people more

- Some households near the creek would be asked to move.
- People near the centers would see new, taller buildings and more neighbors.
- Construction takes years, and someone has to pay for it.
- The model cannot say what homes would cost, or whether current renters could stay.

::: notes
Ask the room who would gain and who would bear the cost. The model can inform that talk but cannot settle it.
:::

## A city could also choose a very different path

::::: columns
::: {.column width="33%"}
![Map of Boulder repaired: new buildings in places across the existing city](../_static/shots/slides-repair.jpg){width=100%}

**Repair** what is there.
:::
::: {.column width="33%"}
![Map of Boulder laid out from nothing: clusters of compact neighborhoods with open land around them](../_static/shots/slides-clean.jpg){width=100%}

**Start over**, as a thought experiment. Everyone would move.
:::
::: {.column width="33%"}
![Map of Boulder grown by a simple rule: one dense branching city](../_static/shots/slides-growth.jpg){width=100%}

**Grow without a plan**, by a simple rule. Also a thought experiment.
:::
:::::

::: source
Yellow is low buildings, orange is mid-size and purple is the tallest. Lines are the designed transit.
:::

{{include shared/limits.md}}

{{include shared/data-credits.md}}

{{include shared/try-it.md}}
