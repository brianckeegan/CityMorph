# Concepts and modeling

This section explains what the model does and why. For the rules themselves, with every setting, number and data field each one
reads, see the [model specification](../reference/model/index.md): it is checked against the code by a test, and the tables of zones
and walking distances on these pages come from it.

The example figures come from the app, at its default settings unless the page says otherwise. The script
[`docs/shots/numbers.cjs`](https://github.com/brianckeegan/CityMorph/blob/main/docs/shots/numbers.cjs) measures them again after a change to
the model; a page that cites a report takes its figures from that report. They describe the model, not a measured or expected outcome.

```{toctree}
:maxdepth: 1

seven-steps
building-forms
water-led
clean-slate
growth
transit
hazards
population
accessibility
fifteen-minute
right-sizing
alternatives
street-space
clustering
color-rules
```

The model is plain TypeScript over typed arrays, one value per 100 m cell
(`web/src/sim/model.ts`; the clean slate is `cleanSlate.ts`, growth `growth.ts`, transit
`transport.ts`). It runs in a Web Worker, so sliders update the city as you drag. The same functions
run in the unit tests.
