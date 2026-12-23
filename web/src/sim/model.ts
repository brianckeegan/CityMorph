/**
 * Regional sprawl-repair model, after the seven-step sector-mapping method in
 * Tachieva, *Sprawl Repair Manual* (Island Press, 2010), chapter 3:
 *
 *   1. Determine repair domains        -> classifyDomains()
 *   2. Delineate preservation areas    -> penalties()
 *   3. Prioritize commercial nodes     -> chooseCenters()
 *   4. Prioritize transit networks     -> transit access term in suitability
 *   5. Identify repair targets         -> assignZones() + allocate()
 *   6. Transfer development rights     -> managed retreat from flood, fire and nuisances
 *   7. Assemble the sector map         -> sectors()
 *
 * Pure functions over typed arrays so it runs identically in a Web Worker and in tests.
 */

import {
  type CellData, type CenterTier, type ChosenCenter, type Metrics, type Params, type SimResult,
  Domain, FLAG_FIRE, FLAG_FLOOD, FLAG_NATURAL, FLAG_NO_HOMES, FLAG_NUISANCE, FLAG_RETREAT, FLAG_VIEW_CAPPED,
  FLAG_VIEW_PARK, RS_TIER, RS_USE, Sector, Zone,
} from '../types';
import {
  RETREAT_MIN_EXPOSURE, civicMetrics, counted, exposureMaps, floodExposure, isSchoolGround, quasiExposure, reservedShare,
  withinShare,
} from './hazards';
import { cellDistancesFrom } from './network';
import { footprintCells, relocationSummary, withRelocation } from './relocate';
import { runCleanSlate } from './cleanSlate';
import { runGrowth } from './growth';
import { FREQUENT_REACH } from './frequent';
import { MIN_HOMES, ratio } from './ratio';
import { SPACING, pickSites, sitingScore } from './siting';
import { frequentSiting, scaffoldUse, sitingFactor } from './scaffold';
import { isCityCell } from './today';
import { CI_THRESHOLD, civicExempt, civicShare, isCivic } from './civic';
import { mitigatedCells, mitigationMetrics, withoutMitigation } from './mitigate';
import { distinctNames, eligibleClusters } from './centerNames';
import { PRODUCTIVE_GREEN, fitMove, rightSize, summarize as summarizeRightsize } from './overlays/rightsize';
import { whoRetreats } from './demographics';
import { accessResult, withAccess, withHubs } from './overlays/access';
import { waterCapRoom, waterKeep, waterNetwork, withWater } from './overlays/water';
import { clusterAllocate, clusterOn, clusterStats } from './overlays/cluster';
import { todaySource } from './transitAnchor';
import { QUIET_BONUS, RECLAIM_FRONTAGE, streetCells, streetOnPlan, streetStats } from './overlays/street';

export const UNREACHABLE = 65535;

/** Urban standards per transect zone (gross figures over a whole 1-ha cell incl. streets). */
export const ZONE_STANDARDS: Record<number, { far: number; stories: number; coverage: number; resShare: number }> = {
  [Zone.T3]: { far: 0.45, stories: 3, coverage: 0.35, resShare: 1.0 },
  [Zone.T4]: { far: 1.1, stories: 4, coverage: 0.45, resShare: 0.9 },
  [Zone.T5]: { far: 2.2, stories: 6, coverage: 0.55, resShare: 0.75 },
  [Zone.T6]: { far: 3.6, stories: 10, coverage: 0.6, resShare: 0.6 },
};

/** Pedestrian-shed reach (m of walking) that defines each zone ring, by center tier. */
export const RINGS: Record<CenterTier, { t6: number; t5: number; t4: number; reach: number; weight: number }> = {
  core: { t6: 300, t5: 650, t4: 1100, reach: 1600, weight: 1.0 },
  town: { t6: 0, t5: 400, t4: 800, reach: 1200, weight: 0.85 },
  neighborhood: { t6: 0, t5: 120, t4: 400, reach: 600, weight: 0.6 },
};

export const HOUSING = { unitSize: 85, householdSize: 2.1, baselineHouseholdSize: 2.3, m2PerJob: 45 };
export const FLOOR_H = 3.3;
/** The intensity slider's top (Step 5). */
export const MAX_INTENSITY = 1.6;
export const ACRE = 4046.86;
/** Parking reform (#130; Shoup 2005, Gabbe et al. 2020). At full strength this share of a cell's parking is redeveloped
 *  (the rest stays for access, accessible spaces and loading); of what is redeveloped where the cell takes new homes,
 *  this share is built on and the remainder becomes green and stormwater land (a fixed split, not a setting). */
export const PARKING_RECOVERABLE = 0.8;
export const PARKING_BUILT_SHARE = 0.7;
/** Dropping minimums lifts the floor-area ratio by up to this much where a quarter of the cell or more is parking. */
export const PARKING_FAR_RELIEF = 0.15;

const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v);
const smooth = (a: number, b: number, v: number) => {
  const t = clamp01((v - a) / (b - a || 1e-6));
  return t * t * (3 - 2 * t);
};

// --------------------------------------------------------------------------- step 1
export function classifyDomains(d: CellData, p: Params): Uint8Array {
  const f = d.fields;
  const out = new Uint8Array(d.n);
  for (let i = 0; i < d.n; i++) {
    if (!isCityCell(f.city[i])) continue;
    const blue = p.blueLine.enabled && f.elev[i] > p.blueLine.elevation;
    const floor = f.floor_res[i] + f.floor_nonres[i];
    if (f.open[i] + f.water[i] > 0.6 || (blue && floor < 500)) out[i] = Domain.Preserve;
    // Civic and institutional land (#135) is the campus-and-institutional domain; older bundles use the campus mask.
    else if (f.civic ? civicShare(f, i) >= CI_THRESHOLD : f.campus[i] > 0.5) out[i] = Domain.Campus;
    else if (f.lu_ind[i] > 0.4) out[i] = Domain.Industrial;
    else if (f.lu_com[i] + f.parking[i] > 0.35 || f.floor_nonres[i] > Math.max(1500, 1.5 * f.floor_res[i]))
      out[i] = Domain.Commercial;
    else if (floor < 300 && f.bldg_cov[i] < 0.03) out[i] = f.open[i] > 0.3 ? Domain.Preserve : Domain.Vacant;
    else if (f.int_density[i] >= 55 && f.deadend[i] < 0.2) out[i] = Domain.Walkable;
    else out[i] = Domain.SprawlResidential;
  }
  // Provocation (#154): the grounds of a relocated facility are ordinary developable land, not open space.
  if (p.relocate) {
    const gone = footprintCells(d, p);
    for (let i = 0; i < d.n; i++) {
      if (!gone[i] || out[i] !== Domain.Preserve || f.water[i] > 0.6) continue;
      if (p.blueLine.enabled && f.elev[i] > p.blueLine.elevation) continue;
      out[i] = Domain.Vacant;
    }
  }
  return out;
}

