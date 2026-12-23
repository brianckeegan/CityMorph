/** Step 6 and the provocations: who moves in a repair plan (retreat, consolidation, dispersal, decline), and where they go. */

import {
  type CellData, type ChosenCenter, Domain, FLAG_FIRE, FLAG_FLOOD, FLAG_NO_HOMES, FLAG_NUISANCE, FLAG_RETREAT, type Params,
  type SimResult, Zone,
} from '../types';
import { civicExempt, isCivic } from './civic';
import { counted, exposureMaps, floodExposure, RETREAT_MIN_EXPOSURE } from './hazards';
import { clamp01 } from './math';
import { MIN_ROOM, PER_RESIDENT, RINGS, ZONE_STANDARDS } from './standards';
import { freedLand } from './domains';

export interface RetreatPlan {
  /** Residents relocated from each cell, and the share of each cell's land that becomes open space. */
  retreatPop: Float32Array;
  retreatLand: Float32Array;
  /** Residents relocated from each hazard. */
  flood: number;
  fire: number;
  nuisance: number;
  openHa: number;
  /** Residents relocated from each cell by each hazard (the cell's share split in proportion, as the totals above). */
  byHazard: { flood: Float32Array; fire: Float32Array; nuisance: Float32Array };
  /** Share of each cell's residents (civic land aside) each hazard's retreat moves: the retreat share times the exposed share. */
  cleared: { flood: Float32Array; fire: Float32Array; nuisance: Float32Array };
}

/**
 * Managed retreat. In each cell, each enabled hazard relocates its share of the residents on
 * its exposed land; a cell exposed to several loses 1 - prod(1 - share * exposure) of its
 * residents, split among the hazards in proportion. Exposed land takes no new homes
 * (FLAG_NO_HOMES plus a reason flag), whether or not anyone lives there today; cells whose
 * residents move also get FLAG_RETREAT. Flood and fire land becomes open space where the homes were: workplaces stay, with their jobs.
 */
export function managedRetreat(d: CellData, p: Params, domain: Uint8Array, flags: Uint8Array): RetreatPlan {
  const f = d.fields;
  const n = d.n;
  const cellArea = d.manifest.cellSize ** 2;
  const R = p.retreat;
  const out: RetreatPlan = {
    retreatPop: new Float32Array(n), retreatLand: new Float32Array(n), flood: 0, fire: 0, nuisance: 0, openHa: 0,
    byHazard: { flood: new Float32Array(n), fire: new Float32Array(n), nuisance: new Float32Array(n) },
    cleared: { flood: new Float32Array(n), fire: new Float32Array(n), nuisance: new Float32Array(n) },
  };
  if (!(R.flood > 0 || R.fire > 0 || R.nuisance > 0)) return out;
  const ex = exposureMaps(d, p);
  for (let i = 0; i < n; i++) {
    if (domain[i] === Domain.Outside || isCivic(f, i)) continue; // civic land is kept (#135)
    const fl = R.flood > 0 ? floodExposure(f, i, p) : 0;
    const fi = R.fire > 0 ? ex.fire[i] : 0;
    const nu = R.nuisance > 0 ? ex.nuisance[i] : 0;
    // Small slivers of exposure are ignored.
    const sFl = fl >= RETREAT_MIN_EXPOSURE ? R.flood * fl : 0;
    const sFi = fi >= RETREAT_MIN_EXPOSURE ? R.fire * fi : 0;
    const sNu = nu >= RETREAT_MIN_EXPOSURE ? R.nuisance * nu : 0;
    const sum = sFl + sFi + sNu;
    if (sum <= 0) continue;
    flags[i] |= FLAG_NO_HOMES | (sFl > 0 ? FLAG_FLOOD : 0) | (sFi > 0 ? FLAG_FIRE : 0) | (sNu > 0 ? FLAG_NUISANCE : 0);
    if (f.pop0[i] <= 0) continue;
    out.cleared.flood[i] = sFl;
    out.cleared.fire[i] = sFi;
    out.cleared.nuisance[i] = sNu;
    const share = 1 - (1 - sFl) * (1 - sFi) * (1 - sNu);
    const movable = 1 - civicExempt(f, i); // a partly civic cell keeps its civic share
    const r = share * f.pop0[i] * movable;
    out.retreatPop[i] = r;
    out.flood += (r * sFl) / sum;
    out.fire += (r * sFi) / sum;
    out.nuisance += (r * sNu) / sum;
    out.byHazard.flood[i] = (r * sFl) / sum;
    out.byHazard.fire[i] = (r * sFi) / sum;
    out.byHazard.nuisance[i] = (r * sNu) / sum;
    out.retreatLand[i] = freedLand(f, i, (1 - (1 - sFl) * (1 - sFi)) * movable);
    out.openHa += (out.retreatLand[i] * cellArea * f.city[i]) / 10_000;
    flags[i] |= FLAG_RETREAT;
  }
  return out;
}

