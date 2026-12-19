/**
 * Regional sprawl-repair model, after the seven-step sector-mapping method in
 * Tachieva, *Sprawl Repair Manual* (Island Press, 2010), chapter 3:
 *
 *   1. Determine repair domains        -> classifyDomains()
 *   2. Delineate preservation areas    -> penalties()
 *   3. Prioritize commercial nodes     -> chooseCenters()
 *   4. Prioritize transit networks     -> transit access term in suitability
 *   5. Identify repair targets         -> assignZones() + allocate()
 *   6. Transfer development rights     -> flood retreat feeding the target
 *   7. Assemble the sector map         -> sectors()
 *
 * Pure functions over typed arrays so it runs identically in a Web Worker and in tests.
 */

import {
  type CellData, type CenterTier, type ChosenCenter, type Metrics, type Params, type SimResult,
  Domain, FLAG_NATURAL, FLAG_RETREAT, FLAG_VIEW_CAPPED, FLAG_VIEW_PARK, Sector, Zone,
} from '../types';
import { cellDistancesFrom } from './network';
import { runCleanSlate } from './cleanSlate';
import { pickSites, sitingScore } from './siting';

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
export const ACRE = 4046.86;

const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v);
const smooth = (a: number, b: number, v: number) => {
  const t = clamp01((v - a) / (b - a || 1e-6));
  return t * t * (3 - 2 * t);
};
/** Share of a cell within `buffer` m of a feature, from its min/max distance to that feature. */
const withinShare = (buffer: number, dmin: number, dmax: number) =>
  buffer <= dmin ? 0 : buffer >= dmax ? 1 : (buffer - dmin) / Math.max(dmax - dmin, 1);

// --------------------------------------------------------------------------- step 1
export function classifyDomains(d: CellData, p: Params): Uint8Array {
  const f = d.fields;
  const out = new Uint8Array(d.n);
  for (let i = 0; i < d.n; i++) {
    if (f.city[i] < 0.5) continue;
    const blue = p.blueLine.enabled && f.elev[i] > p.blueLine.elevation;
    const floor = f.floor_res[i] + f.floor_nonres[i];
    if (f.open[i] + f.water[i] > 0.6 || (blue && floor < 500)) out[i] = Domain.Preserve;
    else if (f.campus[i] > 0.5) out[i] = Domain.Campus;
    else if (f.lu_ind[i] > 0.4) out[i] = Domain.Industrial;
    else if (f.lu_com[i] + f.parking[i] > 0.35 || f.floor_nonres[i] > Math.max(1500, 1.5 * f.floor_res[i]))
      out[i] = Domain.Commercial;
    else if (floor < 300 && f.bldg_cov[i] < 0.03) out[i] = f.open[i] > 0.3 ? Domain.Preserve : Domain.Vacant;
    else if (f.int_density[i] >= 55 && f.deadend[i] < 0.2) out[i] = Domain.Walkable;
    else out[i] = Domain.SprawlResidential;
  }
  return out;
}

// --------------------------------------------------------------------------- step 2
/** Combined development penalty in [0, 1] from hazards and landscape features. */
export function penalties(d: CellData, p: Params, out: Float32Array, viewStories: Float32Array): void {
  const f = d.fields;
  const s = p.profile.terrainSensitivity;
  const { flood, stream, lake, slope, hilltop, views } = p.penalties;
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
    keep *= 1 - clamp01(stream.weight * s) * st;
    keep *= 1 - clamp01(lake.weight * s) * lk;
    keep *= 1 - clamp01(slope.weight * s) * sl;
    keep *= 1 - clamp01(hilltop.weight * s) * hl;
    if (p.blueLine.enabled && f.elev[i] > p.blueLine.elevation) keep = 0;
    out[i] = 1 - keep;
    // View corridors cap height rather than reduce land; weight 1 = strict.
    const cap = f.view_cap[i];
    // Strict (weight 1): no new floor may rise into a sightline, even one story.
    viewStories[i] = views.weight > 0 && cap < 900
      ? Math.max(0, Math.floor(cap / FLOOR_H) + Math.round((1 - views.weight) * 8))
      : 99;
  }
}