// --------------------------------------------------------------------------- step 2
/** The most storeys a view corridor with height limit `cap` (m) allows, at the view protection's weight; 99 where there is none. */
export const viewStoriesOf = (cap: number, weight: number): number =>
  weight > 0 && cap < 900 ? Math.max(0, Math.floor(cap / FLOOR_H) + Math.round((1 - weight) * 8)) : 99;

/** Combined development penalty in [0, 1] from hazards and landscape features. */
export function penalties(d: CellData, p: Params, out: Float32Array, viewStories: Float32Array): void {
  const f = d.fields;
  const s = p.profile.terrainSensitivity;
  const { flood, stream, lake, slope, hilltop, views, fire, nuisance, quasi } = p.penalties;
  const ex = exposureMaps(d, p);
  const mit = d.mitigation;
  const qx = quasiExposure(d, p);
  // Overlay (#127), Step 2b: the blue-green network. "Into hazard zones" (#121) relaxes its flow-path term in a repair.
  const wn = p.water?.on ? waterNetwork(d, p.water, p.plan) : null;
  const flowRelax = p.plan === 'repair' ? 1 - clamp01(p.hazardInto ?? 0) : 1;
  for (let i = 0; i < d.n; i++) {
    if (f.city[i] < 0.5) continue;
    const fl = clamp01(
      f.flood_fw[i] + f.flood_100[i] + 0.45 * f.flood_500[i] +
        0.6 * withinShare(flood.buffer, f.d_flood_min[i], f.d_flood_max[i]) * (1 - f.flood_fw[i] - f.flood_100[i]),
    );
    const st = withinShare(stream.buffer, f.d_stream_min[i], f.d_stream_max[i]);
    const lk = withinShare(lake.buffer, f.d_lake_min[i], f.d_lake_max[i]);
    const sl = 0.5 * smooth(slope.buffer * 0.8, slope.buffer * 1.2, f.slope[i]) +
      0.5 * smooth(slope.buffer * 0.9, slope.buffer * 1.3, f.slope_p90[i]);
    const hl = smooth(hilltop.buffer, hilltop.buffer * 2, f.tpi[i]);
    let keep = 1;
    keep *= 1 - clamp01(flood.weight * s) * fl;
    // Mitigated land is still residual risk: a Step 2-style weight keeps development off it in part.
    if (mit) keep *= 1 - clamp01(p.mitigation.penalty * s) * mit.residual[i];
    keep *= 1 - clamp01(stream.weight * s) * st;
    keep *= 1 - clamp01(lake.weight * s) * lk;
    keep *= 1 - clamp01(slope.weight * s) * sl;
    keep *= 1 - clamp01(hilltop.weight * s) * hl;
    keep *= 1 - clamp01(fire.weight * s) * ex.fireBuffered[i];
    keep *= 1 - clamp01(nuisance.weight * s) * ex.nuisance[i];
    // Hospitals and emergency stations: a softer nuisance. Weight only; no ban, no retreat.
    keep *= 1 - clamp01(quasi.weight * s) * qx[i];
    if (wn) keep = waterKeep(wn, i, keep, s, flowRelax);
    if (p.blueLine.enabled && f.elev[i] > p.blueLine.elevation) keep = 0;
    out[i] = 1 - keep;
    // View corridors cap height rather than reduce land; weight 1 = strict.
    const cap = f.view_cap[i];
    // Strict (weight 1): no new floor may rise into a sightline, even one story.
    viewStories[i] = viewStoriesOf(cap, views.weight);
  }
}

// --------------------------------------------------------------------------- step 3
const REACH_LIMIT = 2400; // m; matches the pipeline's city2graph threshold

export interface CenterPlan {
  centers: ChosenCenter[];
  dist: Uint16Array;
  siting: Float32Array;
}

/** The cell a hand-placed center (issue #162) sits in. */
export function addedCell(d: CellData, a: { x: number; y: number }): number {
  const { nx, ny, cellSize } = d.manifest;
  const col = Math.min(nx - 1, Math.max(0, Math.floor(a.x / cellSize))), row = Math.min(ny - 1, Math.max(0, Math.floor(a.y / cellSize)));
  return row * nx + col;
}

/** Walking distances (m) from `cell`, into `out`: on the walk network when the city has one, else by straight line. */
function distancesFrom(d: CellData, cell: number, out: Uint16Array): void {
  if (d.walk) { cellDistancesFrom(d.walk, cell, d.fields.snap, REACH_LIMIT, out, new Float32Array(d.walk.offsets.length - 1)); return; }
  const { nx, cellSize } = d.manifest;
  const cx = cell % nx, cy = Math.floor(cell / nx);
  for (let i = 0; i < out.length; i++) {
    const m = Math.hypot((i % nx) - cx, Math.floor(i / nx) - cy) * cellSize * 1.3;
    out[i] = m <= REACH_LIMIT ? Math.round(m) : UNREACHABLE;
  }
}

