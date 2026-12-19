# Export and compare results

City Morph is a thinking tool, and it has no export button: there is no file download of the plan, the metrics or the
map, and no way to save a plan to compare later. This page covers what exists.

## Compare inside the app

| To compare | Use |
|---|---|
| The plan with today's city | **Today** and **Repaired** (or **Clean slate**, **Grown**) above the map. Every metric in the right panel also shows today's value |
| Two scenarios | Switch the scenario or profile and read the metrics panel; write the numbers down, as in the [Intermediate tutorial](../tutorials/intermediate.md) |
| The three plans | Switch **Plan** at the Advanced level |
| The three transit designs | The **Transit network** table in the metrics panel scores all three on the same plan; click a column to make it active |
| Retreat versus flood mitigation | The **Retreat vs. mitigation** table in the metrics panel |
| Street patterns | The street-pattern table (clean slate and growth) |

## Get numbers out

- **Screenshot** the metrics panel. Press **H** to clear the panels for a clean map.
- **Read the model from the browser console.** The app is exposed as `window.citymorph` for debugging and scripted
  tours: `window.citymorph.result` is the latest result (`baseline` and `proposed` metrics, `centers`, and so on) and
  `window.citymorph.params` holds the settings. This is how the documentation screenshots are generated
  (`docs/shots/shots.cjs`). It is a debugging aid, not a supported interface, and may change.
- **Run the model in tests.** The simulation is plain TypeScript over typed arrays (`web/src/sim/`), and the
  tests in `web/tests/` run it on small synthetic cities. See [Contributing](../contributing.md).

Sharing a link carries only the city; see [Share a view](share-a-view.md).
