# Water-led overlay

The water-led overlay fits the plan around a **blue-green network**: the drainage lines of the terrain, widened
into open corridors, with storage at the low points. It is an *overlay*, not a second model. It stacks on the
seven steps ([The seven regional steps](seven-steps.md)) and on any other overlay, and it is off by default.
With it off, every result is exactly what it was before it existed
(`web/tests/waterLed.test.ts` compares Boulder, Tempe and Madison in all three plans against the numbers the
model gave before).

**The exact rules** are in the model specification: [Blue-green network](../reference/model/rules.md#blue-green-network), [Paving cap by the water network](../reference/model/rules.md#paving-cap-by-the-water-network), [Water figures](../reference/model/rules.md#water-figures). Decision trees: [Which land the water network takes](../reference/model/decisions.md#which-land-the-water-network-takes). Fixed values: [Numbers](../reference/model/numbers.md#simoverlayswaterts). This page explains the
reasons behind them.

The idea comes from sponge-city and blue-green infrastructure practice (see
[Alternative frameworks](alternatives.md) and the
[research report](https://github.com/brianckeegan/CityMorph/blob/main/analysis/frameworks/REPORT.md), section
2.8). In the manual, water is an exclusion (Step 2 setbacks and floodplain penalties) or a retreat trigger
(Step 6), and flood mitigation is applied after the plan is made. Here water is the first structure of the
plan, and the centers and zones are fitted around it.

```{admonition} Not a hydrologic model
:class: warning
This is a screening index on the terrain, at the model's 100 m cells. It has no rainfall record, no soil or
infiltration data, no storm sewers, no channel hydraulics and no flood depths. It cannot size a basin, map a
flood or replace a drainage study. It compares plans, with the same crude rules for each. The runoff,
storage and exposure figures are indices for that comparison.
```

The code is `web/src/sim/overlays/water.ts`. The settings are in the **Overlays** section of the settings
panel: a switch at Beginner, and three sliders from Intermediate.

## What it does, step by step

**Step 2b: the network (`waterNetwork`).**

1. *Flow.* A deterministic D8 flow accumulation runs over the cell grid's elevation. It uses a priority flood, so
   a pit in the data is filled and every cell drains to an outlet (the edge of the map, or a cell that is mostly
   water). The depth the terrain had to be filled gives the **low points**: cells where water would pond.
   Ties break by cell index, so a run is the same every time. The result is cached per city.
2. *Drainage lines.* A cell is on a drainage line when 2 square kilometers or more drain through it, or when it holds a mapped stream or
   ditch with a quarter of that. Each line is followed downstream to its outlet, so **every line reaches an
   outlet**. Flow paths with a third of the area are *minor*: they get a penalty but no corridor.
3. *Corridors.* Each line is widened to the **corridor width** setting. A cell's corridor share is the part of the cell the strip
   covers, and the corridor takes that share of the cell's land. The rest can still be built on, less densely.
4. *Storage zones.* Low points and line cells on unbuilt land become storage zones, the most-draining and ponding first, in
   as many cells as it takes for the network's storage to hold the **storm capture** share of the runoff of an
   illustrative design storm (never more than 4% of the city's cells). A zone holds its cell area times 1 m. The
   storage of Step 6 detention basins and restored greenway counts too, and so do the swales below.

**Step 2: penalties.** The existing penalties are untouched. The overlay adds a flow-path term for minor flow
paths and ponding (60% of the terrain sensitivity, like a creek setback), and the corridors and storage zones
themselves take their share of the land. The provocation *Move people out of hazard zones* running to
*into hazard zones* ([#121](https://github.com/brianckeegan/CityMorph/issues/121)) relaxes the flow-path term
in proportion, and removes it at the end of the slider. The corridors stay.

**Step 3: siting.** The siting score is zero where the network takes half of a cell or more and falls where it takes less, whichever way centers are sited. A center, a
growth seed and a clean-slate center stay out of the network. On a **clean slate** and in **growth**, a cell the network takes 60% of is
treated as protected land, so the new city is laid out around the corridors, which come first. New building
([Building forms](building-forms.md)) never replaces a building on a corridor cell.

**Step 5: impervious cover and depaving.** Beside the network (within one cell of a line), a repaired cell may
not take new floor area that would carry its impervious cover past 70%. **Depave along the network** turns that
share of the parking, and a quarter of the street area, in the cells beside the network into swales. That lowers
the impervious cover and adds green space, and the swales add 15 cm of storage. Depaving changes the area
counted, not the streets. The 70% cap acts in a sprawl repair; on a clean slate and in growth the city is new,
so the corridors do the work, and depaving acts on the new city's own streets.

**Step 5b: right-sizing.** With [Right-sizing](right-sizing.md) on too, the lots it hands to stormwater store runoff at the depth of a swale (15 cm).

**Step 6: mitigation.** The detention logic is reused, not replaced. A basin placed by the Step 6
*Detention* or *Stream restoration* measure is storage the network counts, and a storage zone never takes a
basin's cell. The mitigation figures (basin land, cost, reduction achieved) are the same with the overlay on or off.

## Metrics

A **Water** group in the metrics panel, today beside the plan:

| Figure | What it is |
| --- | --- |
| Design-storm runoff (index) | The share of one design storm's rain (50 mm, illustrative) that leaves as runoff. Each cell sheds 0.10 of it on open ground to 0.90 on pavement, by its impervious cover; the volume is routed down the flow tree, where each storage cell holds what it can. |
| Storm storage held | The capacity of the storage zones, Step 6 basins and greenway, swales, and any lots right-sizing gives to stormwater (m³). |
| Residents on flow paths and low points | Residents on a drainage line, in a ponding cell, or half of those on a minor line, less the share of the storm the storage holds. |

The impervious cover and the green space in the other metrics change with depaving and with the corridor
land that stays open, unless it was green already (as open land in a new city is). The **Blue-green network** map color shows the corridors, the lines (deeper where more water gathers)
and the storage zones, and the legend says it is a screening view.

## Settings

| Setting | Range | Default | Effect |
| --- | --- | --- | --- |
| Water-led overlay | on or off | off | Turns it on |
| Corridor width | 20 to 120 m | 60 m | Width of the open corridor along each line |
| Storm capture | 0 to 100% | 30% | The share of the design storm's runoff the storage is sized to hold |
| Depave along the network | 0 to 100% | 50% | Share of parking and a quarter of the street area beside the network made into swales |

The *Green weave* and *Park city* scenarios are natural pairings. The settings are in share links
(`water.on`, `water.corridorWidth`, `water.capture`, `water.depave`) and the sensitivity inventory.

## What it does not do

- It does not use soils, imperviousness rasters or rainfall frequencies. A later version could read NLCD
  imperviousness, SSURGO soils and NOAA Atlas 14, which the first version does without.
- It does not know the storm sewers. A real drainage study would move water through pipes, not only over the surface.
- It does not remove anyone. Existing homes in a corridor stay; the corridor keeps new floor area out and counts
  their exposure.
- The 100 m cell is coarse: a creek a few meters wide is a strip a cell wide, and small drains are invisible.