// --------------------------------------------------------------------------- step 3
const REACH_LIMIT = 2400; // m; matches the pipeline's city2graph threshold

export interface CenterPlan {
  centers: ChosenCenter[];
  dist: Uint16Array;
  siting: Float32Array;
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

  if (mode === 'activity') {
    const ranked = centers
      .map((c, k) => {
        const col = Math.floor(c.x / cellSize), row = Math.floor(c.y / cellSize);
        const pen = penalty[row * nx + col] ?? 0;
        return { c, k, score: c.activity * (1 - 0.8 * pen) };
      })
      .filter((r) => !excluded.has(`a${r.k}`))
      .sort((a, b) => b.score - a.score)
      .slice(0, tiers.length);
    const dist = new Uint16Array(ranked.length * n);
    ranked.forEach((r, slot) => dist.set(d.centerDist.subarray(r.k * n, (r.k + 1) * n), slot * n));
    return {
      centers: ranked.map((r, slot) => ({
        id: `a${r.k}`, index: slot, name: r.c.name, tier: tiers[slot], x: r.c.x, y: r.c.y, duPerAcre: 0, duPerAcreBefore: 0,
      })),
      dist,
      siting: new Float32Array(n),
    };
  }

  const siting = sitingScore(d, p, mode);
  const excludedCells = new Set([...excluded].filter((id) => id.startsWith('c')).map((id) => Number(id.slice(1))));
  const sites = pickSites(d, siting, tiers, excludedCells);
  const dist = new Uint16Array(sites.length * n);
  const scratch = new Float32Array(d.walk!.offsets.length - 1);
  const chosen: ChosenCenter[] = [];
  for (const s of sites) {
    const slot = chosen.length;
    cellDistancesFrom(d.walk!, s.cell, d.fields.snap, REACH_LIMIT, dist.subarray(slot * n, (slot + 1) * n), scratch);
    const sid = d.fields.street ? d.fields.street[s.cell] : -1;
    const street = streetNames && sid >= 0 ? streetNames[sid] : null;
    chosen.push({
      id: `c${s.cell}`, index: slot, tier: s.tier,
      name: street ? `${street} site` : `Site ${slot + 1}`,
      x: ((s.cell % nx) + 0.5) * cellSize, y: (Math.floor(s.cell / nx) + 0.5) * cellSize,
      duPerAcre: 0, duPerAcreBefore: 0,
    });
  }
  return { centers: chosen, dist, siting };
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
  if (p.plan === 'clean') return runCleanSlate(d, p);
  const t0 = performance.now();
  const f = d.fields;
  const n = d.n;
  const cellArea = d.manifest.cellSize ** 2;

  const domain = classifyDomains(d, p);
  const penalty = new Float32Array(n);
  const viewStories = new Float32Array(n);
  penalties(d, p, penalty, viewStories);

  const plan = chooseCenters(d, p, penalty);
  const centers = plan.centers;
  // From here on, center rows index the per-run distance table.
  d = { ...d, centerDist: plan.dist };
  const zone = new Uint8Array(n);
  const access = new Float32Array(n);
  assignZones(d, p, domain, penalty, centers, zone, access);

  // Public view parks (Step 2, "public access to views"): best vantage points on prominences.
  const flags = new Uint8Array(n);
  for (let i = 0; i < n; i++) if (domain[i] !== Domain.Outside && isNaturalByDefault(f, i, p)) flags[i] |= FLAG_NATURAL;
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

  // Step 6: transfer of development rights out of the floodway.
  let retreated = 0;
  const retreatPop = new Float32Array(n);
  if (p.floodRetreat > 0) {
    for (let i = 0; i < n; i++) {
      if (domain[i] === Domain.Outside) continue;
      const exposure = f.flood_fw[i] + 0.5 * f.flood_100[i];
      if (f.flood_fw[i] < 0.15 || f.pop0[i] <= 0) continue;
      const r = p.floodRetreat * clamp01(exposure) * f.pop0[i];
      retreatPop[i] = r;
      retreated += r;
      flags[i] |= FLAG_RETREAT;
    }
  }

