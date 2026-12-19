import type { WaterParams } from '../../types';

/** The water-led overlay's settings (issue #127): ranges and defaults. Kept apart from water.ts so presets and the controls need not load the model. */
export const WATER_RANGE = {
  corridorWidth: { min: 20, max: 120, step: 10 },
  capture: { min: 0, max: 1, step: 0.05 },
  depave: { min: 0, max: 1, step: 0.05 },
} as const;

export const WATER_DEFAULTS: WaterParams = { on: false, corridorWidth: 60, capture: 0.3, depave: 0.5 };
