---
title: How City Morph works, and how far to trust it
subtitle: "{{city_name}} as a worked example for planners and researchers"
footer: City Morph for planners and researchers. An exploratory simulation, not a forecast or a proposal.
note: An exploratory simulation. It is not a forecast, and not a proposal for any real site.
---

{{include shared/what-it-is.md}}

## The repair plan follows the manual's seven regional steps

| Step | What the model does |
|:--|:----------|
| 1. Repair domains | Classifies each cell by land use and street connectivity |
| 2. Preservation | Penalizes hazards and landscape features, and caps height in view corridors |
| 3. Commercial nodes | Chooses and ranks centers |
| 4. Transit | Raises suitability near stops and designs a network |
| 5. Repair targets | Assigns transect zones and fills the most suitable cells first |
| 6. Transfer of rights | Moves residents off hazard land and into center walk sheds |
| 7. Sector map | Assigns SmartCode sectors |

::: source
Tachieva, *Sprawl Repair Manual*, 2010, chapter 3; City Morph documentation, "The seven regional steps".
:::

## Each one-hectare cell carries land, hazard and population data

- **Residents:** 2020 Census block counts, placed within each block by residential floor area.
- **Jobs:** building floor area divided by a space-per-job figure for each building type.
- **Land and walking:** OpenStreetMap land use and streets, with walking distance measured on the network.
- **Hazards:** FEMA flood zones, USFS wildfire zones, DOT aviation noise and buffers around nuisances.
- **Terrain:** slope and hilltops from the USGS elevation model.

::: source
City Morph documentation, "The data pipeline" and "Data and credits".
:::

## Protections compound, so several weak ones can act like a strong one

::: {.equation alt="keep equals the product over features f of one minus the clamped value of weight times sensitivity, times exposure; penalty equals one minus keep"}
$$\text{keep} = \prod_f \left(1 - \operatorname{clamp}(w_f \cdot s)\; e_f\right), \qquad \text{penalty} = 1 - \text{keep}$$
:::

- *w*~f~: weight of feature *f*, from 0 (ignore) to 1 (prohibit).
- *s*: the scenario's terrain sensitivity.
- *e*~f~: the cell's exposure to the feature, from 0 to 1.

The features include floodplains, creek and lake setbacks, steep slopes, hilltops, wildfire land and nuisances. View corridors work differently: they cap height and leave the land buildable.

::: source
City Morph documentation, "The seven regional steps", step 2.
:::

## Walking distance to centers sets each cell's zone

| Center tier | T6 within (m) | T5 within (m) | T4 within (m) | Reach (m) |
|:--|--:|--:|--:|--:|
| Core | {{ring_core_t6}} | {{ring_core_t5}} | {{ring_core_t4}} | {{ring_core_reach}} |
| Town center | none | {{ring_town_t5}} | {{ring_town_t4}} | {{ring_town_reach}} |
| Neighborhood center | none | {{ring_neighborhood_t5}} | {{ring_neighborhood_t4}} | {{ring_neighborhood_reach}} |

A cell takes the highest zone that any center gives it, and T3 beyond every ring. Natural and reserved land, strong penalties and bus stops then change some zones. The plan uses {{centers_count}} centers in {{city_name}} at default settings.

::: source
Ring distances are assumptions of the model. The zones follow the SmartCode's transect.
:::

::: notes
T1 is natural, T2 reserved, T3 sub-urban, T4 general urban, T5 urban center, T6 urban core.
:::

## Floor area or height limits each cell, and protections cut it further

::: {.equation alt="limit equals the smaller of floor area ratio times k and stories times coverage times net land, times buildable share, times one minus penalty, times cell area; room equals the larger of zero and limit minus existing floor area"}
$$\begin{aligned}
\text{limit} &= \min\left(\text{FAR}\cdot k,\ \text{stories}\cdot\text{coverage}\cdot\text{net}\right)\cdot \text{buildable}\cdot(1-\text{penalty})\cdot A \\
\text{room} &= \max\left(0,\ \text{limit} - \text{existing}\right)
\end{aligned}$$
:::