export function chooseCenters(d: CellData, p: Params, penalty: Float32Array): CenterPlan {
  const { centers, cellSize, nx, streetNames } = d.manifest;
  const n = d.n;
  const tiers: CenterTier[] = [
    ...Array<CenterTier>(p.regionalCores).fill('core'),
    ...Array<CenterTier>(p.townCenters).fill('town'),
    ...Array<CenterTier>(p.neighborhoodCenters).fill('neighborhood'),
  ];
  const excluded = new Set(p.excludedCenters);
  const mode = d.walk ? p.centerSiting : 'activity';
  // Experiment (#160): favor sites near today's frequent stops (more where frequent lines meet); null with the option off or no frequent lines.
  const scaf = scaffoldUse(d, p);
  const near = scaf && scaf.siting > 0 ? sitingFactor(frequentSiting(d, scaf.src), scaf.siting) : null;
  // Issue #162: hand-placed centers come first, on top of the counts; the tier the user chose wins over the slot's.
  const added = p.addedCenters ?? [];
  const over = p.centerTiers ?? {};
  const addedCells = added.map((a) => addedCell(d, a));
  const addedChosen = (): ChosenCenter[] => added.map((a, k) => ({
    id: `m${k}`, index: k, name: `Added center ${k + 1}`, tier: a.tier, added: true,
    x: a.x, y: a.y, duPerAcre: 0, duPerAcreBefore: 0,
  }));
  const addedDist = (dist: Uint16Array) => addedCells.forEach((cell, k) => distancesFrom(d, cell, dist.subarray(k * n, (k + 1) * n)));

  if (mode === 'activity') {
    const eligible = eligibleClusters(d);
    const ranked0 = centers
      .map((c, k) => {
        const col = Math.floor(c.x / cellSize), row = Math.floor(c.y / cellSize);
        const pen = penalty[row * nx + col] ?? 0;
        const score = c.activity * (1 - 0.8 * pen);
        return { c, k, score: near ? score * near(row * nx + col) : score };
      })
      .filter((r) => eligible.has(r.k) && !excluded.has(`a${r.k}`))
      .sort((a, b) => b.score - a.score);
    // A cluster within the spacing of a hand-placed center gives way to it.
    const ranked: typeof ranked0 = [];
    for (const r of ranked0) {
      if (ranked.length >= tiers.length) break;
      const tier = tiers[ranked.length];
      if (added.some((a) => Math.hypot(a.x - r.c.x, a.y - r.c.y) < SPACING[tier])) continue;
      ranked.push(r);
    }
    const dist = new Uint16Array((added.length + ranked.length) * n);
    addedDist(dist);
    ranked.forEach((r, slot) => dist.set(d.centerDist.subarray(r.k * n, (r.k + 1) * n), (added.length + slot) * n));
    return {
      centers: distinctNames([...addedChosen(), ...ranked.map((r, slot) => ({
        id: `a${r.k}`, index: added.length + slot, name: r.c.name, tier: over[`a${r.k}`] ?? tiers[slot], x: r.c.x, y: r.c.y, duPerAcre: 0, duPerAcreBefore: 0,
      }))], d),
      dist,
      siting: new Float32Array(n),
    };
  }

  const siting = sitingScore(d, p, mode);
  const excludedCells = new Set([...excluded].filter((id) => id.startsWith('c')).map((id) => Number(id.slice(1))));
  const sites = pickSites(d, siting, tiers, excludedCells, addedCells.map((cell, k) => ({ cell, tier: added[k].tier, score: siting[cell] })));
  const dist = new Uint16Array((added.length + sites.length) * n);
  addedDist(dist);
  const scratch = new Float32Array(d.walk!.offsets.length - 1);
  const chosen: ChosenCenter[] = addedChosen();
  for (const s of sites) {
    const slot = chosen.length;
    cellDistancesFrom(d.walk!, s.cell, d.fields.snap, REACH_LIMIT, dist.subarray(slot * n, (slot + 1) * n), scratch);
    const sid = d.fields.street ? d.fields.street[s.cell] : -1;
    const street = streetNames && sid >= 0 ? streetNames[sid] : null;
    chosen.push({
      id: `c${s.cell}`, index: slot, tier: over[`c${s.cell}`] ?? s.tier,
      name: street ? `${street} site` : `Site ${slot + 1 - added.length}`,
      x: ((s.cell % nx) + 0.5) * cellSize, y: (Math.floor(s.cell / nx) + 0.5) * cellSize,
      duPerAcre: 0, duPerAcreBefore: 0,
    });
  }
  return { centers: distinctNames(chosen, d), dist, siting };
}

// --------------------------------------------------------------------------- step 5a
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

export function assignZones(
  d: CellData, p: Params, domain: Uint8Array, penalty: Float32Array, centers: ChosenCenter[],
  zone: Uint8Array, access: Float32Array,
): void {
  const f = d.fields;
  const n = d.n;
  const transitReach = 220 * p.profile.transit;
  for (let i = 0; i < n; i++) {
    if (domain[i] === Domain.Outside) continue;
    if (isNaturalByDefault(f, i, p)) {
      zone[i] = Zone.T1;
      continue;
    }
    if (domain[i] === Domain.Preserve || penalty[i] >= 0.95) {
      zone[i] = domain[i] === Domain.Preserve ? Zone.T1 : Zone.T2;
      continue;
    }
    // School grounds (Step 2): reserved, T2 and sector O-2. Their buildings stay; no new floor comes.
    if (isSchoolGround(f, i, p, true)) {
      zone[i] = Zone.T2;
      continue;
    }
    let z: number = Zone.T3;
    let a = 0;
    for (const c of centers) {
      const dist = d.centerDist[c.index * n + i];
      if (dist === UNREACHABLE) continue;
      const r = RINGS[c.tier];
      if (dist <= r.t6) z = Math.max(z, Zone.T6);
      else if (dist <= r.t5) z = Math.max(z, Zone.T5);
      else if (dist <= r.t4) z = Math.max(z, Zone.T4);
      a = Math.max(a, r.weight * clamp01(1 - dist / r.reach));
    }
    // Step 4: frequent-transit stops support general-urban intensity along corridors.
    if (f.d_bus[i] <= transitReach && domain[i] !== Domain.Walkable) z = Math.max(z, Zone.T4);
    if (penalty[i] > 0.6) z = Math.min(z, Zone.T3);
    else if (penalty[i] > 0.35) z = Math.min(z, Zone.T4);
    zone[i] = z;
    access[i] = a;
  }
}

const REPAIR_POTENTIAL: Record<number, number> = {
  [Domain.Commercial]: 1.0,
  [Domain.Industrial]: 0.75,
  [Domain.SprawlResidential]: 0.7,
  [Domain.Campus]: 0.45,
  [Domain.Walkable]: 0.35,
  [Domain.Vacant]: 0.3,
};

// --------------------------------------------------------------------------- main
export function runSimulation(d: CellData, p: Params): SimResult {
  // Provocation (#154): relocated facilities are read as gone, so the model sees no buffer around them.
  const r = runPlan(d, withRelocation(p));
  const relocated = relocationSummary(d, p, r.centers);
  if (relocated) r.relocated = relocated;
  return r;
}

/** One growth run with its overlays and access figures. The averaged plan (ensemble.ts) uses it for every run, so it reports what a single run does. */
export const growthRun = (d: CellData, p: Params): SimResult =>
  withAccess(streetOnPlan(withWater(d, p, runGrowth(d, p)), d, p), d, p);

