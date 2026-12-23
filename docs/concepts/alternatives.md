# Alternative frameworks

City Morph's repair plan follows one design framework: the seven steps of Galina Tachieva's *Sprawl Repair
Manual* ([The seven regional steps](seven-steps.md)). The ten scenarios are settings inside it. This page
summarizes a research study of other progressive retrofit and urban-design frameworks that could be offered as
alternatives or additions ([issue #122](https://github.com/brianckeegan/CityMorph/issues/122)). Several have
since been built, as listed at the end; the rest describes a proposal. The full briefs, scores, citations and draft issues are in the
[research report](https://github.com/brianckeegan/CityMorph/blob/main/analysis/frameworks/REPORT.md).

## What was compared

Fifteen candidates (superblocks and low-traffic neighborhoods share a row here), scored on fit with the app's data and model, distinctiveness from the seven steps and the

scenarios, strength of the evidence, and implementation cost:

| Candidate | In one line | Verdict |
|---|---|---|
| Retrofitting Suburbia | Typologies for dead malls, strips and office parks | Close to the seven steps; add as labels or a scenario |
| Superblocks and low-traffic neighborhoods | Remove through traffic, reclaim street space | **Shortlisted** |
| Transit-oriented development | Intensity around stations | Already in Step 4 and two scenarios |
| 15-minute city (as a framework) | Plan from the amenity-access gap | Strong runner-up; needs amenity data |
| Strong Towns, incremental development | Fiscal productivity per acre | Needs parcel finance data |
| Lean and tactical urbanism | Small, cheap, fast changes | Process, not spatial logic |
| Sponge city, blue-green infrastructure | Water as the plan's first structure | **Shortlisted** |
| Landscape and ecological urbanism | Landscape as the main structure | Folded into the water-led framework |
| Doughnut city portraits | Social floors and ecological ceilings | A way to judge plans, not make them |
| Planned shrinkage, right-sizing | Decide where a shrinking city empties | **Shortlisted** |
| Managed retreat and adaptation | Beyond today's hazard steps | An extension of Step 6 |
| Community land trusts, anti-displacement | Tenure and affordability | Needs data the app lacks |
| Form-based codes (the transect) | Code-driven repair | Already how the sectors work |
| Parking reform (added) | Redevelop surplus parking | Cheap setting that rides along |

## The shortlist

1. **Street-space framework** (superblocks and low-traffic neighborhoods). The plan is organized by the street
   network: calm cells bounded by arterials, with through traffic filtered out and street space reclaimed. The
   graph data already exists.
2. **Water-led framework** (sponge city and blue-green infrastructure). Drainage lines and storage come before
   centers, and parking and street space along them become swales and detention.
3. **Right-sizing framework** (planned shrinkage). The only candidate that subtracts: it chooses which cells
   empty first and what the freed land becomes, and pairs with the decline provocation in
   [#121](https://github.com/brianckeegan/CityMorph/issues/121).

Parking reform, the cheap add-on in the report, is not a framework and is built as a single setting, *Parking
reform* in [Step 5](seven-steps.md#5-repair-targets), which redevelops a share of each cell's surface parking
as new floor area or green and stormwater land and relaxes the parking minimum in capacity (Shoup 2005; Gabbe et
al. 2020).

## How they would surface

Each framework is an *overlay*: a switch (for clustering, a slider) in the **Overlays** section of the settings panel, off by default. Overlays stack, so any combination can run together; each adds its own step to the seven steps rather than replacing them, and with every overlay off the results are the seven steps' as before. The report covers the model changes, the interface, and how each framework interacts with the clean slate, growth, the three primary sliders, building forms, transit, share links and the sensitivity inventory.

## Built so far

- **15-minute city** ([#129](https://github.com/brianckeegan/CityMorph/issues/129)): built as an *overlay*, a switch
  under Overlays in the settings that stacks on the seven steps and on the other overlays. It measures travel time on the
  street network to six everyday functions for every city, reports the share of residents who reach all of them, and
  with the overlay on adds access hubs and upgrades the centers' mix of uses to close the gaps. See
  [The 15-minute city overlay](fifteen-minute.md).
- **Right-sizing** ([#128](https://github.com/brianckeegan/CityMorph/issues/128)): built as an *overlay*. It ranks cells
  for distress, sorts them into stabilize, reinvent and transform tiers, and decides who leaves a shrinking city and
  what the freed land becomes. See [Right-sizing](right-sizing.md), including its fairness critique.
- **Water-led** ([#127](https://github.com/brianckeegan/CityMorph/issues/127)): built as an *overlay*. It finds the
  drainage lines in the terrain, keeps them open as blue-green corridors with storage at the low points, steers
  building and centers away from them, caps impervious cover beside them and turns some parking and street area
  along them into swales. It is a screening index, not a hydrologic model. See [Water-led overlay](water-led.md).
- **Street space** ([#126](https://github.com/brianckeegan/CityMorph/issues/126)): built as an *overlay*. Calm
  cells bounded by collectors and arterials, modal filters inside, and interior street given back, with the cost
  (detours and traffic moved to the perimeter) reported next to the benefit. See [Street space](street-space.md).
- **Clustering** ([#163](https://github.com/brianckeegan/CityMorph/issues/163)): built as an *overlay*, with no
  switch: one slider, from spreading new development out as gentle infill (-1) through today (0) to gathering it into
  a few nodes along transit routes (+1). It works in all three plans. See [Clustering](clustering.md).
