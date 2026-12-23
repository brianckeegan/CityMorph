# Share a view

**Copy link**, under the level switch in the header, copies a link to what you are looking at: the city, the plan and
every setting you changed, the scenario, the transit design, the map colors, Today or Repaired, the camera and the
experience level. Anyone who opens it sees the same view and, because the model is deterministic, the same numbers.

## What a link carries

The city is in `?city=`, as before. Everything else that differs from the defaults is in the part after `#`:

```text
https://www.brianckeegan.com/CityMorph/?city=boulder#v1=eyJwIjp7InBsYW4iOiJncm93dGgi...
```

`v1=` is the version of the format; the rest is a small JSON object, encoded as URL-safe base64. Only differences are
stored, so an unchanged view has no `#` part at all and a few changed sliders make a link of a few hundred characters.

| Key | What |
|---|---|
| `p` | Settings that differ from the city's defaults, by name (for example `penalties.flood.weight`). This includes the plan and the transit generator |
| `f` | The scenario chosen in the list, when it is not the default |
| `l` | The map colors, when not Transect zones |
| `e` | Showing Today rather than the plan |
| `u` | The experience level (`b`, `i` or `a`), when not Beginner |
| `c` | The camera: the point looked at, bearing, tilt and distance |
| `b` | For a live city, the OpenStreetMap place it was built from |

A link to a view you have not changed is just `?city=boulder`. What a link does **not** carry: the units (metric or
imperial), which panels are open, terrain relief, the per-layer switches in the Layers menu and the "explain
everything" switch. Those stay as each person set them.

Opening a link is forgiving. Unknown keys are ignored, a setting with a value it cannot take is skipped, and numbers
are clamped to the range of the control that sets them, so an edited or damaged link never breaks the app. If the part
after `#` cannot be read at all, the app opens as if the link had no settings.

## What happens to the visitor's own settings

A link is applied **on top of the defaults, in memory only**. It does not write to the visitor's stored settings, and
it does not read them for the plan: the plan and sliders are never stored by the app in the first place, so the link's
values simply replace the defaults for this visit.

| Setting | With a shared link |
|---|---|
| Plan, sliders, scenario, transit design, map colors | Taken from the link. Nothing is stored |
| Experience level | Taken from the link when it carries one, for this visit only. The stored level is not changed; if the link has none, the visitor's own level is used (a first-time visitor sees Beginner) |
| Camera | Taken from the link. The saved heading and tilt are not overwritten until the visitor moves the map or presses a key |
| Units, panel layout, "explain everything" | The visitor's own, unchanged |
| First-visit welcome | Not shown over a shared view. Open **Welcome** in the header whenever you like |

Anything the visitor then changes behaves as it always does (the level switch, for example, is remembered). Reloading
the page re-applies the link, so a reload returns to the shared view; remove the `#...` part of the address to start
from the defaults.

## Cities built in your browser

The 12 prebuilt cities open anywhere. A city you built with **Load another US city** (`live-r...`) is stored only in
the browser that built it, so on its own its link would not work elsewhere. The link therefore carries the
OpenStreetMap place it was built from. When someone opens it without that city, the app says so and offers to **build
it there** (a minute or two, and it needs the network), then opens your view. Until they build it, nothing opens.
After you press **Copy link** on such a city the header says this, too. A live link that carries no place (an older
one, or an address typed by hand) can still be rebuilt from the relation id in its slug. Cities larger than the live
builder's limit cannot be rebuilt this way. See [Other cities](../tutorials/other-cities.md).

## To share a result

- Send the link. For a record of the numbers, also send the file from **Export JSON** or **Export CSV**; see
  [Export and compare results](export-and-compare.md).
- Send a screenshot of the map and the metrics panel.
- Press **H** (or *Hide*) to clear the panels away for a clean map shot; press it again to bring them back.

## What the app remembers per browser

These stay in local storage, so a reload keeps them, and they do not travel with a link:

| Key | What |
|---|---|
| `citymorph.level` | The experience level |
| `citymorph.tour.<level>` | That level's tour has been seen |
| `citymorph.units` | Metric or imperial |
| `citymorph.panels` | Which panels are minimized |
| `citymorph.view` | The camera's heading and tilt, and terrain relief |
| `citymorph.explain` | Whether "explain everything" is on |