function runPlan(d: CellData, p: Params): SimResult {
  d = mitigatedCells(d, p);
  if (p.plan === 'clean') return withAccess(streetOnPlan(withWater(d, p, runCleanSlate(d, p)), d, p), d, p);
  if (p.plan === 'growth') return growthRun(d, p);
  const t0 = performance.now();
  const f = d.fields;
  const n = d.n;
  const cellArea = d.manifest.cellSize ** 2;

  const domain = classifyDomains(d, p);
  const penalty = new Float32Array(n);
  const viewStories = new Float32Array(n);
  // Provocation (#121): "into hazard zones" relaxes the Step 2 exposure penalties (and lifts the natural floodway).
  const pe = relaxedHazards(p);
  penalties(d, pe, penalty, viewStories);
  // Overlay, street space (#126): the calm cells, before the centers are chosen. Nothing changes while it is off.
  const street = p.street?.on ? streetCells(d, p.street) : null;

  // Overlay (#129, access): with it on, small mixed-use hubs join the centers where the most residents lack everyday functions.
  const plan = withHubs(d, p, chooseCenters(d, p, penalty), penalty);
  const centers = plan.centers;
  // From here on, center rows index the per-run distance table.
  d = { ...d, centerDist: plan.dist };
  const zone = new Uint8Array(n);
  const access = new Float32Array(n);
  assignZones(d, pe, domain, penalty, centers, zone, access);

  // Public view parks (Step 2, "public access to views"): best vantage points on prominences.
  const flags = new Uint8Array(n);
  for (let i = 0; i < n; i++) if (domain[i] !== Domain.Outside && isNaturalByDefault(f, i, pe)) flags[i] |= FLAG_NATURAL;
  if (p.viewParks > 0) {
    const cand: number[] = [];
    for (let i = 0; i < n; i++) {
      // Buildable land, or a natural-by-default prominence: T1 zoning keeps it unbuilt,
      // a view park also opens it to the public.
      const natural = zone[i] === Zone.T1 && (flags[i] & FLAG_NATURAL) !== 0;
      if ((zone[i] < Zone.T3 && !natural) || f.view_score[i] < 0.5 || f.bldg_cov[i] > 0.12) continue;
      cand.push(i);
    }
    cand.sort((a, b) => f.view_score[b] * (5 + f.tpi[b]) - f.view_score[a] * (5 + f.tpi[a]));
    const nx = d.manifest.nx;
    const taken: number[] = [];
    for (const i of cand) {
      if (taken.length >= p.viewParks) break;
      const x = i % nx, y = (i / nx) | 0;
      if (taken.some((j) => Math.abs((j % nx) - x) + Math.abs(((j / nx) | 0) - y) < 4)) continue;
      taken.push(i);
      flags[i] |= FLAG_VIEW_PARK;
      zone[i] = Zone.T1;
    }
  }

  // Step 6: managed retreat. A share of the residents on exposed land relocates to the
  // centers through transfer of development rights. Flood and fire land becomes open space;
  // nuisance buffers keep their jobs but take no new homes.
  const retreat = managedRetreat(d, pe === p ? p : { ...p, retreat: { flood: 0, fire: 0, nuisance: 0 } }, domain, flags);
  const retreated = retreat.flood + retreat.fire + retreat.nuisance;
  // Consolidation (issue #116): a share of what is left in the outlying low-density cells joins them. Retreat
  // comes first, so a cell that is both exposed and outlying loses each resident at most once.
  const consol = consolidate(d, p, domain, zone, centers, retreat.retreatPop, flags);
  const moved = retreated + consol.moved;
  // Provocations (#121): residents leave the centers' walk sheds for the periphery (negative consolidation), and
  // the city shrinks (negative target). Both leave only after retreat and consolidation have taken their share.
  const taken = new Float32Array(n);
  for (let i = 0; i < n; i++) taken[i] = retreat.retreatPop[i] + consol.pop[i];
  const disp = disperse(d, p, domain, centers, taken, flags);
  for (let i = 0; i < n; i++) taken[i] += disp.pop[i];
  // Overlay (issue #128), Step 5b: right-sizing ranks cells by distress. Its ranking replaces the decline rule above,
  // and with a target of zero or more the transform tier consolidates into the stabilize tier.
  const rsz = p.rightsize?.on ? rightSize(d, p, domain, taken, flags, FLAG_RETREAT) : null;
  const dec = rsz ? rsz.decline : decline(d, p, domain, access, taken, flags);
  const rsMove = rsz?.consolidate;

  // Step 5b: capacity and suitability.
  const capacity = new Float32Array(n);
  const suitability = new Float32Array(n);
  const stories = new Uint8Array(n);
  const greenShare = 0.06 * p.profile.green;
  const perResident = HOUSING.unitSize / HOUSING.householdSize;
  const into = p.hazardInto > 0 ? exposedLand(d, p, domain) : null;
  // Parking reform (#130): the share of each cell that is parking and may be redeveloped. All zero at 0.
  const reform = p.parkingReform ?? 0;
  const parkRec = new Float32Array(n);
  if (reform > 0) for (let i = 0; i < n; i++) if (domain[i] !== Domain.Outside) parkRec[i] = reform * PARKING_RECOVERABLE * f.parking[i] * (1 - civicExempt(f, i));
  const wn = p.water?.on ? waterNetwork(d, p.water, 'repair') : null; // overlay (#127): impervious cap beside the network
  // Room each limit holds back (new residents), for the shortfall message.
  const limits = { height: 0, protections: 0, views: 0, intensity: 0 };
  for (let i = 0; i < n; i++) {
    const z = zone[i];
    const existing = f.floor_res[i] + f.floor_nonres[i];
    stories[i] = Math.max(1, Math.round(f.bldg_h[i] / FLOOR_H));
    if (z < Zone.T3 || flags[i] & (FLAG_VIEW_PARK | FLAG_RETREAT | FLAG_NO_HOMES)) continue;
    const std = ZONE_STANDARDS[z];
    // School grounds and kept hospitals and emergency stations take no new floor; a partial cell loses its share.
    const open = f.city[i] * clamp01(1 - f.open[i] - f.water[i]) * (1 - reservedShare(f, i, p, true));
    // Street space: interior street given back, a share of it as frontage the cell can build on.
    const netLand = clamp01(1 - f.road[i] - greenShare + (street ? RECLAIM_FRONTAGE * street.reclaim[i] : 0));
    // Fewer parking minimums: released parking land counts as buildable, and the FAR rises where parking was common.
    const built = parkRec[i] * PARKING_BUILT_SHARE;
    const relief = 1 + PARKING_FAR_RELIEF * reform * clamp01(f.parking[i] * 4);
    const land = built > 0 ? clamp01(netLand + built) : netLand;
    const room = (st: number, pen: number, k = p.profile.intensity) =>
      Math.max(0, Math.min(std.far * k * relief, st * std.coverage * land) * open * (1 - pen) * cellArea - existing);
    const capped = Math.min(std.stories, p.maxStories);
    const st = Math.min(capped, viewStories[i]);
    if (st < capped) flags[i] |= FLAG_VIEW_CAPPED;
    const cap0 = st > 0 ? room(st, penalty[i]) : 0;
    const cap = wn ? Math.min(cap0, waterCapRoom(wn, f, i, std.stories, cellArea)) : cap0;
    const toResidents = std.resShare / perResident;
    limits.height += (room(Math.min(std.stories, viewStories[i]), penalty[i]) - cap) * toResidents;
    limits.views += (room(capped, penalty[i]) - cap) * toResidents;
    limits.protections += (st > 0 ? room(st, 0) - cap : 0) * toResidents;
    limits.intensity += (st > 0 ? room(st, penalty[i], Math.max(MAX_INTENSITY, p.profile.intensity)) - cap : 0) * toResidents;
    if (st === 0) continue;
    capacity[i] = cap;
    const connectivity = clamp01(f.int_density[i] / 100);
    const transit = clamp01(1 - f.d_bus[i] / 800) * p.profile.transit;
    const newStreets = (p.profile.streetConversion - 1) * (1 - connectivity);
    const potential = (REPAIR_POTENTIAL[domain[i]] ?? 0.3) + (0.5 + 0.25 * reform) * f.parking[i] + 0.3 * newStreets;
    suitability[i] = 0.42 * access[i] + 0.2 * transit + 0.28 * potential + 0.1 * connectivity - 0.5 * penalty[i];
    // Provocation (#121): exposed land is cheap and open, so new residents are drawn to it.
    if (into) suitability[i] += HAZARD_PULL * p.hazardInto * into.score[i];
    // Street space: a quiet street is a small draw.
    if (street && street.cellOf[i] >= 0) suitability[i] += QUIET_BONUS;
  }

  // Dispersal only moves as many residents as the periphery has room for, so no one is lost.
  const edge = disp.moved > 0 ? peripheryOrder(d, domain, zone, capacity, centers, flags) : [];
  if (disp.moved > 0) {
    let room = 0;
    for (const i of edge) room += (capacity[i] * ZONE_STANDARDS[zone[i]].resShare) / perResident;
    if (room < disp.moved) {
      const k = room / disp.moved;
      for (let i = 0; i < n; i++) disp.pop[i] *= k;
      disp.moved = room;
    }
  }
  // Right-sizing moves only as many residents as the stabilize tier has room for, so no one is lost.
  let rsRoom = 0;
  const rsWant = rsMove?.moved ?? 0;
  if (rsz && rsMove && rsMove.moved > 0) {
    for (let i = 0; i < n; i++)
      if (rsz.tier[i] === RS_TIER.stabilize && capacity[i] > 50 && suitability[i] > 0.05) rsRoom += (capacity[i] * ZONE_STANDARDS[zone[i]].resShare) / perResident;
    fitMove(rsMove, rsRoom);
  }
  const rsMoved = rsMove?.moved ?? 0;
  // What leaves each cell, and the share of its land that becomes open space, by any of the moves.
  let retreatPop = retreat.retreatPop, retreatLand = retreat.retreatLand;
  for (const part of [consol, disp, dec, ...(rsMove ? [rsMove] : [])]) {
    if (!(part.moved > 0)) continue;
    const pop = retreatPop, land = retreatLand;
    retreatPop = pop.map((v, i) => v + part.pop[i]);
    retreatLand = land.map((v, i) => 1 - (1 - v) * (1 - part.land[i]));
  }

  // Step 5c: target-driven allocation, best sites first. Residents who retreated or consolidated are
  // rehoused first, in the walk sheds of the core and town centers (the receiving areas). Cells
  // that lose residents carry FLAG_RETREAT, which keeps new homes off them.
  const order: number[] = [];
  for (let i = 0; i < n; i++) if (capacity[i] > 50 && suitability[i] > 0.05) order.push(i);
  order.sort((a, b) => suitability[b] - suitability[a]);
  const buildout = p.growthMode === 'buildout';
  // A negative target only removes residents (dec); nothing is added beyond those who moved.
  const target = buildout ? Infinity : Math.max(0, p.targetResidents) + moved + disp.moved + rsMoved;
  const newFloor = new Float32Array(n);
  let placed = 0;
  const fill = (goal: number, pick: (i: number) => boolean, ranked: number[] = order) => {
    for (const i of ranked) {
      if (placed >= goal) break;
      if (!pick(i)) continue;
      const resShare = ZONE_STANDARDS[zone[i]].resShare;
      const room = (capacity[i] * resShare) / perResident - (newFloor[i] * resShare) / perResident;
      if (room <= 0) continue;
      const take = Math.min(room, goal - placed);
      newFloor[i] += (take * perResident) / resShare;
      placed += take;
    }
  };
  if (moved > 0) fill(moved, (i) => inReceivingArea(d, centers, i));
  // Dispersal: housed in new low-density development at the edge, vacant land first.
  let dispersedPlaced = 0;
  if (disp.moved > 0) {
    const before = placed;
    fill(placed + disp.moved, () => true, edge);
    dispersedPlaced = placed - before;
  }
  // Right-sizing: the transform tier's residents are rehoused in the stabilize tier.
  let rsPlaced = 0;
  if (rsMoved > 0) {
    const before = placed;
    fill(placed + rsMoved, (i) => rsz!.tier[i] === RS_TIER.stabilize);
    rsPlaced = placed - before;
  }
  // Overlay (#163): with a pull, the rest are placed in batches that each see where the last went; with none, the single pass.
  if (clusterOn(p) && Number.isFinite(target)) {
    placed = clusterAllocate({
      d, cl: p.cluster, order, suitability, capacity, newFloor, resShare: (i) => ZONE_STANDARDS[zone[i]].resShare, perResident, placed, target,
    });
  } else fill(target, () => true);

  // Parking reform: where a cell took new homes, its released parking is built on in part; anywhere else, or the rest,
  // becomes green and stormwater land.
  let parkBuiltHa = 0, parkGreenHa = 0;
  const parkGreen = reform > 0 ? new Float32Array(n) : undefined;
  if (parkGreen) {
    for (let i = 0; i < n; i++) {
      if (parkRec[i] <= 0) continue;
      const toBuild = newFloor[i] > 0 && capacity[i] > 0 ? parkRec[i] * PARKING_BUILT_SHARE : 0;
      parkGreen[i] = parkRec[i] - toBuild;
      const ha = (cellArea * f.city[i]) / 10_000;
      parkBuiltHa += toBuild * ha;
      parkGreenHa += parkGreen[i] * ha;
    }
  }

  // Heights for rendering.
  const totalFloor = new Float32Array(n);
  const lostFloor = new Float32Array(n);
  const height = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const existing = f.floor_res[i] + f.floor_nonres[i];
    const removed = retreatPop[i] > 0 ? (retreatPop[i] / Math.max(f.pop0[i], 1e-6)) * f.floor_res[i] : 0;
    lostFloor[i] = removed;
    totalFloor[i] = existing - removed + newFloor[i];
    if (newFloor[i] > 0) {
      const std = ZONE_STANDARDS[zone[i]];
      const footprint = Math.max(f.bldg_cov[i] * cellArea, std.coverage * cellArea * f.city[i] * (1 - f.road[i]) * 0.8);
      const s = Math.min(Math.max(stories[i], Math.ceil(totalFloor[i] / Math.max(footprint, 1))), Math.min(std.stories, p.maxStories, viewStories[i]));
      stories[i] = Math.max(1, s);
    }
    height[i] = totalFloor[i] > 30 ? stories[i] * FLOOR_H : 0;
  }

  const sector = sectors(domain, zone, newFloor, penalty, flags, centers, d, p);
  const baseline = metrics(withoutMitigation(d), p, centers, domain, null);
  // Right-sizing: the result record, and the use of each freed lot for the metrics.
  const rightsize = rsz ? summarizeRightsize(d, p, rsz, domain, p.growthMode !== 'buildout' && (p.targetResidents ?? 0) < 0 ? 'decline' : 'consolidate', [dec, ...(rsMove ? [rsMove] : [])], {
    removed: dec.moved, moved: rsMoved, stuck: Math.max(0, rsWant - rsMoved), placedInStabilize: rsPlaced,
    destCells: newFloor.reduce((a, v, i) => a + (v > 0 && rsz.tier[i] === RS_TIER.stabilize && rsMoved > 0 ? 1 : 0), 0),
  }) : undefined;
  const prop = { newFloor, zone, flags, retreatPop, retreatLand, height, viewStories, parkGreen, reuse: rightsize?.reuse, reclaim: street?.reclaim };
  const proposed = metrics(d, p, centers, domain, prop);
  const residents = new Float32Array(n);
  for (let i = 0; i < n; i++) if (domain[i] !== Domain.Outside) residents[i] = residentsAt(d, i, prop);
  for (const c of centers) {
    c.duPerAcreBefore = shedDensity(d, c, null);
    c.duPerAcre = shedDensity(d, c, prop);
  }
  proposed.transitSupportiveCenters = centers.filter((c) => c.duPerAcre >= 15).length;
  baseline.transitSupportiveCenters = centers.filter((c) => c.duPerAcreBefore >= 15).length;
  // Access to the six everyday functions (#129): reported with the overlay off too, since it only reads the plan.
  const accessOut = accessResult(d, p, centers, residents, plan.hubs.map((h) => ({ id: h.id, tier: h.tier, cell: h.cell })), { builtToday: true });
  // Who retreats (#153): the block-group demographics of the residents each retreat moves and of those left exposed.
  const who = whoRetreats(d, p, domain, retreat.byHazard, residents);

  // Overlay (#163): where the new floor went, reported at a pull of 0 too.
  const clusterHomes = new Float32Array(n);
  for (let i = 0; i < n; i++) if (newFloor[i] > 0) clusterHomes[i] = (newFloor[i] * ZONE_STANDARDS[zone[i]].resShare) / perResident;
  const clusterOut = clusterStats({ d, newFloor, homes: clusterHomes, src: todaySource(d) });

  return withWater(d, p, {
    plan: 'repair', access: accessOut, streets: new Uint8Array(0), corridors: [], stops: [],
    zone, sector, domain, penalty, suitability, newFloor, totalFloor, height, stories, residents, flags, centers,
    centerDist: plan.dist, siting: plan.siting,
    baseline, proposed, placedResidents: placed - moved - disp.moved - rsMoved, shortfall: buildout ? 0 : Math.max(0, target - placed),
    retreatedResidents: retreated, lostResidents: retreatPop, lostFloor, limits,
    retreat: { flood: retreat.flood, fire: retreat.fire, nuisance: retreat.nuisance, openHa: retreat.openHa },
    consolidatedResidents: consol.moved + rsMoved, consolidatedPop: rsMove && rsMoved > 0 ? consol.pop.map((v, i) => v + rsMove.pop[i]) : consol.pop,
    consolidatedOpenHa: consol.openHa + (rsMove ? rsMove.land.reduce((a, v, i) => a + (v * cellArea * f.city[i]) / 10_000, 0) : 0),
    declinedResidents: dec.moved, declinedPop: dec.pop, dispersedResidents: disp.moved, dispersedPop: disp.pop, dispersedPlaced,
    ...(parkGreen ? {
      parkingReform: reform, parkingRecovered: parkRec, parkingRecoveredHa: parkBuiltHa + parkGreenHa,
      parkingToBuildHa: parkBuiltHa, parkingToGreenHa: parkGreenHa,
    } : {}),
    cluster: clusterOut,
    ...(rightsize ? { rightsize } : {}),
    ...(who ? { who } : {}),
    ...(into ? { intoHazard: placedIntoHazard(into, newFloor, zone) } : {}),
    ...(street ? { street: {
      mode: street.mode, calm: Uint8Array.from(street.cellOf, (c) => (c >= 0 ? 1 : 0)), reclaim: street.reclaim,
      filters: street.filterPoints, stats: streetStats(street, residents),
    } } : {}),
    ms: performance.now() - t0,
  });
}

