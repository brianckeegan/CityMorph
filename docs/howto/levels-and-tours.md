# Switch level and restart a tour

City Morph has three experience levels. A level only hides or shows controls; your plan never changes, so you can
switch freely. A note above the scenarios says when the plan on the map uses settings the current level hides.

| Level | Shows |
|---|---|
| **Beginner** | Three scenario cards, three sliders (new residents, and two that move people who live there), center editing, the overlays' switches, and the results in plain words |
| **Intermediate** | All ten scenarios as picture cards and the main settings of each step, with flood, wildfire and nuisance retreat as on and off choices, plus hazard extents, the wildfire and nuisance weights and buffer, and mitigation |
| **Advanced** | Everything: the clean slate and growth plans, every weight and offset, transit design, mitigation, street patterns and the full tables |

Which setting appears at which level is listed in the [settings reference](../reference/settings.md).

## Switch level

Use the **Beginner | Intermediate | Advanced** switch in the header. The first time you use a level, its tour starts
by itself.

The **Welcome** link in the header reopens the welcome dialog, which describes each level and has a button to apply
your choice (Esc closes it and keeps the current level).

## Restart a tour

Click **Take the tour** in the header: it runs the tour for the current level. A tour dims the page, spotlights one
element at a time and says what to try; some steps wait for you to try it, and Next is always available.

- **Next**, **Back**, **Skip tour** and **Esc** work from the keyboard (the left and right arrow keys step too).
- A step whose element is hidden at the current level, or not on screen, is skipped.

| Level | Tour steps |
|---|---|
| Beginner | The map; Today or repaired; pick a scenario; new residents; what it adds up to; a different plan (overlays); help; more when you want it |
| Intermediate | All ten scenarios; the plan step by step; a setting you can try; layers and colors; the legend; look at one spot; turn the view |
| Advanced | Three plans; growth models; transit design; compare the networks; hazards and retreat; flood mitigation; tilt and relief; another city |

## Where it is stored

The level is saved in `citymorph.level` and each level's tour, once seen, in `citymorph.tour.<level>`. A returning
visitor with any saved City Morph settings starts at Advanced with no welcome and no tour, so nothing they used
disappears. To see the first-visit experience again, clear this site's data in your browser's settings (or remove
those keys in the developer tools).

The tours are data in `web/src/ui/tours.ts`, and the level of each control is one table, `CONTROL_LEVELS` in
`web/src/ui/levels.ts`.
