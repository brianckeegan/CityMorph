# Export and compare results

**Export JSON** and **Export CSV**, under the level switch in the header, download the plan on the map. Both are
built from the latest model result, so they match the metrics panel. The file name says the city and the plan, for
example `citymorph-boulder-repaired.json`. If the model is still running, the button asks you to try again in a moment.

## The JSON file

One file with everything needed to read or reproduce the plan:

| Key | What |
|---|---|
| `format`, `version`, `exportedAt` | `citymorph-export`, the file format version (1) and the time |
| `units` | A sentence saying the file is SI |
| `city` | `slug`, `name`, `state` and whether it is a live city (`live`) |
| `link` | The [share link](share-a-view.md) to the same view |
| `plan` | The plan (`mode`: `repair`, `clean` or `growth`), its label and the scenario (`profile`) |
| `settings` | `changed`: the settings that differ from the defaults, by name. `all`: every setting, the full model input |
| `metrics` | `rows`: one row per metric with its label, unit, `today`, `plan` and `change`; plus `today` and `plan` as the raw metrics objects |
| `transit` | `active` generator and `networks`: for each of the four-step, slime mold and optimal transport designs, the line length (`lineKm`), `stops`, `segments`, coverage, door-to-door and crosstown minutes, connectedness, vulnerability, load Gini and more; `upToDate` says whether that network was already redrawn for these settings |

## The CSV file

The metrics table: `metric,description,unit,today,<plan>,change`, one row per metric, where the plan column is named
for the plan (`repaired`, `clean_slate` or `grown`). The unit is in the `description` header text ("Green space (ha)")
and in its own `unit` column. Fields with commas are quoted.

## Units

Exports are **always SI**, whatever the Metric / Imperial switch says: hectares (`ha`), square meters (`m2`), cubic
meters (`m3`), kilometers (`lineKm`) and minutes, with shares from 0 to 1. A file is the same wherever it was made, so
files from different people compare directly, and the unit is in every header or key. The one exception is density,
which the model itself works in homes per acre; its row says so. Convert in your own tools if you need imperial.
GeoJSON of the proposed cells or lines is not offered.

## Compare inside the app

| To compare | Use |
|---|---|
| The plan with today's city | **Today** and **Repaired** (or **Clean slate**, **Grown**) above the map. Every metric in the right panel also shows today's value |
| Two scenarios | Switch the scenario and read the metrics panel, or export each one and compare the files; see the [Intermediate tutorial](../tutorials/intermediate.md) |
| The three plans | Switch **Plan** at the Advanced level |
| The three transit designs | The **Transit network** table in the metrics panel scores all three on the same plan; click a column to make it active. The JSON export has the same table |
| Retreat versus flood mitigation | The **Retreat vs. mitigation** table in the metrics panel |
| Street patterns | The street-pattern table (clean slate and growth) |

A handy workflow: set up a scenario, **Export CSV**, change one setting, **Export CSV** again, and diff the two files.
Or keep each scenario's **Copy link** next to its export, so you can reopen exactly that plan later.

## Other ways to get numbers out

- **Screenshot** the metrics panel. Press **H** to clear the panels for a clean map.
- **Read the model from the browser console.** The app is exposed as `window.citymorph` for debugging and scripted
  tours: `window.citymorph.result` is the latest result (`baseline` and `proposed` metrics, `centers`, and so on) and
  `window.citymorph.params` holds the settings. This is how the documentation screenshots are generated
  (`docs/shots/shots.cjs`). It is a debugging aid, not a supported interface, and may change.
- **Run the model in tests.** The simulation is plain TypeScript over typed arrays (`web/src/sim/`), and the
  tests in `web/tests/` run it on small synthetic cities. See [Contributing](../contributing.md).