// --------------------------------------------------------------------------- step 6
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
}

/**
 * Managed retreat. In each cell, each enabled hazard relocates its share of the residents on
 * its exposed land; a cell exposed to several loses 1 - prod(1 - share * exposure) of its
 * residents, split among the hazards in proportion. Exposed land takes no new homes
 * (FLAG_NO_HOMES plus a reason flag), whether or not anyone lives there today; cells whose
 * residents move also get FLAG_RETREAT.
 */
export function managedRetreat(d: CellData, p: Params, domain: Uint8Array, flags: Uint8Array): RetreatPlan {
  const f = d.fields;
  const n = d.n;
  const cellArea = d.manifest.cellSize ** 2;
  const R = p.retreat;
  const out: RetreatPlan = {
    retreatPop: new Float32Array(n), retreatLand: new Float32Array(n), flood: 0, fire: 0, nuisance: 0, openHa: 0,
    byHazard: { flood: new Float32Array(n), fire: new Float32Array(n), nuisance: new Float32Array(n) },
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
    out.retreatLand[i] = (1 - (1 - sFl) * (1 - sFi)) * movable;
    out.openHa += (out.retreatLand[i] * cellArea * f.city[i]) / 10_000;
    flags[i] |= FLAG_RETREAT;
  }
  return out;
}

