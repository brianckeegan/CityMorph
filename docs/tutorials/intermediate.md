# Intermediate: compare scenarios, protect floodplains and creeks

*About twenty minutes. Start with [Beginner](beginner.md) if you have not used the app.*

Intermediate adds all ten repair scenarios and the main settings of each step. You will compare two scenarios
side by side, raise the protections on floodplains and creeks, and learn to read one spot on the map with the
inspector and the layers.

Switch with the header: **Beginner | Intermediate | Advanced**. The Intermediate tour then starts by itself (once).
It points at the scenario list, the steps, a flood weight to try, the layers and colors, the legend, one spot on
the map and the view panel. *Take the tour* in the header repeats it.

```{image} ../_static/shots/intermediate-profile.jpg
:alt: The Intermediate level: the ten scenario cards, grouped by what each aims for
:class: screenshot
```

```{note}
The screenshots in this tutorial use Metric. A browser set to US English opens the app in Imperial, so your
numbers may read in feet and miles; press the **Metric** or **Imperial** button in the header to change them
(see [Switch units](../howto/units.md)).
```

## 1. Compare two scenarios

The **Scenario** section shows the ten scenarios as picture cards in four groups (Balanced, Landscape and safety,
Getting around, Housing and land). Hover a card for a one-line description; the aim of the chosen one is written
underneath the cards. Each scenario sets many details at once, then you can fine-tune. (Advanced keeps the same
choice as a compact list.)
The full list, with every setting each one changes, is in the [settings reference](../reference/settings.md#scenarios).

Pick **Green weave** (landscape first: wide creek setbacks, 10 view parks that the scenario sets, 50% floodway retreat):

```{image} ../_static/shots/intermediate-green-weave.jpg
:alt: Boulder repaired with the Green weave scenario
:class: screenshot
```

Then pick **Transit corridors** (two regional cores, taller buildings along frequent bus routes):

```{image} ../_static/shots/intermediate-transit-corridors.jpg
:alt: Boulder repaired with the Transit corridors scenario
:class: screenshot
```

Both house the same +25,000 residents. Read the metrics panel for each (Intermediate adds green space per
resident, homes per acre, impervious cover, developed land, jobs per home and the 5-minute-walk bar):

| Measure | Today | Green weave | Transit corridors |
|---|---|---|---|
| Residents within a 5-minute walk of a center | 5% | 16% | 20% |
| Green and open space | 2,472 ha | 2,511 ha | 2,489 ha |
| Residents in the 100-year floodplain | 12,487 | 11,472 | 12,067 |
| Residents who relocate by retreat | n/a | 1,083 | 541 |

Each scenario improves what it aims at: Transit corridors puts the most people near a center, Green weave keeps the
most green space and moves the most people out of the floodway. Neither costs the other much, which is a finding in
itself: on Boulder the scenarios differ at the margins, because the land and the +25,000 target decide most of the
plan. (Today’s walk figure depends on the centers a scenario chooses, so it can differ by a point between them.)

## 2. Protect floodplains and creeks

Open **Preservation and reservation** (Step 2). Each landscape feature has a **weight** (how strongly it repels
development: 0 ignores it, 100% prohibits building on it) and an **offset** or threshold (how far the protection
reaches). Intermediate shows the weight and offset of floodplains, among others; the creek, lake and slope
distances appear at Advanced.

Return to **Courtyard city**, then set:

| Setting | Default | This tutorial |
|---|---|---|
| Floodplains (FEMA): Weight | 90% | 100% (prohibit) |
| Offset from 100-yr floodplain | 30 m | 100 m |

```{image} ../_static/shots/intermediate-floodplain.jpg
:alt: Boulder with the floodplain weight at its maximum, showing where growth goes with the FEMA flood zones drawn
:class: screenshot
```

The screenshot colors the map by **Where growth goes** (Map colors menu) with the FEMA flood zones layer on. The
effect, read from the metrics panel:

| Measure | Defaults | Protected |
|---|---|---|
| Residents in the 100-year floodplain (today 12,487) | 12,022 | 11,945 |
| Residents within a 5-minute walk of a center | 18% | 18% |
| New residents placed | 25,000 | 25,000 (no shortfall) |

The effect is real but small on Boulder: the default protections are already strong (floodplain weight 90%), and the
default plan already puts no new floor area in the creek and lake setbacks. Raising the floodplain protection leaves
about 80 fewer residents in the floodplain, with the same +25,000 placed on other land. Most of the people in Boulder's floodplain live there
today; moving them is retreat, covered in [Hazards](advanced-hazards.md).

Click **Show on map** in Step 2 to color the map by the combined development penalty, so you see what the weights
protect. A cell that is mostly protected takes little or no new floor area, so the +25,000 settle somewhere
else. If the protections leave too little room, the app reports a shortfall and says which limit held back the most.

## 3. Look at one spot: the inspector

Hover over any spot on the map (tap it on a touch screen). A card describes that 100 m cell: its zone, residents,
hazards and, at the top, why the plan did what it did: what gave it its zone, and what limited the new floor area.

```{image} ../_static/shots/boulder-inspector.jpg
:alt: The inspector card on a cell in Boulder
:class: screenshot
```

Use it on a cell near the floodplain before and after you raise the offset, to see the penalty change. To go the other way, from a
figure to the settings behind it, click the **i** beside the figure. See [See where a result comes from](../howto/trace-a-result.md).

## 4. Layers and colors

Above the map, **Map colors** chooses what the map paints (transect zones, sector map, where growth goes, repair
domains, development penalty, repair suitability, center siting score, hazards and nuisances, or terrain only), and
the **Layers** menu turns overlays on or off: FEMA flood zones, setback buffers, parks and open space, streets,
street names, 5-minute walk sheds, view corridors, the transit network and today’s frequent transit. The **legend** explains whatever colors
are showing.

```{image} ../_static/shots/intermediate-layers.jpg
:alt: The map toolbar with the Layers menu open
:class: screenshot
```

Intermediate also adds a few things worth a look: **Edit centers on map** (Step 3) to add, move or remove
centers; **Keep today’s frequent network** (Step 4) to add the designed lines to the frequent ones that run now; and
under **Overlays**, **Clustering**, which spreads new development out or gathers it, along transit if you like.

The **View** panel rotates the map, returns to north, looks straight down (Plan view) or resets the camera.

## Settings to reproduce this tutorial

| Setting | Value |
|---|---|
| City, level | Boulder, Intermediate |
| Scenario | Courtyard city (then Green weave and Transit corridors for step 1) |
| New residents to welcome | +25,000 |
| Floodplains weight, offset | 100% (prohibit), 100 m |
| Map colors, layers | Where growth goes; FEMA flood zones on |

## Where next

Advanced adds the three plans, growth models, transit design and hazards: [Three plans and the growth
models](advanced-plans.md).
