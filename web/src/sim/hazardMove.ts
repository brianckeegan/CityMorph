/**
 * One "Move people out of hazard zones" control over the three retreat shares (issue #117), the way
 * `centerMix.ts` puts one "Number of centers" control over the three tier counts (#103). `Params` keeps
 * `retreat.flood`, `retreat.fire` and `retreat.nuisance`; this maps one slider onto them and back.
 *
 * The slider sets all three to the same share. The three shares set one at a time (the Step 6 switches and
 * sliders) can differ, and then the slider reads "custom": it sits at the largest share, and moving it
 * replaces all three. A share above 0 is also what turns a hazard's switch on, so the two stay in step with
 * no state of their own.
 */
import type { Params } from '../types';

export type Retreat = Params['retreat'];

const KEYS = ['flood', 'fire', 'nuisance'] as const;

/** Where the slider sits for these shares (the largest), and whether the three differ (the slider reads "custom"). */
export function hazardMove(r: Retreat): { value: number; custom: boolean } {
  const v = KEYS.map((k) => r[k]);
  const value = Math.max(...v);
  return { value, custom: v.some((x) => Math.abs(x - value) > 1e-9) };
}

/** Write one share into all three hazards. 0 turns every hazard's retreat off. */
export function setHazardMove(r: Retreat, share: number): void {
  const s = Math.min(1, Math.max(0, share));
  for (const k of KEYS) r[k] = s;
}

/** The hazards that move anyone, as plain names ("flood", "wildfire" and "nuisance"), for the slider's note. */
export function hazardNames(r: Retreat): string[] {
  return ([['flood', 'flood'], ['fire', 'wildfire'], ['nuisance', 'nuisance']] as const).filter(([k]) => r[k] > 0).map(([, n]) => n);
}
