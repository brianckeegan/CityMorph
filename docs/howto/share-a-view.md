# Share a view

The address of the app carries one thing: **the city**.

| Parameter | Meaning | Example |
|---|---|---|
| `city` | The city's slug. Prebuilt cities use their [slugs](../reference/cities.md); a city you built live uses `live-r<OSM relation id>` | `?city=chapel-hill` |

With no parameter the app opens Boulder. The city picker in the header keeps the address in step, so you can copy the
address after switching. Nothing else is in the address: the plan, scenario, sliders, camera and level are not.
(A `live-r...` link only works in a browser where that city was built, because live cities are cached locally; see
[Other cities](../tutorials/other-cities.md).)

## What is remembered, and where

The app remembers a few things per browser (in local storage), so a reload keeps them, but they do not travel with a
link:

| Key | What |
|---|---|
| `citymorph.level` | The experience level |
| `citymorph.tour.<level>` | That level's tour has been seen |
| `citymorph.units` | Metric or imperial |
| `citymorph.panels` | Which panels are minimized |
| `citymorph.view` | The camera's heading and tilt |
| `citymorph.explain` | Whether "explain everything" is on |

## To share a result

- Send the city link plus the **settings**, from the [settings reference](../reference/settings.md): the scenario,
  the growth target and anything you changed. The tutorials list their settings the same way.
- Send a screenshot of the map and the metrics panel.
- Press **H** (or *Hide*) to clear the panels away for a clean map shot; press it again to bring them back.

Sharing a full state in the address is not supported.