  // Step 5b: capacity and suitability.
  const capacity = new Float32Array(n);
  const suitability = new Float32Array(n);
  const stories = new Uint8Array(n);
  const greenShare = 0.06 * p.profile.green;
  for (let i = 0; i < n; i++) {
    const z = zone[i];
    const existing = f.floor_res[i] + f.floor_nonres[i];
    stories[i] = Math.max(1, Math.round(f.bldg_h[i] / FLOOR_H));
    if (z < Zone.T3 || flags[i] & (FLAG_VIEW_PARK | FLAG_RETREAT)) continue;
    const std = ZONE_STANDARDS[z];
    let st = Math.min(std.stories, p.maxStories);
    if (viewStories[i] < st) {
      st = viewStories[i];
      flags[i] |= FLAG_VIEW_CAPPED;
      if (st === 0) continue;
    }
    const usable = f.city[i] * clamp01(1 - f.open[i] - f.water[i]) * (1 - penalty[i]);
    const netLand = clamp01(1 - f.road[i] - greenShare);
    const far = Math.min(std.far * p.profile.intensity, st * std.coverage * netLand);
    capacity[i] = Math.max(0, far * usable * cellArea - existing);
    const connectivity = clamp01(f.int_density[i] / 100);
    const transit = clamp01(1 - f.d_bus[i] / 800) * p.profile.transit;
    const newStreets = (p.profile.streetConversion - 1) * (1 - connectivity);
    const potential = (REPAIR_POTENTIAL[domain[i]] ?? 0.3) + 0.5 * f.parking[i] + 0.3 * newStreets;
    suitability[i] = 0.42 * access[i] + 0.2 * transit + 0.28 * potential + 0.1 * connectivity - 0.5 * penalty[i];
  }

  // Step 5c: target-driven allocation, best sites first.
  const order: number[] = [];
  for (let i = 0; i < n; i++) if (capacity[i] > 50 && suitability[i] > 0.05) order.push(i);
  order.sort((a, b) => suitability[b] - suitability[a]);
  const target = p.targetResidents + retreated;
  const perResident = HOUSING.unitSize / HOUSING.householdSize;
  const newFloor = new Float32Array(n);
  let placed = 0;
  for (const i of order) {
    if (placed >= target) break;
    const resShare = ZONE_STANDARDS[zone[i]].resShare;
    const capResidents = (capacity[i] * resShare) / perResident;
    const take = Math.min(capResidents, target - placed);
    newFloor[i] = (take * perResident) / resShare;
    placed += take;
  }

  // Heights for rendering.
  const totalFloor = new Float32Array(n);
  const height = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const existing = f.floor_res[i] + f.floor_nonres[i];
    const removed = retreatPop[i] > 0 ? (retreatPop[i] / Math.max(f.pop0[i], 1e-6)) * f.floor_res[i] : 0;
    totalFloor[i] = existing - removed + newFloor[i];
    if (newFloor[i] > 0) {
      const std = ZONE_STANDARDS[zone[i]];
      const footprint = Math.max(f.bldg_cov[i] * cellArea, std.coverage * cellArea * f.city[i] * (1 - f.road[i]) * 0.8);
      const s = Math.min(Math.max(stories[i], Math.ceil(totalFloor[i] / Math.max(footprint, 1))), Math.min(std.stories, p.maxStories, viewStories[i]));
      stories[i] = Math.max(1, s);
    }
    height[i] = totalFloor[i] > 30 ? stories[i] * FLOOR_H : 0;
  }

  const sector = sectors(domain, zone, newFloor, penalty, flags, centers, d);
  const baseline = metrics(d, p, centers, domain, null);
  const prop = { newFloor, zone, flags, retreatPop, height, viewStories };
  const proposed = metrics(d, p, centers, domain, prop);
  const residents = new Float32Array(n);
  for (let i = 0; i < n; i++) if (domain[i] !== Domain.Outside) residents[i] = residentsAt(d, i, prop);
  for (const c of centers) {
    c.duPerAcreBefore = shedDensity(d, c, null);
    c.duPerAcre = shedDensity(d, c, prop);
  }
  proposed.transitSupportiveCenters = centers.filter((c) => c.duPerAcre >= 15).length;
  baseline.transitSupportiveCenters = centers.filter((c) => c.duPerAcreBefore >= 15).length;

  return {
    plan: 'repair', streets: new Uint8Array(0), corridors: [], stops: [],
    zone, sector, domain, penalty, suitability, newFloor, totalFloor, height, stories, residents, flags, centers,
    centerDist: plan.dist, siting: plan.siting,
    baseline, proposed, placedResidents: placed - retreated, shortfall: Math.max(0, target - placed),
    retreatedResidents: retreated, ms: performance.now() - t0,
  };
}

