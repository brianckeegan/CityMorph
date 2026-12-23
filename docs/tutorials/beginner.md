# Beginner: repair Boulder with a scenario card

*About ten minutes. You need only a browser.*

Beginner shows the smallest useful app: three ways to repair today's city, a slider for how many new neighbors to
welcome with two more for moving the people who live here today, and the results in plain words. You will repair Boulder, compare the three scenarios and learn to read
the numbers.

```{note}
The screenshots in this tutorial use Metric. A browser set to US English opens the app in Imperial, so your
numbers may read in feet and miles; press the **Metric** or **Imperial** button in the header to change them
(see [Switch units](../howto/units.md)).
```

## 1. Open the app and choose Beginner

Open [www.brianckeegan.com/CityMorph](https://www.brianckeegan.com/CityMorph/). On a first visit a welcome asks
how much you want to see. Beginner is preselected.

```{image} ../_static/shots/beginner-welcome.jpg
:alt: The welcome dialog, asking which experience level to start with
:class: screenshot
```

Press **Start with Beginner**. The Beginner tour begins: it dims the page, spotlights one element at a time and
says what to try. The eight steps cover the map, the Today and Repaired switch, the scenarios, the new-residents
slider, the results, the overlays, the help button and the level switch. Next, Back, Skip and Esc work from the keyboard;
some steps wait for you to try the thing they point at (drag the map, tap a scenario, switch on Street space),
and Next is always available.

```{image} ../_static/shots/beginner-tour.jpg
:alt: The Beginner tour spotlighting the three scenario cards
:class: screenshot
```

If you have used City Morph before, the app opens at Advanced and skips the welcome. Choose Beginner with the
switch in the header, or see [Switch level and restart a tour](../howto/levels-and-tours.md).

## 2. Pick a scenario

The left panel shows three cards and three sliders. Under them are **Edit centers on map** (Step 3) and the
**Overlays**.

```{image} ../_static/shots/beginner-scenarios.jpg
:alt: The Beginner level: three scenario cards and three sliders
:class: screenshot
```

| Card | What it does |
|---|---|
| **Courtyard city** (the default) | A bit of everything: more homes around neighborhood centers, with courtyards and green space |
| **Transit corridors** | Homes and shops line frequent bus routes, so more people can get around without a car |
| **Safe ground** | Moves homes out of floods and fire, and keeps creeks and open land green |

Each card is one of the ten repair scenarios. Picking one sets every detail for you (cores, towns, neighborhood
centers, height limit, protections, retreat), and the map and numbers update at once. The map shows the repaired
Boulder: the **Where growth goes** map, which draws new floor area in green (and, with the retreat sliders, residents who leave in red), the regional core and town centers labeled, and the transit
network drawn over it as named routes.

## 3. Choose how many new neighbors to welcome

The slider **New residents to welcome** runs from *None* to +200% of today's residents, and starts at
**+25,000 (+23%)**. New residents are placed on the most suitable land first. Drag it up and watch new buildings
appear in the centers first, and spread outward as the centers fill.

Directly under it, **Move outlying residents to centers** moves people who already live there. It runs from
*None* to 50%: that share of the residents of spread-out, car-dependent neighborhoods (cul-de-sac subdivisions
outside every center's walk shed) move into the walkable centers, where they are housed first. Their old lots
become open space, and the city keeps the same number of people. At 20% in Boulder about 5,900 residents move and
green and open space grows from 2,491 ha to about 2,662 ha. The map already shows red where
people leave and green where they arrive.

The third slider, **Move people out of hazard zones**, moves residents out of flood, wildfire and nuisance zones
(land in the mapped floodway or wildfire zone, and next to airports, landfills, wastewater and power plants or
under loud aircraft) into the same centers. Its help says what counts as a zone. In Boulder it starts at *Custom,
up to 25%*, the Courtyard city's own setting, which moves flood-zone residents only (about 540). Drag it to 50%
and all three hazards move about 1,430 residents; the red stripes on the map mark where they leave,
and the count appears beside the slider. The two moves are reported apart in the Step 5 note at Intermediate and
above. Moving this slider sets all three hazards together; Intermediate and Advanced keep a switch and a share for
each one.

## 4. Read the results

The right panel compares the plan with today. With the defaults (Courtyard city, +25,000):

| Result | Repaired | Change from today |
|---|---|---|
| **Population** | 133,142 | +25,000 from 108,142 |
| **Homes** | 58.9K | +11,927 |
| **Jobs (est.)** | 132K | +7,216 |
| **Green and open space** | 2,491 ha | +19 ha |
| **Near a bus stop** | 76% of residents | today 70% |
| **Near green space** | 94% of residents | today 93% |
| **Reach all six** (everyday needs within 15 minutes) | 66% of residents | today 59% |

- **Population** is the headline. Today's number is the 2020 Census count, placed on the map block by block. The
  footnote says so: the Census counted 108,250 people in Boulder, and 108,142 fall on the map's city cells. Jobs are
  estimated from buildings.
- **Reach all six** is the share of residents who can reach every kind of everyday need (living, working,
  commerce, health care, education, recreation) within a 15-minute walk.
- The two **access bars** show the share of residents who live near a bus stop or near a park, with a tick for
  today's share. A bar that grows past its tick means the plan helps.
- Press the small **i** next to any label for a plain-language explanation, or the **?** button in the header to
  show every explanation at once.

Now compare scenarios. Click **Safe ground**:

```{image} ../_static/shots/beginner-safe-ground.jpg
:alt: Boulder repaired with the Safe ground scenario, with the headline results on the right
:class: screenshot
```

Safe ground holds the same +25,000 residents, but moves more homes out of floods and fire: about 2,500 residents relocate,
against about 540. Green and open space gains 56 ha instead of 19. Near green space (93%) and near a bus stop (76%) hardly differ. **Transit corridors** also leaves near a bus stop at 76% but puts more people within a 5-minute walk
of a center (an Intermediate measure; see the [next tutorial](intermediate.md)). Differences between scenarios are real but modest on Boulder, which is
already compact and walkable in places and tightly bounded by open space.

## 5. Compare with today

Above the map, **Today** shows the city as it is and **Repaired** shows the plan. Flip between them to see what
changes: new floor area appears around the centers and corridors.

Two things to try when you are ready. **Edit centers on map** lets you add, move, retier or remove centers. Under
**Overlays**, **Clustering** has a slider, *Spread out or cluster new development*, from spread out to clustered on
transit. Everything at Beginner is display only; the plan
never changes when you change the level, and a note appears if the plan on the map uses settings Beginner hides.

## Settings to reproduce this tutorial

| Setting | Value |
|---|---|
| City | Boulder (the default) |
| Level | Beginner |
| Scenario | Courtyard city, then Safe ground |
| New residents to welcome | +25,000 (+23%), the default |

## Where next

When you want all ten scenarios and the main settings, switch to **Intermediate** in the header; the plan stays
exactly as it is. Continue with [Intermediate](intermediate.md).
