# Concepts and modeling

This section explains what the model does and why. Every page describes the code as it is
today and points at the source file.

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