/** Residents of cell `i` on land with `hazard` that covers `share` of it. `cleared` false: land that hazard's retreat does not reach. */
export type ExposedCount = (i: number, share: number, hazard: keyof RetreatPlan['cleared'], cleared?: boolean) => number;

/**
 * Residents still on exposed land in a repair plan. Retreat takes people off the exposed part of a cell only, so of those
 * who stay, fewer live on it than the cell's exposed share says. With everyone evenly spread, a retreat share r and an
 * exposed share e, (e - re) / (1 - re) of them do. Kept civic land and new homes are not part of a retreat: they count at the
 * cell's share. `residents` is everyone in the cell after the plan and `lost` those who left it by any move.
 */
export function exposedAfter(d: CellData, p: Params, retreat: RetreatPlan, lost: Float32Array, residents: (i: number) => number): ExposedCount {
  const f = d.fields;
  return (i, share, hazard, cleared = true) => {
    const s = retreat.cleared[hazard][i];
    if (!(s > 0)) return residents(i) * share;
    const stay = Math.max(0, f.pop0[i] - lost[i]);
    const kept = Math.min(stay, f.pop0[i] * civicExempt(f, i));
    const left = s < 1 ? (share - (cleared ? Math.min(p.retreat[hazard] * share, s) : 0)) / (1 - s) : 0;
    return (residents(i) - stay + kept) * share + (stay - kept) * Math.min(1, left);
  };
}

export interface ConsolidationPlan {
  /** Residents relocated from each cell, and the share of each cell's land that becomes open space. */
  pop: Float32Array;
  land: Float32Array;
  /** Residents relocated in all, and the open space (ha) their land becomes. */
  moved: number;
  openHa: number;
}

/**
 * Sending areas for consolidation (issue #116): sprawl residential cells (cul-de-sac subdivisions, the
 * low-density, car-dependent fabric of Step 1) that stay T3 sub-urban after Step 4 and lie outside the
 * T4 walk shed of every center, so no center or transit corridor lifts them. A resident who already
 * retreated does not move twice: the share applies to the residents retreat left behind. Their land
 * becomes open space in proportion to the share who leave (the lots, not the streets).
 */
export function consolidate(
  d: CellData, p: Params, domain: Uint8Array, zone: Uint8Array, centers: ChosenCenter[], retreatPop: Float32Array,
  flags: Uint8Array,
): ConsolidationPlan {
  const f = d.fields;
  const n = d.n;
  const cellArea = d.manifest.cellSize ** 2;
  const out: ConsolidationPlan = { pop: new Float32Array(n), land: new Float32Array(n), moved: 0, openHa: 0 };
  const share = clamp01(p.consolidation ?? 0);
  if (!(share > 0)) return out;
  for (let i = 0; i < n; i++) {
    if (domain[i] !== Domain.SprawlResidential || zone[i] !== Zone.T3 || !(f.pop0[i] > 0) || isCivic(f, i)) continue;
    if (centers.some((c) => d.centerDist[c.index * n + i] <= RINGS[c.tier].t4)) continue;
    const left = f.pop0[i] * (1 - civicExempt(f, i)) - retreatPop[i];
    if (!(left > 0)) continue;
    const r = share * left;
    out.pop[i] = r;
    out.moved += r;
    out.land[i] = freedLand(f, i, r / f.pop0[i]);
    out.openHa += (out.land[i] * cellArea * f.city[i]) / 10_000;
    flags[i] |= FLAG_RETREAT; // the change map's red arm and the removed-building flags read it
  }
  return out;
}

