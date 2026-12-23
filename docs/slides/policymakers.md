---
title: What choices could our city make?
subtitle: "{{city_name}} as a worked example for elected officials, boards and senior staff"
footer: City Morph for policymakers. An exploratory simulation, not a forecast or a proposal.
note: An exploratory simulation to support discussion. It is not a forecast, and not a proposal for any site.
---

{{include shared/what-it-is.md}}

## The question here is where {{target_residents}} more residents would live

```stats
today_population | residents today (2020 Census)
today_homes | homes today (model estimate)
today_jobs | jobs today (estimated from buildings)
```

The added residents are {{target_share}} of today's population. This is the model's default for trying out choices, not a growth projection.

::: notes
Homes today is the model's count of dwellings, derived from residents. Jobs come from building floor area and type.
:::

{{include shared/how-it-works.md}}

## Repair adds homes near centers without using more land

::::: columns
::: {.column width="46%"}
![Map of Boulder after repair, showing building intensity and a transit network across the existing city](../_static/shots/slides-repair.jpg){width=100%}
:::
::: {.column width="54%"}
- Homes: {{today_homes}} to {{repair_homes}}
- Homes per acre: {{today_density}} to {{repair_density}}
- Within a 5-minute walk of a center: {{today_walk}} to {{repair_walk}}
- Developed land: {{repair_developed}} acres, about the same as today
:::
:::::

::: source
City Morph, default scenario (Courtyard city). Approach: Tachieva, *Sprawl Repair Manual*, 2010.
:::

## Within repair, priorities mostly change who has to move

| | Today | Courtyard city | Transit corridors | Safe ground |
|:--|--:|--:|--:|--:|
| Residents who move | none | {{repair_moved}} | {{corridor_moved}} | {{safe_moved}} |
| 5-minute walk to a center | {{today_walk}} | {{repair_walk}} | {{corridor_walk}} | {{safe_walk}} |
| Near a bus stop | {{today_bus}} | {{repair_bus}} | {{corridor_bus}} | {{safe_bus}} |
| Open space (acres) | {{today_green}} | {{repair_green}} | {{corridor_green}} | {{safe_green}} |
| In the 100-year floodplain | {{today_flood}} | {{repair_flood}} | {{corridor_flood}} | {{safe_flood}} |

::: source
City Morph scenario cards, each with {{target_residents}} added residents. Flood zones: FEMA.
:::

::: notes
Courtyard city is the default. Transit corridors favors homes along transit. Safe ground avoids hazard land more strongly and moves more people out of it.
:::

## The kind of plan matters far more than the priorities within it

| | Repair | Clean slate | Growth |
|:--|--:|--:|--:|
| Developed land (acres) | {{repair_developed}} | {{clean_developed}} | {{growth_developed}} |
| Homes per acre | {{repair_density}} | {{clean_density}} | {{growth_density}} |
| 5-minute walk to a center | {{repair_walk}} | {{clean_walk}} | {{growth_walk}} |
| In the 100-year floodplain | {{repair_flood}} | {{clean_flood}} | {{growth_flood}} |
| Who has to move | some | nearly everyone | nearly everyone |

**Clean slate** lays out a new city on the same land. **Growth** lets one take shape by a simple physical rule. Both are yardsticks, not options: they set aside today's buildings, owners and streets, and keep only civic land such as schools and hospitals.

::: source
City Morph at default settings, same number of residents in every plan.
:::

::: notes
Do not read clean slate or growth as proposals. The walk figure for growth is low because it builds around few centers.
:::

## The three plans put people in very different places

::::: columns
::: {.column width="33%"}
![Repair: new buildings across the existing city](../_static/shots/slides-repair.jpg){width=100%}

**Repair:** the city you have, with more near centers.
:::
::: {.column width="33%"}
![Clean slate: compact neighborhoods laid out on a lattice, with open land between and around them](../_static/shots/slides-clean.jpg){width=100%}

**Clean slate:** planned neighborhoods, built new.
:::
::: {.column width="33%"}
![Growth: one dense branching city on the flat ground](../_static/shots/slides-growth.jpg){width=100%}

**Growth:** one rule, repeated many times.
:::
:::::

::: source
Yellow is low buildings, orange is mid-size and purple is the tallest. Lines are the designed transit.
:::

::: notes
Maps are screenshots at default settings. Growth is directed aggregation averaged over several runs.
:::

## Who has to move is a policy choice with a visible size

```chart title="Residents who move out of hazard land or outlying areas"
Default: a quarter of floodway residents | repair_moved
Safe ground scenario | safe_moved
Everyone on covered hazard land | hazard_moved
Default, plus 20% of outlying residents | consolidate_moved
```

Everyone who moves is housed again in the model. In life, moving is costly and unevenly shared, and renters may have the least say.

::: notes
Hazard land here means the FEMA floodway, the wildfire transmission zone and nuisance buffers at their default extents. The app's "Who retreats" table adds renter share and income from the American Community Survey.
:::

## Clearing the floodway leaves many in the floodplain

```chart title="Residents in the 100-year floodplain"
Today | today_flood | today
Repair, default | repair_flood
Repair, all covered hazard land moved | hazard_flood
Clean slate | clean_flood
```

The default retreat covers only the floodway, the channel that carries the deepest water. The wider 100-year floodplain is far larger.

::: source
FEMA National Flood Hazard Layer; City Morph counts.
:::

## Transit designs trade coverage against length and speed

| Design method | Line miles | Stops | Near a stop | Minutes between centers |
|:--|--:|--:|--:|--:|
| Travel demand (four-step) | {{net_fourstep_length}} | {{net_fourstep_stops}} | {{net_fourstep_coverage}} | {{net_fourstep_travel}} |
| Slime mold | {{net_slime_length}} | {{net_slime_stops}} | {{net_slime_coverage}} | {{net_slime_travel}} |
| Optimal transport (default) | {{net_ot_length}} | {{net_ot_stops}} | {{net_ot_coverage}} | {{net_ot_travel}} |

These are sketches of where lines might run. They say nothing about service frequency, operating cost or ridership.

::: notes
The names are three ways to draw a network: a travel-demand model, a rule copied from how slime molds find food, and a method that makes shared trunks cheaper. Each has its own line budget, so lengths differ.
:::

## A decision would need evidence the model does not have

- What would it cost to build and serve, and who would pay?
- Could current residents, especially renters, afford to stay?
- Can water, sewer, schools and emergency services keep up?
- What do zoning law, property owners and neighbors allow?
- What do people who live there want?

::: notes
These questions fall outside the model. City Morph reports who retreats by renter share and income, but not prices or affordability.
:::

{{include shared/limits.md}}

{{include shared/data-credits.md}}

{{include shared/try-it.md}}
