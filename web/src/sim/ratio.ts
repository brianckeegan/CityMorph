/**
 * Ratios per resident or per home, guarded at the bottom: when a plan leaves almost nobody (a
 * wildfire buffer plus the industry buffer on top of the terrain penalty can close nearly all the land),
 * a quotient over a handful of residents is not a measurement, only noise that blows up (issue #100).
 * Below the floor the ratio reads 0, as it already did for an empty city.
 */

/** Fewest residents a per-resident figure is reported for. */
export const MIN_RESIDENTS = 25;
/** Fewest homes a per-home figure (jobs per home) is reported for. */
export const MIN_HOMES = 12;

/** `num / den`, or 0 when the denominator is below `floor` (or not a number). */
export function ratio(num: number, den: number, floor = MIN_RESIDENTS): number {
  return den >= floor && Number.isFinite(num / den) ? num / den : 0;
}