| Zone | Floor area ratio | Stories | Coverage | Residential share |
|:--|--:|--:|--:|--:|
| T3 | {{t3_far}} | {{t3_stories}} | {{t3_coverage}} | {{t3_residential}} |
| T4 | {{t4_far}} | {{t4_stories}} | {{t4_coverage}} | {{t4_residential}} |
| T5 | {{t5_far}} | {{t5_stories}} | {{t5_coverage}} | {{t5_residential}} |
| T6 | {{t6_far}} | {{t6_stories}} | {{t6_coverage}} | {{t6_residential}} |

::: source
Gross figures over a whole cell, including streets. *k* is the intensity setting; *A* is the cell area.
:::

## New residents fill the most suitable cells first

::: {.equation alt="suitability is a weighted sum of access, transit, repair potential and connectivity, minus a multiple of the penalty"}
$$\text{suit} = {{w_access}}\,\text{access} + {{w_transit}}\,\text{transit} + {{w_potential}}\,\text{potential} + {{w_connectivity}}\,\text{connectivity} - {{w_penalty}}\,\text{penalty}$$
:::

- New homes are {{unit_size}} m² gross, with {{household_size}} people per household.
- At default settings, all {{target_residents}} added residents find room. When they do not, the app reports the shortfall and the limit behind it.
- The weights are judgments and have not been fitted to data.

::: source
City Morph documentation, "The seven regional steps", step 5; code in web/src/sim/model.ts.
:::

## Three transit methods give networks of different length and reach

| Method | Basis | Line miles | Residents near a new stop |
|:--|:----|--:|--:|
| Four-step | Gravity trips, shortest paths | {{net_fourstep_length}} | {{net_fourstep_coverage}} |
| Slime mold | Links among nearest attractors | {{net_slime_length}} | {{net_slime_coverage}} |
| Optimal transport | Flows with economy of scale | {{net_ot_length}} | {{net_ot_coverage}} |

All three serve trips inside city limits and, in repair, follow today's arterial and collector roads. Only four-step has a line budget, and the objectives differ, so the table is not a controlled comparison.

::: source
Kay et al., *Scientific Reports* 12:1322, 2022; Leite and De Bacco, *Nature Communications* 15:7981, 2024.
:::

## Every result traces back through the same steps

```graph plan="repair" title="How the quantities in sprawl repair feed each other" without="Blue-green network; Calm street cells; Access hubs; Right-sizing tiers; Transit anchor"
```

An arrow means the model uses one quantity to compute the next. The graph leaves out overlays, hazard maps and any link that a longer path implies.

::: source
Drawn from the model specification: City Morph documentation, "Model specification".
:::

::: notes
The documentation page behind this slide has a lookup that lists what any setting, number, data field or figure depends on. The land penalty reaches furthest, into site choice, zones, room and rank. The transit network is drawn last, so it follows the plan. Today's bus stops do shape the plan, through rank and zones.
:::

## What stands on a cell today decides its domain

```tree id="repair-domain" title="What kind of land is this cell today? The first test that fits decides"
```

::: source
Drawn from the model specification: City Morph documentation, "Decision trees". The thresholds are assumptions.
:::

## Starting over puts more homes on each developed acre

::::: columns
::: {.column width="33%"}
![Sprawl repair of Boulder, colored by transect zone](../_static/shots/slides-repair.jpg){width=100%}

**Repair:** {{repair_density}} homes per acre.
:::
::: {.column width="33%"}
![Clean slate: neighborhoods on a half-mile lattice around a civic core](../_static/shots/slides-clean.jpg){width=100%}

**Clean slate:** {{clean_density}} homes per acre.
:::
::: {.column width="33%"}
![Growth by directed aggregation: a connected branching city](../_static/shots/slides-growth.jpg){width=100%}

**Growth:** {{growth_density}} homes per acre.
:::
:::::

Clean slate and growth keep only civic land and the airport. Neither is a proposal.

