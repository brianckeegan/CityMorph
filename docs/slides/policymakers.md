---
title: What choices could our city make?
subtitle: "{{city_name}} as a worked example for elected officials, boards and senior staff"
footer: City Morph for policymakers. An exploratory simulation, not a forecast or a proposal.
note: An exploratory simulation to support discussion. It is not a forecast, and not a proposal for any site.
---

{{include shared/what-it-is.md}}

## This example asks where {{target_residents}} more residents would live

```stats
today_population | residents today (2020 Census)
today_homes | homes today (model estimate)
today_jobs | jobs today (estimated from buildings)
```

The added residents equal {{target_share}} of today's population. That number is the model's default for trying out choices. It is not a growth projection.

::: notes
The model derives today's homes from the number of residents, and today's jobs from the floor area and type of each building.
:::

{{include shared/how-it-works.md}}

## Repair adds homes near centers without using more land

::::: columns
::: {.column width="46%"}
![Map of Boulder after repair, showing building intensity and a transit network across the existing city](../_static/shots/slides-repair.jpg){width=100%}
:::
::: {.column width="54%"}
- Homes rise from {{today_homes}} to {{repair_homes}}, or from {{today_density}} to {{repair_density}} per developed acre.
- The share of residents within a 5-minute walk of a center rises from {{today_walk}} to {{repair_walk}}.
- Developed land stays at about {{repair_developed}} acres.
:::
:::::

::: source
City Morph, default scenario (Courtyard city). Approach: Tachieva, *Sprawl Repair Manual*, 2010.
:::

## Safe ground moves far more people than the other repair scenarios

| | Today | Courtyard city | Transit corridors | Safe ground |
|:--|--:|--:|--:|--:|
| Residents who move | none | {{repair_moved}} | {{corridor_moved}} | {{safe_moved}} |
| 5-minute walk to a center | {{today_walk}} | {{repair_walk}} | {{corridor_walk}} | {{safe_walk}} |
| Near one of today's bus stops | {{today_bus}} | {{repair_bus}} | {{corridor_bus}} | {{safe_bus}} |
| Open space (acres) | {{today_green}} | {{repair_green}} | {{corridor_green}} | {{safe_green}} |
| In the 100-year floodplain | {{today_flood}} | {{repair_flood}} | {{corridor_flood}} | {{safe_flood}} |

::: source
City Morph scenario cards, each with {{target_residents}} added residents. Flood zones: FEMA.
:::

::: notes
Courtyard city is the default. Transit corridors favors homes along transit. Safe ground keeps more building off hazard land and moves more people out of it. The 5-minute walk is measured today to the city's busiest places and in each scenario to its own centers.
:::

## The kind of plan matters far more than the priorities within it

| | Repair | Clean slate | Growth |
|:--|--:|--:|--:|
| Developed land (acres) | {{repair_developed}} | {{clean_developed}} | {{growth_developed}} |
| Homes per acre | {{repair_density}} | {{clean_density}} | {{growth_density}} |
| 5-minute walk to a center | {{repair_walk}} | {{clean_walk}} | {{growth_walk}} |
| In the 100-year floodplain | {{repair_flood}} | {{clean_flood}} | {{growth_flood}} |
| Who has to move | some | nearly everyone | nearly everyone |

**Clean slate** lays out a new city on the same land. **Growth** lets one take shape by a simple physical rule. Both are yardsticks, not options. They keep the airport and civic land such as schools and hospitals, and ignore every other building, owner and street.

::: source
City Morph at default settings, with the same number of residents in every plan.
:::

::: notes
Clean slate and growth are not proposals. Few residents of the growth plan can walk to a center because that plan has only a few centers.
:::

## The three plans put people in very different places

::::: columns
::: {.column width="33%"}
![Repair: new buildings across the existing city](../_static/shots/slides-repair.jpg){width=100%}

**Repair:** today's city, with more homes near centers.
:::
::: {.column width="33%"}
![Clean slate: compact neighborhoods laid out on a lattice, with open land between and around them](../_static/shots/slides-clean.jpg){width=100%}

**Clean slate:** new neighborhoods laid out to a plan.
:::
::: {.column width="33%"}
![Growth: one dense branching city on the flat ground](../_static/shots/slides-growth.jpg){width=100%}

**Growth:** one simple rule, repeated many times.
:::
:::::

::: source
Yellow marks low buildings, orange mid-size ones and purple the tallest. Lines show the designed transit.
:::

::: notes
All three maps use default settings. The growth map shows one typical run of directed aggregation, and the figures for growth are averages over several runs.
:::

## How many people have to move is a policy choice

```chart title="Residents who move out of hazard land or outlying areas"
Default: a quarter of floodway residents | repair_moved
Safe ground scenario | safe_moved
Everyone on covered hazard land | hazard_moved
Default, plus 20% of outlying residents | consolidate_moved
```

In the model, everyone who moves gets a home elsewhere in the city. In life, moving is costly, the cost falls unevenly and renters may have the least say.

::: source
Covered hazard land: the FEMA floodway, the wildfire transmission zone, the aviation noise contour and buffers around nuisances such as landfills.
:::

::: notes
These counts cover only people the plan asks to move. They leave out people in homes that the drawing replaces with new buildings. Hazard extents are the model's defaults. The app's "Who retreats" table adds renter share and income from the American Community Survey.
:::

## Moving people off hazard land still leaves many in the floodplain

```chart title="Residents in the 100-year floodplain"
Today | today_flood | today
Repair, default | repair_flood
Repair, all covered hazard land moved | hazard_flood
Clean slate | clean_flood
```

By default, a quarter of the people in the floodway move. The floodway is the channel and nearby land that carry the main flow, and the 100-year floodplain around it is far larger. Moving everyone off covered hazard land would still leave {{hazard_flood}} people in the floodplain.

::: source
FEMA National Flood Hazard Layer. Counts: City Morph.
:::

## Three transit designs would put {{net_slime_coverage}} to {{net_fourstep_coverage}} of residents near a new stop

| Design method | Line miles | Stops | Residents near a new stop | Minutes between centers |
|:--|--:|--:|--:|--:|
| Travel demand (four-step) | {{net_fourstep_length}} | {{net_fourstep_stops}} | {{net_fourstep_coverage}} | {{net_fourstep_travel}} |
| Slime mold | {{net_slime_length}} | {{net_slime_stops}} | {{net_slime_coverage}} | {{net_slime_travel}} |
| Optimal transport (default) | {{net_ot_length}} | {{net_ot_stops}} | {{net_ot_coverage}} | {{net_ot_travel}} |

These are sketches of where lines might run. Only the travel-demand method works to a set line length, which is an assumption. None of them estimates service frequency, operating cost or ridership.

::: notes
The three methods are a travel-demand model, a rule copied from how slime molds find food, and a method that makes shared trunk lines cheaper. The slime mold network is the quickest between centers but reaches the fewest residents.
:::

## A decision would need evidence the model does not have

- What would the new homes cost to build and serve, and who would pay?
- Could current residents, especially renters, afford to stay?
- Can water, sewer, schools and emergency services keep up?
- What do zoning law, property owners and neighbors allow?
- What do people who live there want?

::: notes
The model cannot answer these questions. City Morph does report the renter share and income of the people who retreat, but it has no data on prices or affordability.
:::

{{include shared/limits.md}}

{{include shared/data-credits.md}}

{{include shared/try-it.md}}
