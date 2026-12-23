/** Steps 4 and 5: the transect zone of each cell in a repair plan. */

import { type CellData, type CenterTier, type ChosenCenter, Domain, FLAG_VIEW_PARK, type Params, Zone } from '../types';
import { isSchoolGround } from './hazards';
import { clamp01 } from './math';
import { UNREACHABLE } from './network';
import { PENALTY_LIMITS, RINGS, TRANSIT_ZONE_REACH } from './standards';

/** Share of a cell in the regulatory floodway above which it is natural land (T1). */
export const NATURAL_FLOODWAY_SHARE = 0.5;

/**
 * Natural by default (Step 2): the regulatory floodway and prominences above the
 * hilltop threshold are T1, whatever their centers or transit would otherwise call for.
 */
export function isNaturalByDefault(f: CellData['fields'], i: number, p: Params): boolean {
  return (p.natural.floodway && f.flood_fw[i] >= NATURAL_FLOODWAY_SHARE) ||
    (p.natural.prominence && f.tpi[i] > p.penalties.hilltop.buffer);
}

/** The highest zone the centers' walk sheds give a cell, and how close it is to one (0-1, by the center's weight). */
export interface Reach { zone: number; access: number }

/** `sites[k]` reads row `k` of `dist` unless it names its own row. Writes into `out` to spare an object per cell. */
export function reachOf(sites: readonly { tier: CenterTier; index?: number }[], dist: Uint16Array, n: number, i: number, out: Reach): void {
  let z: number = Zone.T3, a = 0;
  for (let k = 0; k < sites.length; k++) {
    const m = dist[(sites[k].index ?? k) * n + i];
    if (m === UNREACHABLE) continue;
    const r = RINGS[sites[k].tier];
    if (m <= r.t6) z = Math.max(z, Zone.T6);
    else if (m <= r.t5) z = Math.max(z, Zone.T5);
    else if (m <= r.t4) z = Math.max(z, Zone.T4);
    a = Math.max(a, r.weight * clamp01(1 - m / r.reach));
  }
  out.zone = z;
  out.access = a;
}

/** Penalized land is held to T4 or T3, whatever its center or stop would allow. In a new city, land at the T3 limit is already set aside. */
export const capZone = (z: number, penalty: number): number =>
  penalty > PENALTY_LIMITS.reserve ? Math.min(z, Zone.T3) : penalty > PENALTY_LIMITS.midRise ? Math.min(z, Zone.T4) : z;

/** Farthest walk (m) to a transit stop that lifts land to T4. */
export const transitZoneReach = (p: Params): number => TRANSIT_ZONE_REACH * p.profile.transit;

/** Zones of a repair plan. */
export function assignZones(
  d: CellData, p: Params, domain: Uint8Array, penalty: Float32Array, centers: ChosenCenter[],
  zone: Uint8Array, access: Float32Array,
): void {
  const f = d.fields;
  const stopReach = transitZoneReach(p);
  const at: Reach = { zone: Zone.T3, access: 0 };
  for (let i = 0; i < d.n; i++) {
    if (domain[i] === Domain.Outside) continue;
    if (domain[i] === Domain.Preserve || isNaturalByDefault(f, i, p)) { zone[i] = Zone.T1; continue; }
    // School grounds (Step 2) are reserved like the most penalized land: their buildings stay; no new floor comes.
    if (penalty[i] >= PENALTY_LIMITS.banned || isSchoolGround(f, i, p, true)) { zone[i] = Zone.T2; continue; }
    reachOf(centers, d.centerDist, d.n, i, at);
    // Step 4: frequent-transit stops support general-urban intensity along corridors.
    if (f.d_bus[i] <= stopReach && domain[i] !== Domain.Walkable) at.zone = Math.max(at.zone, Zone.T4);
    zone[i] = capZone(at.zone, penalty[i]);
    access[i] = at.access;
  }
}

/**
 * Public view parks (Step 2, "public access to views"): the best vantage points among `candidates`, at least 400 m apart.
 * A view park is zoned T1, so nothing is built there, and it is open to the public.
 */
export function placeViewParks(d: CellData, count: number, candidate: (i: number) => boolean, zone: Uint8Array, flags: Uint8Array): void {
  if (!(count > 0)) return;
  const f = d.fields, nx = d.manifest.nx;
  const cand: number[] = [];
  for (let i = 0; i < d.n; i++) if (f.view_score[i] >= 0.5 && candidate(i)) cand.push(i);
  cand.sort((a, b) => f.view_score[b] * (5 + f.tpi[b]) - f.view_score[a] * (5 + f.tpi[a]));
  const parks: number[] = [];
  for (const i of cand) {
    if (parks.length >= count) break;
    const x = i % nx, y = (i / nx) | 0;
    if (parks.some((j) => Math.abs((j % nx) - x) + Math.abs(((j / nx) | 0) - y) < 4)) continue;
    parks.push(i);
    flags[i] |= FLAG_VIEW_PARK;
    zone[i] = Zone.T1;
  }
}