::: source
Witten and Sander, *Physical Review Letters* 47:1400, 1981; Batty and Longley, *Fractal Cities*, 1994.
:::

::: notes
Growth here is directed aggregation. The density shown is the mean of several seeded runs, and the map shows one of them.
:::

## The hazard layers have blind spots that matter for retreat

- **Wildfire:** the layer misses wind-driven grass fires. In the 2021 Marshall Fire, {{marshall_low_bp}} of the burned land on the {{city_name}} map was in the lowest 70% of burn probability.
- **Flood:** FEMA has mapped {{flood_mapped}} of the {{city_name}} extent. A terrain estimate fills the gaps, but it is only a screening aid. Across cities it finds {{est_recall_low}} to {{est_recall_high}} of FEMA's 100-year cells.
- **Aviation noise:** the federal map omits several small airfields.

::: source
City Morph documentation, "Validation of the hazard and nuisance layers". The wildfire check covers two fires, so it is a check and not a calibration.
:::

## A few land-exclusion settings decide most of the map

- The strongest settings include the industry buffer, the nuisance retreat share, terrain sensitivity and the wildfire and flood extents.
- Many settings do little on their own.
- Growth models are noisy. One run cannot separate the effect of a setting from chance, so the app averages several.
- The analysis shows which settings move the results. It does not test whether the results are right.

::: source
City Morph sensitivity analysis (analysis/sensitivity/REPORT.md), for Boulder, Tempe and Madison. Run on an earlier version, before the Census population counts.
:::

{{include shared/limits.md}}

{{include shared/data-credits.md}}

{{include shared/try-it.md}}

## Backup slides {.divider}

Detail for questions.

## Backup: the plans side by side at default settings

| Measure | Today | Repair | Clean slate | Growth |
|:--|--:|--:|--:|--:|
| Residents | {{today_population}} | {{repair_population}} | {{clean_population}} | {{growth_population}} |
| Homes | {{today_homes}} | {{repair_homes}} | {{clean_homes}} | {{growth_homes}} |
| Jobs (estimated) | {{today_jobs}} | {{repair_jobs}} | {{clean_jobs}} | {{growth_jobs}} |
| Developed land (acres) | {{today_developed}} | {{repair_developed}} | {{clean_developed}} | {{growth_developed}} |
| Open space (acres) | {{today_green}} | {{repair_green}} | {{clean_green}} | {{growth_green}} |
| Near green space | {{today_neargreen}} | {{repair_neargreen}} | {{clean_neargreen}} | {{growth_neargreen}} |
| 5-minute walk to a center | {{today_walk}} | {{repair_walk}} | {{clean_walk}} | {{growth_walk}} |
| In the 100-year floodplain | {{today_flood}} | {{repair_flood}} | {{clean_flood}} | {{growth_flood}} |

::: source
The walk today is measured to the city's busiest activity centers, as many as the repair plan has.
:::

## Backup: moving people changes walk access only a little

| Repair variant | Who moves | 5-minute walk | Homes per acre |
|:--|--:|--:|--:|
| Default | {{repair_moved}} | {{repair_walk}} | {{repair_density}} |
| All covered hazard land | {{hazard_moved}} | {{hazard_walk}} | {{hazard_density}} |
| Plus 20% of outlying residents | {{consolidate_moved}} | {{consolidate_walk}} | {{consolidate_density}} |

Retreat runs first, so no one is counted twice. The model houses movers in the walk sheds of the core and town centers before it places new residents.

::: source
City Morph documentation, "Hazards, retreat and mitigation".
:::

## Backup: siting by transit raises access by construction

- In an experiment on the prebuilt cities, today's frequent transit guided where centers go and where new lines run. These options are off by default.
- Placing centers near stops has to raise the share of residents near today's frequent transit, so that rise says nothing about whether the plan is better.
- The measures worth reading are those that could get worse: walk access, green space, hazard exposure and travel time.

::: source
City Morph, "Today's frequent transit as a scaffold" (analysis/transit-scaffold/REPORT.md). Run before the Census population counts.
:::
