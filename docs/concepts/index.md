# Concepts and modeling

This section explains what the model does and why. Every page describes the code as it is
today and points at the source file.

```{toctree}
:maxdepth: 1

seven-steps
clean-slate
growth
transit
hazards
population
accessibility
```

The model is plain TypeScript over typed arrays, one value per 100 m cell
(`web/src/sim/model.ts`; the clean slate is `cleanSlate.ts`, growth `growth.ts`, transit
`transport.ts`). It runs in a Web Worker, so sliders update the city as you drag. The same functions
run in the unit tests.

```{admonition} Pages that are changing
:class: warning

Two parts of the app are being reworked, and their pages here are short on purpose:

- [Transit](transit.md): the regional reach is being removed (issue
  [#75](https://github.com/brianckeegan/CityMorph/issues/75)).
- [Growth models](growth.md): the seven models become three
  ([#77](https://github.com/brianckeegan/CityMorph/issues/77)).
```
