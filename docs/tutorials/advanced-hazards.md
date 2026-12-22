# Advanced: managed retreat and flood mitigation

*About twenty minutes.*

Step 6 offers two answers to a hazard. **Managed retreat** moves a share of the residents on exposed land to the core
and town centers, through transfer of development rights, and turns the vacated land into open space.
**Flood mitigation** shrinks the mapped floodplain with an engineered measure so the land can stay in use, though it
remains a residual risk. You can use either alone or both together and compare them.

Boulder has 12,487 residents in the 100-year floodplain today. (The numbers below are for Courtyard city, +25,000.)

```{note}
The screenshots in this tutorial use Metric. A browser set to US English opens the app in Imperial, so your
numbers may read in feet and miles; press the **Metric** or **Imperial** button in the header to change them
(see [Switch units](../howto/units.md)).
```

## 1. Retreat from the floodplain

Open **Managed retreat and transfer of development rights** (Step 6). Each hazard has its own block: a switch, the
share who move and the extent of the hazard. Floodplains start on at 25% of the floodway.

Set:

| Setting | Default | This tutorial |
|---|---|---|
| Floodplains: Retreat from flooding | On | On |
| Floodplains: Share who move | 25% | 100% |
| Floodplains: Flood extent | Floodway | 100-year |

Set the map colors to **Hazards and nuisances**:

```{image} ../_static/shots/advanced-retreat.jpg
:alt: The hazards map with flood retreat set to the 100-year floodplain and 100% of residents moving
:class: screenshot
```

Flood classes are blues, land under retreat is drawn solid and exposed land that stays is faint. With the 100-year
extent and everyone moving, 10,473 residents relocate and 5,635 remain in the 100-year floodplain, against 12,236
with the defaults. (Exposure is a share of each 100 m cell and a cell joins the retreat once 15% of it is flood land, so some exposure remains.) Wildfire and nuisance retreat have their own blocks,
start off, and work the same way.

## 2. Mitigate the flooding instead

Turn retreat back to the defaults (25%, floodway) and open the **Flood mitigation** block:

| Setting | Value |
|---|---|
| Mitigate flooding | On |
| Measure | Channel |
| Floodplain reduction | 60% |
| Residual-risk penalty | 25% (default) |

```{image} ../_static/shots/advanced-mitigation.jpg
:alt: The flood mitigation settings: a channel measure with a 60% floodplain reduction
:class: screenshot
```

The measures are channel improvements, levees (100-year only), detention basins, fill and stream restoration. The
measure takes the share of the floodplain nearest the creek first, and the shrunken extents feed the Step 2
penalties, retreat, the metrics alike. With retreat at its default and a 60% channel reduction, residents in the
100-year floodplain fall from 12,299 (before mitigation) to 5,666, and 16,317 residents live on 915 ha of
*mitigated* land: no longer mapped as floodplain, but still a residual risk that the hazards map draws striped, the
inspector labels, and the Residual-risk penalty keeps new homes off. Levees can be made to **fail**, which restores
the mapped floodplain and counts who is exposed again; fill raises land, and can push neighbors into the 100-year zone.

## 3. Compare the two

With both on (retreat 100% on the 100-year extent, and a 60% channel):

```{image} ../_static/shots/advanced-compare.jpg
:alt: The retreat versus mitigation table in the metrics panel
:class: screenshot
```

The **Retreat vs. mitigation** table in the metrics panel puts retreat alone, mitigation alone and both side by side:
residents in the floodplain, the land each gives up, the cost index and more. Together they leave 3,263 residents
in the floodplain (of 9,554 before mitigation) and relocate 5,054; retreat alone leaves 5,635 after moving 10,473.
Mitigation protects people without moving them but leaves residual risk, retreat removes the exposure and the people
with it. The cost index is relative, in points, not dollars, and the distance-to-creek screen is not an engineering
design (no flood depth).

## Settings to reproduce this tutorial

| Setting | Value |
|---|---|
| City, level | Boulder, Advanced, Sprawl repair, Courtyard city, +25,000 |
| Retreat (step 1) | Floodplains share 100%, extent 100-year, map colors Hazards and nuisances |
| Mitigation (step 2) | Retreat 25% floodway, Mitigate flooding on, Channel, 60% |
| Both (step 3) | Share 100%, 100-year extent, Channel 60% |

## Where next

[Other cities](other-cities.md).
