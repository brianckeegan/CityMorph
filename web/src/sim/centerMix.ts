/**
 * One "Number of centers" control over the three center counts (issue #103). The sensitivity analysis found
 * the regional, town and neighborhood counts respond almost identically (correlation 0.997 to 1.00), so the
 * panel sets the total, and a tier mix says how it splits. `Params` keeps its three fields; this maps one
 * onto the other. A total with the profile's own proportions gives back the profile's own counts.
 */
import type { Params } from '../types';

export type Tiers = [regional: number, town: number, neighborhood: number];

/** Most of each tier the manual and the model allow (the old sliders' tops): 2 cores, 6 towns, 16 neighborhoods. */
export const TIER_CAPS: Tiers = [2, 6, 16];
export const MAX_CENTERS = TIER_CAPS[0] + TIER_CAPS[1] + TIER_CAPS[2];

/** The mixes the Advanced control offers, as shares of the total (any proportions work; only the ratio counts). */
export const MIXES: { id: string; label: string; ratio: Tiers; blurb: string }[] = [
  { id: 'downtown', label: 'Downtown-led', ratio: [2, 3, 5], blurb: 'More regional cores and towns, which draw the most growth.' },
  { id: 'balanced', label: 'Balanced', ratio: [1, 3, 8], blurb: 'The Courtyard city mix: one core, a few towns, many neighborhoods.' },
  { id: 'neighborhood', label: 'Neighborhood-led', ratio: [0, 3, 14], blurb: 'Mostly neighborhood centers, with a few towns and no regional core.' },
];

export const tiersOf = (p: Pick<Params, 'regionalCores' | 'townCenters' | 'neighborhoodCenters'>): Tiers =>
  [p.regionalCores, p.townCenters, p.neighborhoodCenters];

export const totalOf = (t: Tiers): number => t[0] + t[1] + t[2];

/**
 * Split `total` centers across the tiers in the proportions of `ratio` (largest remainder, so the parts always
 * add up), within each tier's cap. A cap that binds hands its overflow to the tiers that still have room, in
 * the order of the ratio. `spread(sum(t), t)` is `t` itself.
 */
export function spread(total: number, ratio: Tiers, caps: Tiers = TIER_CAPS): Tiers {
  const sum = ratio[0] + ratio[1] + ratio[2];
  const n = Math.max(0, Math.min(Math.round(total), caps[0] + caps[1] + caps[2]));
  const r = sum > 0 ? ratio : MIXES[1].ratio;
  const rs = r[0] + r[1] + r[2];
  const ideal = r.map((v) => (n * v) / rs);
  const out = ideal.map((v, k) => Math.min(caps[k], Math.floor(v + 1e-9)));
  let left = n - out[0] - out[1] - out[2];
  const order = [0, 1, 2].sort((a, b) => ideal[b] - Math.floor(ideal[b] + 1e-9) - (ideal[a] - Math.floor(ideal[a] + 1e-9)) || r[b] - r[a]);
  while (left > 0) {
    let moved = false;
    for (const k of order) {
      if (left > 0 && out[k] < caps[k]) { out[k]++; left--; moved = true; }
    }
    if (!moved) break;
  }
  return out as Tiers;
}

/** Write a total and a mix into the three `Params` fields. */
export function setCenters(p: Pick<Params, 'regionalCores' | 'townCenters' | 'neighborhoodCenters'>, total: number, ratio: Tiers): void {
  [p.regionalCores, p.townCenters, p.neighborhoodCenters] = spread(total, ratio);
}

/** The preset that gives exactly these counts, or null when they came from a profile's own mix. */
export function mixOf(t: Tiers): (typeof MIXES)[number] | null {
  const n = totalOf(t);
  return MIXES.find((m) => spread(n, m.ratio).every((v, k) => v === t[k])) ?? null;
}