export interface ConsolidationPlan {
  /** Residents relocated from each cell, and the share of each cell's land that becomes open space. */
  pop: Float32Array;
  land: Float32Array;
  /** Residents relocated in all, the cells they leave, and the open space (ha) their land becomes. */
  moved: number;
  cells: number;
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
  const out: ConsolidationPlan = { pop: new Float32Array(n), land: new Float32Array(n), moved: 0, cells: 0, openHa: 0 };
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
    out.cells++;
    out.land[i] = (r / f.pop0[i]) * clamp01(1 - f.road[i] - f.open[i] - f.water[i]);
    out.openHa += (out.land[i] * cellArea * f.city[i]) / 10_000;
    flags[i] |= FLAG_RETREAT; // the change map's red arm and the removed-building flags read it
  }
  return out;
}

// --------------------------------------------------------------------------- provocations (issue #121)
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
function exposedLand(d: CellData, p: Params, domain: Uint8Array): ExposedLand {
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
function placedIntoHazard(x: ExposedLand, newFloor: Float32Array, zone: Uint8Array): NonNullable<SimResult['intoHazard']> {
  const out = { flood: 0, fire: 0, nuisance: 0, total: 0 };
  const perResident = HOUSING.unitSize / HOUSING.householdSize;
  for (let i = 0; i < newFloor.length; i++) {
    const sum = x.flood[i] + x.fire[i] + x.nuisance[i];
    if (!(newFloor[i] > 0) || !(sum > 0)) continue;
    const r = (newFloor[i] * ZONE_STANDARDS[zone[i]].resShare) / perResident;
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
 * resident retreat or consolidation already moved does not move twice.
 */
export function disperse(
  d: CellData, p: Params, domain: Uint8Array, centers: ChosenCenter[], taken: Float32Array, flags: Uint8Array,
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
    flags[i] |= FLAG_RETREAT;
  }
  return out;
}

/**
 * Sites for dispersed residents, in order: vacant land first (the greenfield at the edge of the city), then any
 * other low-density (T3) cell outside every center's walk shed; within each, the farthest from the city's
 * center of population first. Cells must have room for new homes.
 */
function peripheryOrder(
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
    if (!(capacity[i] > 50) || zone[i] !== Zone.T3 || flags[i] & FLAG_RETREAT || !outside(i)) continue;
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
    out.land[i] = (r / f.pop0[i]) * clamp01(1 - f.road[i] - f.open[i] - f.water[i]);
    flags[i] |= FLAG_RETREAT;
  }
  return out;
}

/** Receiving areas for transferred rights: the T4 walk sheds of the core and town centers. */
function inReceivingArea(d: CellData, centers: ChosenCenter[], i: number): boolean {
  for (const c of centers) {
    if (c.tier === 'neighborhood') continue;
    if (d.centerDist[c.index * d.n + i] <= RINGS[c.tier].t4) return true;
  }
  return false;
}

// --------------------------------------------------------------------------- step 7
function sectors(
  domain: Uint8Array, zone: Uint8Array, newFloor: Float32Array, penalty: Float32Array, flags: Uint8Array,
  centers: ChosenCenter[], d: CellData, p: Params,
): Uint8Array {
  const out = new Uint8Array(domain.length);
  const n = d.n;
  for (let i = 0; i < domain.length; i++) {
    if (domain[i] === Domain.Outside) continue;
    // Detention basins are open space given up to flood storage.
    // Civic and institutional land (#135) is kept as it is, whatever else the cell is.
    if (isCivic(d.fields, i)) out[i] = Sector.CI;
    else if (d.mitigation && d.mitigation.basin[i] > 0) out[i] = Sector.O2;
    else if (domain[i] === Domain.Preserve || zone[i] === Zone.T1 || flags[i] & FLAG_VIEW_PARK) out[i] = Sector.O1;
    // School grounds are reserved open land, buildings and all.
    else if (isSchoolGround(d.fields, i, p, true)) out[i] = Sector.O2;
    // Flood and fire land under retreat becomes open space once its residents leave, or if unbuilt.
    else if (flags[i] & (FLAG_FLOOD | FLAG_FIRE) && (flags[i] & FLAG_RETREAT || d.fields.bldg_cov[i] < 0.08)) out[i] = Sector.O2;
    // Nuisance buffers: a special district where jobs stay and homes are not added.
    else if (flags[i] & FLAG_NUISANCE) out[i] = Sector.SD;
    // Reservation areas are hazard land that should become open space: mostly unbuilt.
    else if ((zone[i] === Zone.T2 || penalty[i] > 0.6) && d.fields.bldg_cov[i] < 0.08) out[i] = Sector.O2;
    else if (newFloor[i] <= 0) out[i] = zone[i] >= Zone.T4 && penalty[i] <= 0.6 ? Sector.G2 : Sector.G1;
    else {
      let nearCore = false;
      for (const c of centers) {
        const dist = d.centerDist[c.index * n + i];
        if (c.tier !== 'neighborhood' && dist <= RINGS[c.tier].t5) nearCore = true;
      }
      if (nearCore) out[i] = Sector.G4;
      else if (domain[i] === Domain.Commercial || domain[i] === Domain.SprawlResidential) out[i] = Sector.G5;
      else out[i] = zone[i] >= Zone.T5 ? Sector.G3 : Sector.G2;
    }
  }
  return out;
}

// --------------------------------------------------------------------------- metrics
interface Proposal {
  newFloor: Float32Array;
  zone: Uint8Array;
  flags: Uint8Array;
  retreatPop: Float32Array;
  retreatLand?: Float32Array;
  /** Right-sizing: the use of the land each cell frees (RS_USE), for the metrics. */
  reuse?: Uint8Array;
  height?: Float32Array;
  viewStories?: Float32Array;
  /** Parking reform: the share of each cell's area that was parking and becomes green land. */
  parkGreen?: Float32Array;
  /** Street space (#126): share of each cell's area reclaimed from interior street, as green space or plaza (the frontage part is built, so counts in the new floor). */
  reclaim?: Float32Array;
}

function residentsAt(d: CellData, i: number, prop: Proposal | null): number {
  const base = d.fields.pop0[i];
  if (!prop) return base;
  const z = prop.zone[i];
  const res = prop.newFloor[i] > 0 ? (prop.newFloor[i] * ZONE_STANDARDS[z].resShare) / (HOUSING.unitSize / HOUSING.householdSize) : 0;
  return base - prop.retreatPop[i] + res;
}

function homesAt(d: CellData, i: number, prop: Proposal | null): number {
  const baseHomes = d.fields.pop0[i] / HOUSING.baselineHouseholdSize;
  if (!prop) return baseHomes;
  const z = prop.zone[i];
  const newHomes = prop.newFloor[i] > 0 ? (prop.newFloor[i] * ZONE_STANDARDS[z].resShare) / HOUSING.unitSize : 0;
  return baseHomes - prop.retreatPop[i] / HOUSING.baselineHouseholdSize + newHomes;
}

function shedDensity(d: CellData, c: ChosenCenter, prop: Proposal | null): number {
  let homes = 0, area = 0;
  const cellArea = d.manifest.cellSize ** 2;
  for (let i = 0; i < d.n; i++) {
    if (!isCityCell(d.fields.city[i])) continue;
    if (d.centerDist[c.index * d.n + i] > 400) continue;
    homes += homesAt(d, i, prop);
    area += cellArea * d.fields.city[i] * (1 - d.fields.open[i] - d.fields.water[i]);
  }
  return area > 0 ? homes / (area / ACRE) : 0;
}

/** Grid distance (m) to the nearest green cell, by two-pass chamfer transform. */
export function greenDistance(d: CellData, green: Uint8Array): Float32Array {
  const { nx, ny, cellSize } = d.manifest;
  const dist = new Float32Array(nx * ny).fill(1e9);
  for (let i = 0; i < dist.length; i++) if (green[i]) dist[i] = 0;
  const a = cellSize, b = cellSize * Math.SQRT2;
  for (let y = 0; y < ny; y++)
    for (let x = 0; x < nx; x++) {
      const i = y * nx + x;
      let v = dist[i];
      if (x > 0) v = Math.min(v, dist[i - 1] + a);
      if (y > 0) {
        v = Math.min(v, dist[i - nx] + a);
        if (x > 0) v = Math.min(v, dist[i - nx - 1] + b);
        if (x < nx - 1) v = Math.min(v, dist[i - nx + 1] + b);
      }
      dist[i] = v;
    }
  for (let y = ny - 1; y >= 0; y--)
    for (let x = nx - 1; x >= 0; x--) {
      const i = y * nx + x;
      let v = dist[i];
      if (x < nx - 1) v = Math.min(v, dist[i + 1] + a);
      if (y < ny - 1) {
        v = Math.min(v, dist[i + nx] + a);
        if (x < nx - 1) v = Math.min(v, dist[i + nx + 1] + b);
        if (x > 0) v = Math.min(v, dist[i + nx - 1] + b);
      }
      dist[i] = v;
    }
  return dist;
}

/** A hectare counts as developed today when buildings and pavement cover a real share of it. */
export function isDeveloped(f: CellData['fields'], i: number): boolean {
  return f.bldg_cov[i] + f.road[i] + f.parking[i] > 0.12 && f.open[i] < 0.5;
}

export function metrics(
  d: CellData, p: Params, centers: ChosenCenter[], domain: Uint8Array, prop: Proposal | null,
): Metrics {
  const f = d.fields;
  const n = d.n;
  const cellArea = d.manifest.cellSize ** 2;
  const green = new Uint8Array(n);
  let greenM2 = 0, pop = 0, homes = 0, jobs = 0, inShed = 0, nearTransit = 0, nearFreq = 0, flood = 0, hilltop = 0;
  let fireRes = 0, fireBufRes = 0, nuisanceRes = 0, noiseRes = 0;
  const ex = exposureMaps(d, p);
  let impervious = 0, land = 0, devLand = 0, bufferFloor = 0, viewConflicts = 0, developed = 0;
  const greenShare = 0.06 * p.profile.green;
  for (let i = 0; i < n; i++) {
    if (domain[i] === Domain.Outside) continue;
    const a = cellArea * f.city[i];
    let g = (f.open[i] + f.park[i] * 0.5) * a;
    let imp = (f.bldg_cov[i] + f.road[i] + f.parking[i]) * a;
    const newF = prop ? prop.newFloor[i] : 0;
    if (prop) {
      if (prop.flags[i] & FLAG_VIEW_PARK) g = Math.max(g, a * (1 - f.bldg_cov[i]));
      const opened = prop.retreatLand?.[i] ?? 0;
      if (opened > 0) {
        // Retreated flood and fire land becomes open space; its buildings come out.
        g += opened * a;
        imp -= opened * f.bldg_cov[i] * a;
        // Right-sizing: stormwater land also lifts the parking on it; productive landscape counts as half green space.
        const use = prop.reuse?.[i] ?? 0;
        if (use === RS_USE.water) imp -= opened * f.parking[i] * a;
        else if (use === RS_USE.productive) g -= opened * a * (1 - PRODUCTIVE_GREEN);
      }
      const pg = prop.parkGreen?.[i] ?? 0;
      if (pg > 0) { g += pg * a; imp -= pg * a; }
      const back = prop.reclaim?.[i] ?? 0;
      if (back > 0) {
        // Street space: the interior street given back leaves the pavement; the part that stays public is green or plaza.
        const area = back * cellArea;
        g += area * (1 - RECLAIM_FRONTAGE);
        imp -= area;
      }
      if (newF > 0) {
        g += greenShare * a;
        const z = prop.zone[i];
        // New floor area adds footprint on top of what exists, net of paved parking it replaces.
        const fp = newF / Math.max(ZONE_STANDARDS[z].stories * 0.8, 1);
        imp += Math.max(0, fp - f.parking[i] * a * 0.7);
        const nearWater = withinShare(p.penalties.stream.buffer, f.d_stream_min[i], f.d_stream_max[i]) +
          withinShare(p.penalties.lake.buffer, f.d_lake_min[i], f.d_lake_max[i]);
        bufferFloor += newF * clamp01(nearWater);
        if (prop.height && f.view_cap[i] < 900 && prop.height[i] > f.view_cap[i]) viewConflicts++;
      }
    }
    if (g > 0.25 * a) green[i] = 1;
    greenM2 += Math.min(g, a);
    const r = residentsAt(d, i, prop);
    pop += r;
    homes += homesAt(d, i, prop);
    jobs += f.jobs0[i] + (newF > 0 && prop ? (newF * (1 - ZONE_STANDARDS[prop.zone[i]].resShare)) / HOUSING.m2PerJob : 0);
    let shed = false;
    for (const c of centers) if (d.centerDist[c.index * n + i] <= 400) { shed = true; break; }
    if (shed) inShed += r;
    if (f.d_bus[i] <= 400) nearTransit += r;
    if (f.d_freq && f.d_freq[i] <= FREQUENT_REACH) nearFreq += r;
    flood += r * clamp01(f.flood_fw[i] + f.flood_100[i]);
    fireRes += r * counted(ex.fire[i]);
    fireBufRes += r * counted(ex.fireBuffered[i]);
    nuisanceRes += r * counted(ex.buffer[i]);
    noiseRes += r * counted(ex.noise[i]);
    if (f.tpi[i] > p.penalties.hilltop.buffer) hilltop += r / HOUSING.householdSize;
    impervious += Math.min(Math.max(imp, 0), a);
    land += a;
    if (domain[i] !== Domain.Preserve) devLand += a * (1 - f.open[i] - f.water[i]);
    if (isDeveloped(f, i) || newF > 0) developed += a;
  }
  const mit = mitigationMetrics(d, (i) => residentsAt(d, i, prop), (i) => domain[i] !== Domain.Outside,
    (i) => (prop && prop.newFloor[i] > 0 ? (prop.newFloor[i] * ZONE_STANDARDS[prop.zone[i]].resShare) / HOUSING.unitSize : 0));
  // Residents within a 400 m (5-minute) reach of green space.
  const gd = greenDistance(d, green);
  let nearGreen = 0;
  for (let i = 0; i < n; i++) if (domain[i] !== Domain.Outside && gd[i] <= 400) nearGreen += residentsAt(d, i, prop);
  const civic = civicMetrics(d, p, (i) => (domain[i] === Domain.Outside ? 0 : homesAt(d, i, prop)),
    (i) => (domain[i] === Domain.Outside || !prop || prop.newFloor[i] <= 0 ? 0
      : (prop.newFloor[i] * ZONE_STANDARDS[prop.zone[i]].resShare) / HOUSING.unitSize));
  return {
    population: pop,
    homes,
    jobs,
    ...civic,
    greenHa: greenM2 / 10_000,
    greenPerResident: ratio(greenM2, pop),
    nearGreenShare: ratio(nearGreen, pop),
    walkShedShare: ratio(inShed, pop),
    transitShare: ratio(nearTransit, pop),
    ...(f.d_freq ? { frequentShare: ratio(nearFreq, pop) } : {}),
    floodResidents: flood,
    floodResidentsBefore: mit.floodBefore,
    mitigatedResidents: mit.residents,
    mitigatedHa: mit.ha,
    mitigationAchieved: mit.achieved,
    mitigationCost: mit.cost,
    detentionHa: mit.detentionHa,
    fillM3: mit.fillM3,
    leveeAgainResidents: mit.againResidents,
    mitigatedProtected: mit.protectedResidents,
    fillExposedResidents: mit.exposedResidents,
    fillExposedHa: mit.exposedHa,
    greenwayHa: mit.greenwayHa,
    mitigatedNewHomes: mit.newHomes,
    fireResidents: fireRes,
    fireBufferedResidents: fireBufRes,
    nuisanceResidents: nuisanceRes,
    noiseResidents: noiseRes,
    bufferFloorArea: bufferFloor,
    viewConflicts,
    hilltopHomes: hilltop,
    imperviousShare: land > 0 ? impervious / land : 0,
    developedHa: developed / 10_000,
    jobsPerHome: ratio(jobs, homes, MIN_HOMES),
    densityDuAc: devLand > 0 ? homes / (devLand / ACRE) : 0,
    transitSupportiveCenters: 0,
  };
}
