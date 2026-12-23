# See where a result comes from

From Intermediate up, City Morph can show what a figure depends on and why each spot on the map came out as it did.

## From a figure to its settings

Click the **i** beside a figure in the metrics panel. Under the explanation it lists:

- **Measured from:** the data behind today's figure, such as residents by block or flood zones.
- **You changed:** the settings behind this figure that you have moved from their defaults.
- **Settings that can change it** in the plan on the map, grouped by where they are in the panel.

```{image} ../_static/shots/trace-figure.jpg
:alt: The explanation of a figure, with the data and settings behind it
:class: screenshot
```

The list was measured, not guessed: each setting was moved on its own in three cities, and the results were compared. A
setting may still do nothing in your plan, for example when a limit elsewhere already holds. The full table is in
[What each setting changes](../reference/model/settings-effects.md).

Hovering shows the explanation alone. Click to keep it open, and press **Esc** or click elsewhere to close it.

## From a spot to its decisions

Hover over the map, or tap it on a touch screen. The top of the card says what decided the result there:

| Line | Says |
|---|---|
| **Why T4** (or another zone) | The walk to the center that gives the zone, the bus stop that lifts it, or the land penalty that holds it down |
| **New use** | The mix of homes and workplaces, and about how many jobs |
| **New floor** | The limit that stopped it (floor area, height, a protected view), or why nothing is built |

These are the model's own reasons, recorded as it makes the plan. The order in which it asks is in the
[decision trees](../reference/model/decisions.md).

## When a setting does nothing

- A setting that never acts in the plan on the map is hidden.
- A setting that another one switches off is dimmed, with a note that names the other.
- An overlay's settings are dimmed until its switch is on.

## Result or drawing?

The model decides how much floor area each 100 m cell gets, its use and its height limit. Where each building stands, its
shape, and the colors and names of transit routes are drawn to show that result. The legend heads the first group
"a drawing", the inspector says "(drawn)", and the slider that only changes the picture has "(drawing)" in its name. See
[Building forms](../concepts/building-forms.md).
