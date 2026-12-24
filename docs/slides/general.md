---
title: Where could new neighbors live?
subtitle: Sprawl repair in {{city_name}}, shown on a map
footer: City Morph. An exploratory simulation, not a forecast or a proposal.
note: An exploratory simulation. It is not a forecast, and not a proposal for any real place.
---

{{include shared/what-it-is.md}}

## Sprawl is land where almost every errand needs a car

In sprawl, homes, shops and jobs sit far apart. Streets often dead-end, and large parking lots separate the buildings.

**Sprawl repair** works with what is there. In City Morph, it aims to:

- add homes and shops near a few walkable centers
- keep most new building away from creeks, flood zones and steep hills
- link the centers with transit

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

## In one version of repair, new buildings fill a shopping area

::::: columns
::: {.column width="74%"}
![The same view after repair: rows of new green buildings fill the shopping area and nearby blocks, the buildings they replace are striped red, and a few houses in the flood channel are tinted light red](../_static/shots/slides-after.jpg){width=100%}
:::
::: {.column width="26%"}
**Green:** new buildings.

**Striped red:** buildings they replace.

**Light red:** homes some would leave because of flooding.

**Blue:** flood hazard. By default, new building here is limited but not banned.
:::
:::::

::: notes
This is the same view as the slide before, at default settings. The building shapes illustrate floor area and are not designs. Some of the buildings replaced are homes, and the model does not count the people in them as moving. Some new buildings stand on mapped flood land at the edge of the creek, which makes this a good place to ask what the rules should be. The Safe ground scenario is stricter. The dashed line is a possible transit line.
:::

{{include shared/how-it-works.md}}

## {{city_name}} could add neighbors without using new land

```stats
target_residents | more residents in this example, on top of {{today_population}} today
repair_developed | acres of developed land after repair, about the same as today
repair_moved | people would leave the floodway for homes elsewhere in the city
```

::: source
City Morph at its default settings. Today's residents: 2020 Census.
:::

::: notes
The {{target_residents}} is the model's default and is not a forecast. Developed land stays about the same because the new buildings go on land that is already developed.
:::

## More people could walk to a center, but most still could not

```chart title="Share of residents within a 5-minute walk of a center" max="1"
Today | today_walk | today
After repair | repair_walk
```

A 5-minute walk is about a quarter mile. Today's centers are the city's busiest places. After repair, they are the places the model picks for new homes and shops.

::: source
City Morph at its default settings. Both shares are model results, not measurements.
:::

::: notes
Walking distance is measured along streets. The model compares the plan's centers with the same number of busy places today.
:::

## Change would cost some people more than others

- Some households near the creek would be asked to move.
- People near the centers would live beside taller buildings and more neighbors.
- Construction would take years, and someone would have to pay for it.
- The model cannot say what homes would cost or whether current renters could stay.

::: notes
Ask the room who would gain and who would bear the cost. The model can inform that conversation but cannot settle it.
:::

## Repair is modest beside two thought experiments

::::: columns
::: {.column width="33%"}
![Map of Boulder repaired: new buildings in places across the existing city](../_static/shots/slides-repair.jpg){width=100%}

**Repair** what is there.
:::
::: {.column width="33%"}
![Map of Boulder laid out from nothing: clusters of compact neighborhoods with open land around them](../_static/shots/slides-clean.jpg){width=100%}

**Start over** on the same land. Nearly everyone would move.
:::
::: {.column width="33%"}
![Map of Boulder grown by a simple rule: one dense branching city](../_static/shots/slides-growth.jpg){width=100%}

**Grow without a plan**, by one simple rule. Again, nearly everyone would move.
:::
:::::

::: source
Yellow marks low buildings, orange mid-size ones and purple the tallest. Lines show the designed transit.
:::

{{include shared/limits.md}}

{{include shared/data-credits.md}}

{{include shared/try-it.md}}