/** How strongly exposed land pulls new residents at full "into hazard zones" (added to a suitability near 0-1). */
export const HAZARD_PULL = 0.6;

/**
 * "Move people into hazard zones" (the negative side of the hazard slider): the Step 2 exposure weights for flood,
 * wildfire and nuisance land shrink by (1 - share), and the natural-by-default floodway protection is lifted, so
 * exposed land can hold new homes. Hospitals, schools, views, slopes and streams keep their protections. Returns
 * `p` itself at 0, so every default run is untouched. Exposure itself (what the metrics count) still reads `p`.
 */
export function relaxedHazards(p: Params): Params {
  const s = clamp01(p.hazardInto ?? 0);
  if (!(s > 0)) return p;
  const k = 1 - s;
  const pen = p.penalties;
  return {
    ...p,
    penalties: {
      ...pen,
      flood: { ...pen.flood, weight: pen.flood.weight * k },
      fire: { ...pen.fire, weight: pen.fire.weight * k },
      nuisance: { ...pen.nuisance, weight: pen.nuisance.weight * k },
    },
    natural: { ...p.natural, floodway: false },
  };
}

interface ExposedLand { score: Float32Array; flood: Float32Array; fire: Float32Array; nuisance: Float32Array }

/** Per cell, the share exposed to each hazard (slivers under RETREAT_MIN_EXPOSURE ignored) and the largest of the three. */
export function exposedLand(d: CellData, p: Params, domain: Uint8Array): ExposedLand {
  const n = d.n, f = d.fields;
  const ex = exposureMaps(d, p);
  const out = { score: new Float32Array(n), flood: new Float32Array(n), fire: new Float32Array(n), nuisance: new Float32Array(n) };
  for (let i = 0; i < n; i++) {
    if (domain[i] === Domain.Outside) continue;
    out.flood[i] = counted(floodExposure(f, i, p));
    out.fire[i] = counted(ex.fire[i]);
    out.nuisance[i] = counted(ex.nuisance[i]);
    out.score[i] = Math.max(out.flood[i], out.fire[i], out.nuisance[i]);
  }
  return out;
}

/** New residents who ended up on exposed land, by hazard (a cell exposed to several splits its residents in proportion). */
export function placedIntoHazard(x: ExposedLand, newFloor: Float32Array, zone: Uint8Array): NonNullable<SimResult['intoHazard']> {
  const out = { flood: 0, fire: 0, nuisance: 0, total: 0 };
  for (let i = 0; i < newFloor.length; i++) {
    const sum = x.flood[i] + x.fire[i] + x.nuisance[i];
    if (!(newFloor[i] > 0) || !(sum > 0)) continue;
    const r = (newFloor[i] * ZONE_STANDARDS[zone[i]].resShare) / PER_RESIDENT;
    out.flood += (r * x.flood[i]) / sum;
    out.fire += (r * x.fire[i]) / sum;
    out.nuisance += (r * x.nuisance[i]) / sum;
    out.total += r;
  }
  return out;
}

interface Move { pop: Float32Array; land: Float32Array; moved: number }

/**
 * Dispersal (negative "Move outlying residents to centers"): a share of the residents in the T4 walk sheds of
 * every center leave for the periphery. Their buildings lose that share of floor (the land stays built), and a
 * resident retreat or consolidation already moved does not move twice. The centers still take new homes, less the share that leaves;
 * the caller sets FLAG_RETREAT on the cells once it has worked out their room.
 */
export function disperse(
  d: CellData, p: Params, domain: Uint8Array, centers: ChosenCenter[], taken: Float32Array,
): Move {
  const n = d.n, f = d.fields;
  const out: Move = { pop: new Float32Array(n), land: new Float32Array(n), moved: 0 };
  const share = clamp01(-(p.consolidation ?? 0));
  if (!(share > 0)) return out;
  for (let i = 0; i < n; i++) {
    if (domain[i] === Domain.Outside || !(f.pop0[i] > 0) || isCivic(f, i)) continue;
    if (!centers.some((c) => d.centerDist[c.index * n + i] <= RINGS[c.tier].t4)) continue;
    const left = f.pop0[i] * (1 - civicExempt(f, i)) - taken[i];
    if (!(left > 0)) continue;
    out.pop[i] = share * left;
    out.moved += share * left;
  }
  return out;
}

