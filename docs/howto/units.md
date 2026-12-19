# Switch units

Press the **Metric** or **Imperial** button in the header (the button shows the system now in use). Every length, area,
speed and elevation in the app, including slider labels, the legend and the inspector, changes at once.

- Switching is display only: the model always works in meters, and your plan never changes.
- Sliders step in round numbers of the active system (for example, setbacks in multiples of 25 feet and then
  twentieths of a mile, instead of multiples of 5 or 10 meters), so a value set in one system may land on the nearest
  stop in the other.
- The first time you visit, the app picks imperial for US English browsers and metric for everything else. Your choice
  is remembered in `citymorph.units`.
- The docs give values in metric; the [settings reference](../reference/settings.md) shows metric ranges.