// --------------------------------------------------------------------------- step 7
function sectors(
  domain: Uint8Array, zone: Uint8Array, newFloor: Float32Array, penalty: Float32Array, flags: Uint8Array,
  centers: ChosenCenter[], d: CellData,
): Uint8Array {
  const out = new Uint8Array(domain.length);
  const n = d.n;
  for (let i = 0; i < domain.length; i++) {
    if (domain[i] === Domain.Outside) continue;
    if (domain[i] === Domain.Preserve || zone[i] === Zone.T1 || flags[i] & FLAG_VIEW_PARK) out[i] = Sector.O1;
    else if (flags[i] & FLAG_RETREAT) out[i] = Sector.O2;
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
  height?: Float32Array;
  viewStories?: Float32Array;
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
    if (d.fields.city[i] < 0.5) continue;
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
  let greenM2 = 0, pop = 0, homes = 0, jobs = 0, inShed = 0, nearTransit = 0, flood = 0, hilltop = 0;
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
      if (prop.flags[i] & FLAG_RETREAT) {
        const share = prop.retreatPop[i] / Math.max(f.pop0[i], 1e-6);
        g += share * f.flood_fw[i] * a;
        imp -= share * f.bldg_cov[i] * f.flood_fw[i] * a;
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
    flood += r * clamp01(f.flood_fw[i] + f.flood_100[i]);
    if (f.tpi[i] > p.penalties.hilltop.buffer) hilltop += r / HOUSING.householdSize;
    impervious += Math.min(Math.max(imp, 0), a);
    land += a;
    if (domain[i] !== Domain.Preserve) devLand += a * (1 - f.open[i] - f.water[i]);
    if (isDeveloped(f, i) || newF > 0) developed += a;
  }
  // Residents within a 400 m (5-minute) reach of green space.
  const gd = greenDistance(d, green);
  let nearGreen = 0;
  for (let i = 0; i < n; i++) if (domain[i] !== Domain.Outside && gd[i] <= 400) nearGreen += residentsAt(d, i, prop);
  return {
    population: pop,
    homes,
    jobs,
    greenHa: greenM2 / 10_000,
    greenPerResident: pop > 0 ? greenM2 / pop : 0,
    nearGreenShare: pop > 0 ? nearGreen / pop : 0,
    walkShedShare: pop > 0 ? inShed / pop : 0,
    transitShare: pop > 0 ? nearTransit / pop : 0,
    floodResidents: flood,
    bufferFloorArea: bufferFloor,
    viewConflicts,
    hilltopHomes: hilltop,
    imperviousShare: land > 0 ? impervious / land : 0,
    developedHa: developed / 10_000,
    jobsPerHome: homes > 0 ? jobs / homes : 0,
    densityDuAc: devLand > 0 ? homes / (devLand / ACRE) : 0,
    transitSupportiveCenters: 0,
  };
}