/**
 * Sites for dispersed residents, in order: vacant land first (the greenfield at the edge of the city), then any
 * other low-density (T3) cell outside every center's walk shed; within each, the farthest from the city's
 * center of population first. Cells must have room for new homes.
 */
export function peripheryOrder(
  d: CellData, domain: Uint8Array, zone: Uint8Array, capacity: Float32Array, centers: ChosenCenter[], flags: Uint8Array,
): number[] {
  const n = d.n, f = d.fields, nx = d.manifest.nx, size = d.manifest.cellSize;
  let cx = 0, cy = 0, w = 0;
  for (let i = 0; i < n; i++) {
    const m = f.pop0[i] * (domain[i] === Domain.Outside ? 0 : 1);
    cx += m * (i % nx); cy += m * Math.floor(i / nx); w += m;
  }
  if (w > 0) { cx /= w; cy /= w; }
  const radius = (i: number) => Math.hypot((i % nx) - cx, Math.floor(i / nx) - cy) * size;
  const outside = (i: number) => !centers.some((c) => d.centerDist[c.index * n + i] <= RINGS[c.tier].t4);
  const vacant: number[] = [], other: number[] = [];
  for (let i = 0; i < n; i++) {
    if (!(capacity[i] > MIN_ROOM) || zone[i] !== Zone.T3 || flags[i] & FLAG_RETREAT || !outside(i)) continue;
    (domain[i] === Domain.Vacant ? vacant : other).push(i);
  }
  const far = (a: number, b: number) => radius(b) - radius(a);
  return [...vacant.sort(far), ...other.sort(far)];
}

/**
 * Population decline (negative "New residents to welcome"): -target residents leave, from the cells that suit
 * residents least. Order: land exposed to flood, wildfire or nuisances first (the more exposed, the earlier), then
 * the least central (lowest access to a center), with sprawl residential land ahead of walkable fabric. A cell is
 * vacated whole before the next starts, so most of the loss shows as cleared buildings (#109 red ghosts) rather
 * than a thin loss everywhere; the last cell is partly vacated. Vacated lots become open space. Never more than
 * the residents who remain.
 */
export function decline(
  d: CellData, p: Params, domain: Uint8Array, access: Float32Array, taken: Float32Array, flags: Uint8Array,
): Move {
  const n = d.n, f = d.fields;
  const out: Move = { pop: new Float32Array(n), land: new Float32Array(n), moved: 0 };
  const want = p.growthMode === 'buildout' ? 0 : -(p.targetResidents ?? 0);
  if (!(want > 0)) return out;
  const x = exposedLand(d, p, domain);
  const score = new Float32Array(n);
  const cand: number[] = [];
  for (let i = 0; i < n; i++) {
    if (domain[i] === Domain.Outside || isCivic(f, i) || !(f.pop0[i] * (1 - civicExempt(f, i)) - taken[i] > 0)) continue;
    score[i] = 2 * x.score[i] + (1 - access[i]) + (domain[i] === Domain.SprawlResidential ? 0.25 : 0);
    cand.push(i);
  }
  cand.sort((a, b) => score[b] - score[a] || a - b);
  let need = want;
  for (const i of cand) {
    if (!(need > 0)) break;
    const left = f.pop0[i] * (1 - civicExempt(f, i)) - taken[i];
    const r = Math.min(left, need);
    out.pop[i] = r;
    out.moved += r;
    need -= r;
    out.land[i] = freedLand(f, i, r / f.pop0[i]);
    flags[i] |= FLAG_RETREAT;
  }
  return out;
}

/** Receiving areas for transferred rights: the T4 walk sheds of the core and town centers. */
export function inReceivingArea(d: CellData, centers: ChosenCenter[], i: number): boolean {
  for (const c of centers) {
    if (c.tier === 'neighborhood') continue;
    if (d.centerDist[c.index * d.n + i] <= RINGS[c.tier].t4) return true;
  }
  return false;
}
