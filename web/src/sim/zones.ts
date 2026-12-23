/** Steps 4 and 5: the transect zone of each cell in a repair plan. */

import { type CellData, type CenterTier, type ChosenCenter, Domain, FLAG_VIEW_PARK, type Params, Zone, ZoneWhy } from '../types';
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

/** The zone `m` meters of walking from a center. A ring of 0 is no ring: only a regional core has T6. */
export const ringZone = (r: { t6: number; t5: number; t4: number }, m: number): number =>
  (r.t6 > 0 && m <= r.t6 ? Zone.T6 : m <= r.t5 ? Zone.T5 : m <= r.t4 ? Zone.T4 : Zone.T3);

/** The highest zone the centers' walk sheds give a cell, and how close it is to one (0-1, by the center's weight). */
export interface Reach { zone: number; access: number }

/** `sites[k]` reads row `k` of `dist` unless it names its own row. Writes into `out` to spare an object per cell. */
export function reachOf(sites: readonly { tier: CenterTier; index?: number }[], dist: Uint16Array, n: number, i: number, out: Reach): void {
  let z: number = Zone.T3, a = 0;
  for (let k = 0; k < sites.length; k++) {
    const m = dist[(sites[k].index ?? k) * n + i];
    if (m === UNREACHABLE) continue;
    const r = RINGS[sites[k].tier];
    z = Math.max(z, ringZone(r, m));
    a = Math.max(a, r.weight * clamp01(1 - m / r.reach));
  }
  out.zone = z;
  out.access = a;
}

/**
 * Penalized land is held to T4 or T3, whatever its center or stop would allow. `zoned` is the penalty without the 500-year floodplain: that land
 * holds less, but it is outside what flood rules regulate, and much of it lies behind levees. In a new city, land at the T3 limit is already set aside.
 */
export const capZone = (z: number, penalty: number, zoned: number): number =>
  penalty > PENALTY_LIMITS.reserve ? Math.min(z, Zone.T3) : zoned > PENALTY_LIMITS.midRise ? Math.min(z, Zone.T4) : z;

/** What gave a cell the zone it ends with: a center's ring, a stop, neither, or its penalty. */
export const zoneWhy = (ring: number, lifted: number, final: number): ZoneWhy =>
  final < lifted ? ZoneWhy.Capped : lifted > ring ? ZoneWhy.Stop : ring > Zone.T3 ? ZoneWhy.Center : ZoneWhy.Base;

/** Farthest walk (m) to a transit stop that lifts land to T4. */
export const transitZoneReach = (p: Params): number => TRANSIT_ZONE_REACH * p.profile.transit;

/** Zones of a repair plan. */
export function assignZones(
  d: CellData, p: Params, domain: Uint8Array, penalty: Float32Array, zoned: Float32Array, centers: ChosenCenter[],
  zone: Uint8Array, access: Float32Array, why: Uint8Array,
): void {
  const f = d.fields;
  const stopReach = transitZoneReach(p);
  const at: Reach = { zone: Zone.T3, access: 0 };
  for (let i = 0; i < d.n; i++) {
    if (domain[i] === Domain.Outside) continue;
    // How central every cell is, whatever its zone: a falling population leaves the least central first.
    reachOf(centers, d.centerDist, d.n, i, at);
    access[i] = at.access;
    const natural = isNaturalByDefault(f, i, p);
    if (domain[i] === Domain.Preserve || natural) { zone[i] = Zone.T1; why[i] = natural ? ZoneWhy.Natural : ZoneWhy.Open; continue; }
    // School grounds (Step 2) are reserved like the most penalized land: their buildings stay; no new floor comes.
    if (penalty[i] >= PENALTY_LIMITS.banned || isSchoolGround(f, i, p, true)) { zone[i] = Zone.T2; why[i] = penalty[i] >= PENALTY_LIMITS.banned ? ZoneWhy.Penalty : ZoneWhy.Kept; continue; }
    const ring = at.zone;
    // Step 4: frequent-transit stops support general-urban intensity along corridors.
    if (f.d_bus[i] <= stopReach && domain[i] !== Domain.Walkable) at.zone = Math.max(at.zone, Zone.T4);
    zone[i] = capZone(at.zone, penalty[i], zoned[i]);
    why[i] = zoneWhy(ring, at.zone, zone[i]);
  }
}

/**
 * Public view parks (Step 2, "public access to views"): the best vantage points among `candidates`, at least 400 m apart.
 * A view park is zoned T1, so nothing is built there, and it is open to the public.
 */
export function placeViewParks(d: CellData, count: number, candidate: (i: number) => boolean, zone: Uint8Array, flags: Uint8Array, why: Uint8Array): void {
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
    why[i] = ZoneWhy.ViewPark;
  }
}
