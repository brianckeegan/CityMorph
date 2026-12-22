/**
 * Clean slate: lay out a new city on the same land, ignoring every built feature
 * (buildings, streets, land use, parks, shops, bus stops). Only the landform and its
 * hazards are kept, under the Step 2 settings. The plan follows the traditional
 * urbanism the Sprawl Repair Manual repairs toward:
 *
 *  - Preserve water, floodplains, creek and lake setbacks, steep slopes, prominences,
 *    and land above the Blue Line (natural sector O-1).
 *  - Keep homes off exposed land wherever Step 6 retreat is on (retreat share above 0):
 *    flood and wildfire land stays unbuilt (greenway, fuel break), nuisance buffers take
 *    jobs only. Airports and seaports are kept by default: unbuilt footprints, no homes
 *    inside their buffers.
 *  - Found a civic core on the best central ground and lay neighborhoods on a half-mile
 *    lattice around it, so quarter-mile (5-minute) pedestrian sheds just touch. Every
 *    third lattice point in each direction becomes a town center.
 *  - Give every neighborhood a civic green at its center.
 *  - Link the core and town centers with transit corridors, with stops every ~600 m.
 *  - Step intensity down the transect from each center (T6 at the core to T3 at edges).
 *  - Grow compactly outward from the core, best land first, until today's population
 *    plus the growth target is housed; unbuilt land stays greenbelt (O-2).
 *  - Lay a connected street grid: 100 m blocks in T4-T6, 200 x 100 m blocks in T3.
 */

import {
  type CellData, type CenterTier, type ChosenCenter, type Metrics, type Params, type SimResult, type StreetNetwork, type StreetPattern, type StreetStats,
  Domain, FLAG_NATURAL, FLAG_NO_HOMES, FLAG_VIEW_CAPPED, FLAG_VIEW_PARK, Sector, Zone,
} from '../types';
import {
  ACRE, FLOOR_H, HOUSING, RINGS, UNREACHABLE, ZONE_STANDARDS, chooseCenters, classifyDomains, greenDistance,
  metrics, penalties,
} from './model';
import { mitigationMetrics, withoutMitigation } from './mitigate';
import { cleanExclusions, civicMetrics, counted, exposureMaps, reservedShare } from './hazards';
import { Heap } from './network';
import { terrainScore } from './siting';
import { buildNetwork, patternProfile, prevailingBearing, squareStats, terrainField, type TerrainField } from './streets';
import { isCityCell, sumTodayJobs, sumTodayPop } from './today';
import { type CivicKept, civicKept, isCivic } from './civic';
import { FREQUENT_REACH } from './frequent';
import { clusterOn, clusterStats, reshapePlanned } from './overlays/cluster';
import { plannedSource, transitAnchor } from './transitAnchor';
import { MIN_HOMES, ratio } from './ratio';

/** Lattice spacing (m): a half mile, so quarter-mile sheds touch. */
export const LATTICE = 800;
/** Walking detour over straight-line distance on a connected grid. */
export const DETOUR = 1.15;
const REACH = 2400;
export const STOP_SPACING = 600;
/** Street right-of-way as a share of each hectare, by zone (grid of 100 m or 200 m blocks). */
export const STREET_SHARE: Record<number, number> = { [Zone.T3]: 0.17, [Zone.T4]: 0.24, [Zone.T5]: 0.25, [Zone.T6]: 0.26 };

/** A street pattern resolved for one run: its street shares by zone and walking detour. */
export interface StreetLayout {
  pattern: StreetPattern;
  /** Rotation in radians. */
  bearing: number;
  irregularity: number;
  /** Block size in hectares, and the superblock arterial spacing in meters. */
  blockHa: number;
  arterial: number;
  /** Smoothed ground for the terrain-following pattern. */
  terrain?: TerrainField;
  /** Street right-of-way share of each hectare, by zone. */
  shares: Record<number, number>;
  /** Walking detour factor for the cell grid (1.15 for the square pattern). */
  detour: number;
}

const bearingCache = new WeakMap<object, number>();

/** The city's prevailing street bearing (radians), from its walking network; 0 when it has none. */
export function cityBearing(d: CellData): number {
  if (!d.walk) return 0;
  let b = bearingCache.get(d.walk);
  if (b === undefined) {
    b = prevailingBearing(d.walk.xy, d.walk.offsets, d.walk.targets);
    bearingCache.set(d.walk, b);
  }
  return b;
}

/**
 * Resolve the street pattern: street shares scale with the pattern's measured street length
 * per hectare (the square grid's own tables are used as they are), and walking detour with its
 * measured directness relative to the square grid's.
 */
export function streetLayout(d: CellData, p: Params): StreetLayout {
  const { pattern, bearing, irregularity } = p.clean;
  const blockHa = Math.max(0.5, Math.min(2, p.clean.blockHa ?? 1)), arterial = Math.max(400, Math.min(800, p.clean.arterial ?? 600));
  if (pattern === 'square') return { pattern, bearing: 0, irregularity, blockHa: 1, arterial, shares: STREET_SHARE, detour: DETOUR };
  const rad = bearing == null ? cityBearing(d) : (bearing * Math.PI) / 180;
  const prof = patternProfile(pattern, irregularity, blockHa);
  const square = patternProfile('square');
  const shares: Record<number, number> = {};
  for (const z of [Zone.T3, Zone.T4, Zone.T5, Zone.T6])
    shares[z] = Math.min(0.45, STREET_SHARE[z] * (prof.density / (z === Zone.T3 ? 0.015 : 0.02)));
  const terrain = pattern === 'terrain' ? cachedTerrain(d) : undefined;
  return { pattern, bearing: rad, irregularity, blockHa, arterial, terrain, shares, detour: (DETOUR * prof.detour) / square.detour };
}

const terrainCache = new WeakMap<object, TerrainField>();

/** The city's smoothed ground (cached per dataset), for terrain-following streets. */
function cachedTerrain(d: CellData): TerrainField {
  let t = terrainCache.get(d.fields.elev);
  if (!t) {
    t = terrainField(d.fields.elev, d.manifest.nx, d.manifest.ny, d.manifest.cellSize);
    terrainCache.set(d.fields.elev, t);
  }
  return t;
}

/**
 * Planned gross FAR per transect zone for new neighborhoods: typical, not maximum,
 * intensity. About 6, 18, 40 and 70 homes per gross acre in T3-T6, so a complete
 * neighborhood averages roughly 10-15 homes per acre.
 */
export const PLANNED_FAR: Record<number, number> = { [Zone.T3]: 0.15, [Zone.T4]: 0.5, [Zone.T5]: 1.1, [Zone.T6]: 2.2 };
/** Residential share of floor area by zone: complete, mixed-use centers (jobs near homes). */
export const RES_SHARE: Record<number, number> = { [Zone.T3]: 0.95, [Zone.T4]: 0.8, [Zone.T5]: 0.55, [Zone.T6]: 0.4 };
/** Civic green at each neighborhood center (m2). */
export const CIVIC_GREEN = 3000;

export const RESERVE_PENALTY = 0.6;

/**
 * When the planned city cannot house everyone, intensity is raised in steps: first at
 * centers and along transit (T4-T6), then at the suburban edge (T3). Every step stays
 * within each zone's built form (stories x coverage) and the height limit.
 */
export const BOOSTS: { hi: number; lo: number }[] = [
  { hi: 1, lo: 1 }, { hi: 1.25, lo: 1 }, { hi: 1.5, lo: 1 }, { hi: 2, lo: 1 }, { hi: 2.5, lo: 1 },
  { hi: 3, lo: 1 }, { hi: 3, lo: 1.5 }, { hi: 3, lo: 2 },
];
/** Most infill neighborhoods added on land the lattice left unclaimed. */
const MAX_INFILL = 60;
/** Least unclaimed buildable land (ha) within 400 m that justifies an infill neighborhood. */
const MIN_INFILL_LAND = 6;

const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v);

export function runCleanSlate(d: CellData, p: Params): SimResult {
  const t0 = performance.now();
  const f = d.fields;
  const n = d.n;
  const { nx, ny, cellSize } = d.manifest;
  const cellArea = cellSize * cellSize;
  const sl = streetLayout(d, p);

  // ---- 1-2. Land: what nature reserves, what can be built --------------------------
  // Without kept infrastructure, airports, seaports and aviation noise are ordinary land: they carry no Step 2 penalty.
  const cleared = p.clean.keepInfrastructure ? p
    : { ...p, exposure: { ...p.exposure, noise: 0, nuisance: { ...p.exposure.nuisance, airport: 0, port: 0 } } };
  const { penalty, viewStories, domain, land, passable, naturalLand } = landform(d, cleared);
  // Exposed land (same extents as Step 6 retreat) and kept infrastructure.
  const excl = cleanExclusions(d, p, p.clean.keepInfrastructure);
  let withheldHa = 0, bufferHa = 0;
  for (let i = 0; i < n; i++) {
    if (f.city[i] < 0.5) continue;
    if (excl.noBuild[i]) {
      if (domain[i] !== Domain.Preserve) withheldHa += (cellArea * f.city[i]) / 10_000;
      domain[i] = Domain.Preserve;
      land[i] = 0;
    } else if (excl.noHomes[i]) bufferHa += (cellArea * land[i]) / 10_000;
  }
  const noHomes = excl.noHomes;

  // ---- 3. Civic core and the neighborhood lattice -----------------------------------
  const terrain = terrainScore(d, p, true);
  for (let i = 0; i < n; i++) if (noHomes[i]) terrain[i] = 0; // centers, and so homes, stay out of nuisance buffers
  let sx = 0, sy = 0, sw = 0;
  for (let i = 0; i < n; i++)
    if (land[i] > 0) {
      sx += ((i % nx) + 0.5) * land[i];
      sy += (Math.floor(i / nx) + 0.5) * land[i];
      sw += land[i];
    }
  const gx = sw ? sx / sw : nx / 2, gy = sw ? sy / sw : ny / 2; // center of buildable land (cells)
  let core = -1, best = -1;
  for (let i = 0; i < n; i++) {
    if (terrain[i] <= 0.05) continue;
    const dist = Math.hypot((i % nx) + 0.5 - gx, Math.floor(i / nx) + 0.5 - gy) * cellSize;
    const s = terrain[i] * (1 - clamp01(dist / 6000)) ** 2;
    if (s > best) { best = s; core = i; }
  }
  const sites: { cell: number; tier: CenterTier; added?: number }[] = [];
  if (core >= 0) {
    const cx = ((core % nx) + 0.5) * cellSize, cy = (Math.floor(core / nx) + 0.5) * cellSize;
    const span = Math.max(nx, ny) * cellSize;
    const jMax = Math.ceil(span / (LATTICE * 0.866)) + 1;
    const iMax = Math.ceil(span / LATTICE) + jMax;
    const taken = new Set<number>();
    for (let j = -jMax; j <= jMax; j++)
      for (let k = -iMax; k <= iMax; k++) {
        const x = cx + k * LATTICE + j * LATTICE * 0.5;
        const y = cy + j * LATTICE * 0.866;
        const col = Math.floor(x / cellSize), row = Math.floor(y / cellSize);
        if (col < 0 || row < 0 || col >= nx || row >= ny) continue;
        const isCore = j === 0 && k === 0;
        const cell = isCore ? core : snapToBest(terrain, nx, ny, col, row, 2);
        if (cell < 0 || taken.has(cell)) continue;
        if (!isCore && shedLand(land, nx, ny, cell, 4) < 0.35) continue;
        taken.add(cell);
        const mod3 = (v: number) => ((v % 3) + 3) % 3;
        const tier: CenterTier = isCore ? 'core' : mod3(k) === 0 && mod3(j) === 0 ? 'town' : 'neighborhood';
        sites.push({ cell, tier });
      }
    // Issue #162: the user's edits. A dropped lattice site is skipped and a chosen tier replaces the lattice's (the core stays),
    // and each hand-placed center joins, replacing any lattice site within half a lattice step of it.
    const gone = new Set(p.excludedCenters), over = p.centerTiers ?? {};
    for (let k = sites.length - 1; k >= 0; k--) {
      const s = sites[k];
      if (s.cell === core) continue;
      if (gone.has(`n${s.cell}`)) sites.splice(k, 1);
      else s.tier = over[`n${s.cell}`] ?? s.tier;
    }
    (p.addedCenters ?? []).forEach((a, k) => {
      const col = Math.min(nx - 1, Math.max(0, Math.floor(a.x / cellSize))), row = Math.min(ny - 1, Math.max(0, Math.floor(a.y / cellSize)));
      const cell = terrain[row * nx + col] > 0.05 ? row * nx + col : snapToBest(terrain, nx, ny, col, row, 2);
      if (cell < 0 || sites.some((s) => s.added !== undefined && s.cell === cell)) return;
      for (let j = sites.length - 1; j >= 0; j--) {
        const s = sites[j];
        if (s.cell !== core && s.added === undefined && Math.hypot(((s.cell % nx) - (cell % nx)) * cellSize, (Math.floor(s.cell / nx) - Math.floor(cell / nx)) * cellSize) < LATTICE / 2) sites.splice(j, 1);
      }
      if (cell !== core) sites.push({ cell, tier: a.tier, added: k });
    });
    // Core first (the compactness term routes from row 0), then towns, then neighborhoods,
    // each nearest-first.
    const rank = { core: 0, town: 1, neighborhood: 2 };
    const far = (c: number) => Math.hypot(((c % nx) + 0.5) * cellSize - cx, (Math.floor(c / nx) + 0.5) * cellSize - cy);
    sites.sort((a, b) => rank[a.tier] - rank[b.tier] || far(a.cell) - far(b.cell));
  }

  // ---- walking distances on the future street grid -----------------------------------
  const scratch = new Float32Array(n);
  const routeFrom = (cell: number) => {
    const row = new Uint16Array(n);
    gridDistances(passable, nx, ny, cellSize, cell, row, scratch, sl.detour);
    return row;
  };
  const siteDist = sites.map((s) => routeFrom(s.cell));
  const pack = () => {
    const out = new Uint16Array(sites.length * n);
    siteDist.forEach((row, slot) => out.set(row, slot * n));
    return out;
  };
  let dist = pack();
  const coreRow = sites.length ? siteDist[0] : new Uint16Array(n).fill(UNREACHABLE);

  // ---- 4. Transit: corridors linking core and town centers ---------------------------
  const hubs = sites.map((s, k) => ({ ...s, k })).filter((s) => s.tier !== 'neighborhood');
  const corridors = transitNetwork(hubs.map((h) => xyOf(h.cell, nx, cellSize)));
  const { stops, dStop } = corridorStops(d, corridors, sl.detour);
  // Overlay (#163): the transit anchor of the planned corridors and stops tilts the density of each block.
  const clAnchor = clusterOn(p) ? transitAnchor(d, p.cluster, plannedSource(corridors, stops, dStop)) : null;

  const greenShare = 0.06 * p.profile.green;
  // Civic and institutional land (#135) keeps its buildings, residents and jobs: the new city houses the rest.
  const kept = civicKept(d);
  const keptPop = kept?.totalPop ?? 0, keptJobs = kept?.totalJobs ?? 0;
  const baselinePop = sumPop(d) - keptPop;
  const buildout = p.growthMode === 'buildout';
  const target = buildout ? Infinity : baselinePop + p.targetResidents;
  const perResident = HOUSING.unitSize / HOUSING.householdSize;
  const transitReach = 220 * p.profile.transit;
  // Today's jobs, or the target jobs per home on the planned homes (the homes each fit residents).
  // Build-out has no home target yet: it asks for today's jobs, then the ratio is applied to the homes built.
  const jobsFor = (homesPop: number) => Math.max(0, (p.clean.jobsPerHome! * (homesPop + keptPop)) / HOUSING.householdSize - keptJobs);
  let jobsTarget = p.clean.jobsPerHome == null || buildout ? sumJobs(d) - keptJobs : jobsFor(target);

  /** Steps 5-6 for the current sites at one intensity: zones, parks, capacity, homes. */
  const layout = (boost: { hi: number; lo: number }) => {
    // ---- 5. Transect zones by walking distance -----------------------------------------
    const zone = new Uint8Array(n);
    const access = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      if (domain[i] === Domain.Outside) continue;
      if (domain[i] === Domain.Preserve) { zone[i] = Zone.T1; continue; }
      let z: number = Zone.T3, a = 0;
      sites.forEach((s, slot) => {
        const dd = dist[slot * n + i];
        if (dd === UNREACHABLE) return;
        const r = RINGS[s.tier];
        if (dd <= r.t6) z = Math.max(z, Zone.T6);
        else if (dd <= r.t5) z = Math.max(z, Zone.T5);
        else if (dd <= r.t4) z = Math.max(z, Zone.T4);
        a = Math.max(a, r.weight * clamp01(1 - dd / r.reach));
      });
      if (dStop[i] <= transitReach) z = Math.max(z, Zone.T4);
      if (penalty[i] > 0.6) z = Math.min(z, Zone.T3);
      else if (penalty[i] > 0.35) z = Math.min(z, Zone.T4);
      zone[i] = z;
      access[i] = a;
    }

    // Public view parks and the civic green at every center.
    const flags = new Uint8Array(n);
    for (let i = 0; i < n; i++) if (f.city[i] >= 0.5 && naturalLand(i)) flags[i] |= FLAG_NATURAL;
    const civic = new Set(sites.map((s) => s.cell));
    if (p.viewParks > 0) {
      const cand: number[] = [];
      for (let i = 0; i < n; i++) if ((zone[i] >= Zone.T3 || flags[i] & FLAG_NATURAL) && f.view_score[i] >= 0.5 && !civic.has(i)) cand.push(i);
      cand.sort((a, b) => f.view_score[b] * (5 + f.tpi[b]) - f.view_score[a] * (5 + f.tpi[a]));
      const parks: number[] = [];
      for (const i of cand) {
        if (parks.length >= p.viewParks) break;
        const x = i % nx, y = (i / nx) | 0;
        if (parks.some((j) => Math.abs((j % nx) - x) + Math.abs(((j / nx) | 0) - y) < 4)) continue;
        parks.push(i);
        flags[i] |= FLAG_VIEW_PARK;
        zone[i] = Zone.T1;
      }
    }

    // ---- complete neighborhoods, built outward from the core ------------------------------
    // Each cell belongs to its nearest center (within a 10-minute walk). Neighborhoods are
    // built whole, at the planned intensity of each transect zone, in walking order from
    // the civic core, until everyone is housed; only the last one is partly built.
    const planned = new Float32Array(n);
    const suitability = new Float32Array(n);
    const stories = new Uint8Array(n);
    const owner = new Int32Array(n).fill(-1);
    const clCap = clAnchor ? new Float32Array(n) : null;
    for (let i = 0; i < n; i++) {
      const z = zone[i];
      if (z < Zone.T3 || land[i] <= 0.02) continue;
      let bestD = 800;
      for (let slot = 0; slot < sites.length; slot++) {
        const dd = dist[slot * n + i];
        if (dd < bestD) { bestD = dd; owner[i] = slot; }
      }
      if (owner[i] < 0) continue;
      const std = ZONE_STANDARDS[z];
      let st = Math.min(std.stories, p.maxStories);
      if (viewStories[i] < st) {
        st = viewStories[i];
        flags[i] |= FLAG_VIEW_CAPPED;
        if (st === 0) continue;
      }
      stories[i] = st;
      const civicLand = civic.has(i) ? CIVIC_GREEN / cellArea : 0;
      const net = clamp01(1 - sl.shares[z] - greenShare - civicLand);
      const far = Math.min(PLANNED_FAR[z] * p.profile.intensity * (z >= Zone.T4 ? boost.hi : boost.lo), st * std.coverage * net);
      planned[i] = far * land[i] * cellArea;
      if (clCap) clCap[i] = st * std.coverage * net * land[i] * cellArea;
      suitability[i] = 0.5 * access[i] + 0.2 * terrain[i] + 0.15 * clamp01(1 - dStop[i] / 800) - 0.5 * penalty[i];
    }
    if (clAnchor && clCap) {
      const cells: number[] = [];
      for (let i = 0; i < n; i++) if (owner[i] >= 0) cells.push(i);
      reshapePlanned(p.cluster, planned, clCap, cells, clAnchor, access);
    }
    const members: number[][] = sites.map(() => []);
    for (let i = 0; i < n; i++) if (owner[i] >= 0 && planned[i] > 50) members[owner[i]].push(i);
    const sequence = sites.map((_, slot) => slot)
      .filter((slot) => members[slot].length)
      .sort((a, b) => coreRow[sites[a].cell] - coreRow[sites[b].cell]);
    const newFloor = new Float32Array(n);
    const residents = new Float32Array(n);
    let placed = 0;
    let jobs = 0;
    /** Homes in whole neighborhoods, nearest the core first. `mix` (0-1) scales the non-residential
     *  share of mixed-use floor area: 1 is the planned mix, less builds fewer jobs into homes' blocks. */
    const placeHomes = (mix: number) => {
      newFloor.fill(0);
      residents.fill(0);
      placed = 0;
      jobs = 0;
      for (const slot of sequence) {
        if (placed >= target) break;
        const cells = members[slot].filter((i) => !noHomes[i]).sort((a, b) => suitability[b] - suitability[a]);
        for (const i of cells) {
          if (placed >= target) break;
          const resShare = Math.max(0.2, 1 - (1 - RES_SHARE[zone[i]]) * mix);
          const take = Math.min((planned[i] * resShare) / perResident, target - placed);
          newFloor[i] = (take * perResident) / resShare;
          residents[i] = take;
          placed += take;
        }
      }
      for (let i = 0; i < n; i++) if (newFloor[i] > 0) jobs += (newFloor[i] - residents[i] * perResident) / HOUSING.m2PerJob;
    };
    placeHomes(1);
    if (buildout && p.clean.jobsPerHome != null) jobsTarget = jobsFor(placed);
    // A jobs-per-home target below what the mixed-use blocks hold anyway: thin out their workplaces.
    if (p.clean.jobsPerHome != null && jobs > jobsTarget) {
      let lo = 0, hi = 1;
      for (let it = 0; it < 14; it++) {
        const mid = (lo + hi) / 2;
        placeHomes(mid);
        if (jobs > jobsTarget) hi = mid; else lo = mid;
      }
      placeHomes(lo);
    }
    // Build-out fills every planned block, leaving no spare floor area for workplaces: make room for
    // the jobs goal by giving more of each mixed-use block to jobs (at least a fifth stays homes).
    if (buildout && jobs < jobsTarget - 0.5) {
      const goal = () => (p.clean.jobsPerHome != null ? jobsFor(placed) : jobsTarget);
      let lo = 1, hi = 16;
      for (let it = 0; it < 16; it++) {
        const mid = (lo + hi) / 2;
        placeHomes(mid);
        if (jobs < goal()) lo = mid; else hi = mid;
      }
      placeHomes(hi);
      jobsTarget = goal();
    }
    // Workplaces for today's jobs. Mixed-use buildings already hold some; the rest go into
    // the spare floor area of the busiest zones first (downtown offices over shops), and
    // only then into whole new neighborhoods further out, as employment districts.
    const addJobs = (i: number) => {
      const add = Math.min(planned[i] - newFloor[i], (jobsTarget - jobs) * HOUSING.m2PerJob);
      if (add <= 0) return;
      newFloor[i] += add;
      jobs += add / HOUSING.m2PerJob;
    };
    const builtNow: number[] = [];
    for (let i = 0; i < n; i++) if (newFloor[i] > 0) builtNow.push(i);
    builtNow.sort((a, b) => zone[b] - zone[a] || suitability[b] - suitability[a]);
    // Nuisance buffers beside built neighborhoods take employment first: jobs, never homes.
    const builtSlots = new Set(builtNow.map((i) => owner[i]));
    for (const slot of sequence)
      if (builtSlots.has(slot))
        for (const i of members[slot]) {
          if (jobs >= jobsTarget) break;
          if (noHomes[i]) addJobs(i);
        }
    for (const i of builtNow) {
      if (jobs >= jobsTarget) break;
      addJobs(i);
    }
    for (const slot of sequence) {
      if (jobs >= jobsTarget) break;
      for (const i of members[slot]) {
        if (jobs >= jobsTarget) break;
        if (newFloor[i] <= 0) addJobs(i);
      }
    }
    return { zone, access, flags, civic, planned, suitability, stories, members, sequence, newFloor, residents, placed, jobs };
  };

  // Plan, and if today's residents, the growth and today's jobs do not all fit: claim
  // leftover land, then intensify.
  const short = (x: { placed: number; jobs: number }) => !buildout && (x.placed < target - 0.5 || x.jobs < jobsTarget - 0.5);
  let boost = BOOSTS[0];
  let L = layout(boost);
  let infillCenters = 0;
  if (short(L)) {
    infillCenters = addInfill();
    if (infillCenters) {
      dist = pack();
      L = layout(boost);
    }
  }
  for (let k = 1; short(L) && k < BOOSTS.length; k++) {
    boost = BOOSTS[k];
    L = layout(boost);
  }
  const { zone, flags, civic, suitability, stories, newFloor, residents, placed, jobs } = L;

  /**
   * Infill neighborhoods: where the lattice skipped points (shores, hillsides, narrow
   * land), put a neighborhood center at the heart of each pocket of unclaimed buildable
   * land, largest pocket first. Returns how many were added.
   */
  function addInfill(): number {
    // Unclaimed: buildable, walkable land beyond a 10-minute walk of every center. An
    // infill center sits on such land, so it is never closer than that to another center.
    const free = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      if (land[i] <= 0.02 || !passable[i] || noHomes[i]) continue;
      let near = UNREACHABLE;
      for (const row of siteDist) near = Math.min(near, row[i]);
      if (near > LATTICE) free[i] = land[i];
    }
    const R = 4; // cells: a 400 m square around the candidate
    const sat = new Float64Array((nx + 1) * (ny + 1));
    let added = 0;
    while (added < MAX_INFILL) {
      for (let y = 0; y < ny; y++)
        for (let x = 0; x < nx; x++)
          sat[(y + 1) * (nx + 1) + x + 1] = free[y * nx + x] + sat[y * (nx + 1) + x + 1] +
            sat[(y + 1) * (nx + 1) + x] - sat[y * (nx + 1) + x];
      const box = (x: number, y: number) => {
        const x0 = Math.max(0, x - R), y0 = Math.max(0, y - R), x1 = Math.min(nx, x + R + 1), y1 = Math.min(ny, y + R + 1);
        return sat[y1 * (nx + 1) + x1] - sat[y0 * (nx + 1) + x1] - sat[y1 * (nx + 1) + x0] + sat[y0 * (nx + 1) + x0];
      };
      let bestCell = -1, bestScore = 0, bestLand = 0;
      for (let i = 0; i < n; i++) {
        if (free[i] <= 0) continue;
        const ha = box(i % nx, (i / nx) | 0) * cellArea / 10_000;
        const score = ha * (0.5 + 0.5 * terrain[i]);
        if (score > bestScore) { bestScore = score; bestCell = i; bestLand = ha; }
      }
      if (bestCell < 0 || bestLand < MIN_INFILL_LAND) break;
      const row = routeFrom(bestCell);
      sites.push({ cell: bestCell, tier: 'neighborhood' });
      siteDist.push(row);
      added++;
      let claimed = 0;
      for (let i = 0; i < n; i++) if (free[i] > 0 && row[i] <= LATTICE) { free[i] = 0; claimed++; }
      if (!claimed) free[bestCell] = 0;
    }
    return added;
  }

  // Unbuilt land becomes greenbelt; zone it T2 (rural reserve).
  const built = (i: number) => newFloor[i] > 0;
  for (let i = 0; i < n; i++) if (zone[i] >= Zone.T3 && !built(i)) zone[i] = Zone.T2;
  // Mark the hazard land that stays unbuilt (greenway, fuel break) and the buffers that take no homes.
  for (let i = 0; i < n; i++) if (excl.why[i]) flags[i] |= excl.why[i] | FLAG_NO_HOMES;

  const { height, streets, network, streetStats } = massing(d, zone, land, newFloor, stories, sl);

  // Keep only centers whose shed actually got built.
  const centers: ChosenCenter[] = [];
  let townNo = 0, nbhdNo = 0;
  sites.forEach((s, slot) => {
    let homes = 0, area = 0;
    for (let i = 0; i < n; i++) {
      if (dist[slot * n + i] > 400 || f.city[i] < 0.5) continue;
      homes += residents[i] / HOUSING.householdSize;
      area += cellArea * land[i];
    }
    if (homes <= 0 && s.tier !== 'core' && s.added === undefined) return;
    const [x, y] = xyOf(s.cell, nx, cellSize);
    const name = s.added !== undefined ? `Added center ${s.added + 1}`
      : s.tier === 'core' ? (slot === 0 ? 'Civic core' : 'Civic core 2') : s.tier === 'town' ? `Town center ${++townNo}` : `Neighborhood ${++nbhdNo}`;
    centers.push({
      id: s.added !== undefined ? `m${s.added}` : `n${s.cell}`, ...(s.added !== undefined ? { added: true } : {}), index: slot, name, tier: s.tier, x, y,
      duPerAcre: area > 0 ? homes / (area / ACRE) : 0, duPerAcreBefore: 0,
    });
  });

  // ---- 7. Sector map --------------------------------------------------------------------
  const sector = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    if (domain[i] === Domain.Outside) continue;
    if (isCivic(f, i)) sector[i] = Sector.CI; // kept as it is
    else if (d.mitigation && d.mitigation.basin[i] > 0) sector[i] = Sector.O2; // detention basin
    else if (zone[i] === Zone.T1) sector[i] = Sector.O1;
    else if (!built(i)) sector[i] = Sector.O2;
    else if (noHomes[i]) sector[i] = Sector.SD; // jobs only
    else {
      const nearHub = sites.some((s, slot) => s.tier !== 'neighborhood' && dist[slot * n + i] <= RINGS[s.tier].t5);
      sector[i] = nearHub ? Sector.G4 : zone[i] >= Zone.T4 ? Sector.G3 : Sector.G2;
    }
  }

  // ---- metrics -------------------------------------------------------------------------
  // Neighborhood bus routes feed the trunk corridors; they count toward bus access but
  // not toward the zoning above (which follows the trunk stops).
  const local = p.clean.localBus
    ? localRoutes(sites.map((s) => ({ ...s, xy: xyOf(s.cell, nx, cellSize) })), p.clean.localStopSpacing)
    : { routes: [] as number[], stops: [] as number[] };
  const dBus = local.stops.length ? stopDistances(d, local.stops, dStop, sl.detour) : dStop;
  const proposed = cleanMetrics(d, p, {
    residents, newFloor, zone, land, stories, height, flags, civic, dist, centers, dStop: dBus, greenShare, shares: sl.shares, kept,
  });
  proposed.transitSupportiveCenters = centers.filter((c) => c.duPerAcre >= 15).length;
  const baseline = todayMetrics(d, p, penalty);
  // Overlay (#163): where the new floor went, against the planned stops.
  const homesPer = new Float32Array(n);
  for (let i = 0; i < n; i++) homesPer[i] = residents[i];
  const clusterOut = clusterStats({ d, newFloor, homes: homesPer, src: plannedSource(corridors, stops, dBus) });

  return {
    plan: 'clean', cluster: clusterOut, streets, network, streetStats, corridors, stops, localRoutes: local.routes, localStops: local.stops,
    zone, sector, domain, penalty, suitability, newFloor, totalFloor: newFloor, height, stories, residents: withKept(residents, kept), flags,
    centers, centerDist: dist, siting: terrain, baseline, proposed,
    placedResidents: placed - baselinePop, shortfall: buildout ? 0 : Math.max(0, target - placed), retreatedResidents: 0, lostResidents: new Float32Array(n), lostFloor: new Float32Array(n), consolidatedResidents: 0, consolidatedPop: new Float32Array(n), consolidatedOpenHa: 0,
    retreat: { flood: 0, fire: 0, nuisance: 0, openHa: 0 },
    cleanFit: {
      infillCenters, intensity: boost, jobsShortfall: Math.max(0, jobsTarget - jobs),
      jobsTarget, jobsPerHomeTarget: p.clean.jobsPerHome, withheldHa, bufferHa, keptInfrastructure: p.clean.keepInfrastructure,
    },
    ms: performance.now() - t0,
  };
}

// ----------------------------------------------------------------------------- helpers
/**
 * Steps 1-2 for a plan that starts from bare land (clean slate, growth): the penalty, view
 * caps, what nature keeps (domain Preserve) and each cell's buildable share. A new city has
 * no reason to build on marginal land: anything more than 60% penalized becomes greenway or
 * natural land, and so (by default) does any cell touching the floodway and every prominence.
 */
export function landform(d: CellData, p: Params) {
  const f = d.fields;
  const n = d.n;
  const penalty = new Float32Array(n);
  const viewStories = new Float32Array(n);
  penalties(d, p, penalty, viewStories);
  const domain = new Uint8Array(n);
  const naturalLand = (i: number) => (p.natural.floodway && f.flood_fw[i] > 0.1) ||
    (p.natural.prominence && f.tpi[i] > p.penalties.hilltop.buffer);
  const land = new Float32Array(n); // buildable share of each cell
  const passable = new Uint8Array(n); // walkable for routing (incl. greenway trails)
  for (let i = 0; i < n; i++) {
    if (!isCityCell(f.city[i])) continue;
    const wet = clamp01(f.water[i]);
    if (penalty[i] >= RESERVE_PENALTY || wet > 0.6 || naturalLand(i)) domain[i] = Domain.Preserve;
    else {
      domain[i] = Domain.Vacant;
      // School grounds and kept hospitals and emergency stations stay as civic space: no new city on them.
      land[i] = f.city[i] * (1 - wet) * (1 - penalty[i]) * (1 - reservedShare(f, i, p));
    }
    passable[i] = isPassable(f, i) ? 1 : 0;
  }
  return { penalty, viewStories, domain, land, passable, naturalLand };
}

/** Stops along corridors about every STOP_SPACING, and each cell's walk to the nearest. */
export function corridorStops(d: CellData, corridors: number[], detour = DETOUR): { stops: number[]; dStop: Float32Array } {
  const stops: number[] = [];
  for (let s = 0; s < corridors.length; s += 4) {
    const [x1, y1, x2, y2] = corridors.slice(s, s + 4);
    const L = Math.hypot(x2 - x1, y2 - y1);
    const m = Math.max(1, Math.round(L / STOP_SPACING));
    for (let t = 0; t <= m; t++) stops.push(x1 + ((x2 - x1) * t) / m, y1 + ((y2 - y1) * t) / m);
  }
  return { stops, dStop: stopDistances(d, stops, undefined, detour) };
}

/** Each city cell's walk to the nearest of `stops` (flat x, y), never more than `base` where given. */
export function stopDistances(d: CellData, stops: number[], base?: Float32Array, detour = DETOUR): Float32Array {
  const { nx, cellSize } = d.manifest;
  const dStop = base ? Float32Array.from(base) : new Float32Array(d.n).fill(1e9);
  for (let i = 0; i < d.n; i++) {
    if (!d.fields.city[i]) continue;
    const x = ((i % nx) + 0.5) * cellSize, y = (Math.floor(i / nx) + 0.5) * cellSize;
    for (let s = 0; s < stops.length; s += 2) dStop[i] = Math.min(dStop[i], Math.hypot(x - stops[s], y - stops[s + 1]) * detour);
  }
  return dStop;
}

/**
 * Neighborhood bus routes: each neighborhood center is linked to the nearest point already
 * on the network, starting from the core and town centers (the trunk), so every center is
 * on a route that reaches a trunk stop. Stops sit at every route end and about every
 * `spacing` meters between. Returns routes as [x1, y1, x2, y2, ...] and stops as [x, y, ...].
 */
export function localRoutes(
  sites: { tier: CenterTier; xy: [number, number] }[], spacing: number,
): { routes: number[]; stops: number[] } {
  const on = sites.filter((s) => s.tier !== 'neighborhood').map((s) => s.xy);
  const todo = sites.filter((s) => s.tier === 'neighborhood').map((s) => s.xy);
  const routes: number[] = [], stops: number[] = [];
  const seen = new Set<string>();
  const stop = (x: number, y: number) => {
    const key = `${Math.round(x / 40)},${Math.round(y / 40)}`;
    if (!seen.has(key)) { seen.add(key); stops.push(x, y); }
  };
  if (!on.length) return { routes, stops };
  while (todo.length) {
    let bi = 0, bj = 0, bd = Infinity;
    todo.forEach((a, i) => on.forEach((b, j) => {
      const dd = Math.hypot(a[0] - b[0], a[1] - b[1]);
      if (dd < bd) { bd = dd; bi = i; bj = j; }
    }));
    const [a] = todo.splice(bi, 1);
    const b = on[bj];
    routes.push(b[0], b[1], a[0], a[1]);
    const m = Math.max(1, Math.round(bd / spacing));
    for (let t = 0; t <= m; t++) stop(b[0] + ((a[0] - b[0]) * t) / m, b[1] + ((a[1] - b[1]) * t) / m);
    on.push(a);
  }
  return { routes, stops };
}

/** Heights from floor area and a connected street grid over the built cells (100 m blocks
 *  in T4-T6, 200 x 100 m in T3). `stories` holds each cell's cap and is updated. */
export function massing(
  d: CellData, zone: Uint8Array, land: Float32Array, newFloor: Float32Array, stories: Uint8Array,
  layout: StreetLayout = { pattern: 'square', bearing: 0, irregularity: 0, blockHa: 1, arterial: 600, shares: STREET_SHARE, detour: DETOUR },
): { height: Float32Array; streets: Uint8Array; network?: StreetNetwork; streetStats: StreetStats } {
  const { nx, ny, cellSize } = d.manifest;
  const cellArea = cellSize * cellSize;
  const built = (i: number) => newFloor[i] > 0;
  const square = layout.pattern === 'square';
  const height = new Float32Array(d.n);
  const streets = new Uint8Array(d.n);
  for (let i = 0; i < d.n; i++) {
    if (!built(i)) continue;
    const z = zone[i];
    const std = ZONE_STANDARDS[z];
    const footprint = std.coverage * cellArea * land[i] * (1 - layout.shares[z]);
    stories[i] = Math.max(1, Math.min(stories[i], Math.ceil(newFloor[i] / Math.max(footprint, 1))));
    height[i] = stories[i] * FLOOR_H;
    if (!square) continue; // the network's own geometry replaces the cell-edge bits
    const col = i % nx, row = (i / nx) | 0;
    let e = 1; // south edge
    if (z >= Zone.T4 || col % 2 === 0) e |= 2; // west edge
    if (col + 1 >= nx || !built(i + 1)) e |= 4; // close the east edge of the built area
    if (row + 1 >= ny || !built(i + nx)) e |= 8; // and the north edge
    streets[i] = e;
  }
  // The street share on this city's own network: street length for the land it serves, at the planning tables' scale.
  const measured = (density: number) => Math.min(0.45, STREET_SHARE[Zone.T4] * (density / 0.02));
  if (square) {
    const sq = squareStats(streets, nx, ny, cellSize, built);
    return { height, streets, streetStats: { ...sq.stats, streetShare: STREET_SHARE[Zone.T4], cityStreetShare: measured(sq.density) } };
  }
  const { network, stats, density } = buildNetwork(layout.pattern, layout.bearing, layout.irregularity, nx, ny, cellSize, built,
    { blockHa: layout.blockHa, arterial: layout.arterial, terrain: layout.terrain });
  stats.streetShare = layout.shares[Zone.T4];
  stats.cityStreetShare = measured(density);
  return { height, streets, network, streetStats: stats };
}

/** Today's city, measured against today's activity centers, for comparison. */
export function todayMetrics(d: CellData, p: Params, penalty: Float32Array): Metrics {
  const todayPlan = chooseCenters(d, { ...p, centerSiting: 'activity', excludedCenters: [], addedCenters: [], centerTiers: {} }, penalty);
  const todayDomain = classifyDomains(d, p);
  return metrics({ ...withoutMitigation(d), centerDist: todayPlan.dist }, p, todayPlan.centers, todayDomain, null);
}

export function xyOf(cell: number, nx: number, size: number): [number, number] {
  return [((cell % nx) + 0.5) * size, (Math.floor(cell / nx) + 0.5) * size];
}

export const sumJobs = sumTodayJobs;
export const sumPop = sumTodayPop;

/** Best-scoring cell within r cells of (col, row), or -1. */
function snapToBest(score: Float32Array, nx: number, ny: number, col: number, row: number, r: number): number {
  let best = -1, bs = 0.05;
  for (let dy = -r; dy <= r; dy++)
    for (let dx = -r; dx <= r; dx++) {
      const c = col + dx, w = row + dy;
      if (c < 0 || w < 0 || c >= nx || w >= ny || dx * dx + dy * dy > r * r) continue;
      const i = w * nx + c;
      if (score[i] > bs) { bs = score[i]; best = i; }
    }
  return best;
}

/** Share of a radius-r disc around `cell` that is buildable. */
function shedLand(land: Float32Array, nx: number, ny: number, cell: number, r: number): number {
  const col = cell % nx, row = Math.floor(cell / nx);
  let s = 0, c = 0;
  for (let dy = -r; dy <= r; dy++)
    for (let dx = -r; dx <= r; dx++) {
      if (dx * dx + dy * dy > r * r) continue;
      c++;
      const x = col + dx, y = row + dy;
      if (x >= 0 && y >= 0 && x < nx && y < ny) s += land[y * nx + x];
    }
  return s / c;
}

/** Walkable for routing in a city laid out anew (including greenway trails): inside the limits, dry and not too steep. */
export const isPassable = (f: CellData['fields'], i: number): boolean =>
  isCityCell(f.city[i]) && clamp01(f.water[i]) < 0.5 && f.slope[i] < 22;

/** Walking meters over passable cells (8-neighbor grid with a street-grid detour factor), from one cell or the nearest of several. */
export function gridDistances(
  passable: Uint8Array, nx: number, ny: number, size: number, src: number | readonly number[], row: Uint16Array, dist: Float32Array,
  detour = DETOUR, reach = REACH,
): void {
  dist.fill(Infinity);
  row.fill(UNREACHABLE);
  const heap = new Heap();
  for (const s of typeof src === 'number' ? [src] : src) {
    dist[s] = 0;
    heap.push(s, 0);
  }
  const steps = [[1, 0, 1], [-1, 0, 1], [0, 1, 1], [0, -1, 1], [1, 1, Math.SQRT2], [1, -1, Math.SQRT2], [-1, 1, Math.SQRT2], [-1, -1, Math.SQRT2]];
  while (heap.size) {
    const [u, du] = heap.pop();
    if (du > dist[u]) continue;
    row[u] = Math.round(du);
    const x = u % nx, y = (u / nx) | 0;
    for (const [dx, dy, w] of steps) {
      const xx = x + dx, yy = y + dy;
      if (xx < 0 || yy < 0 || xx >= nx || yy >= ny) continue;
      const v = yy * nx + xx;
      if (!passable[v]) continue;
      // Work in float32, like `dist`: a float64 key that rounds on storage would look
      // stale when popped (du > dist[u]) and the cell would never be settled.
      const dv = Math.fround(du + w * size * detour);
      if (dv < dist[v] && dv <= reach) {
        dist[v] = dv;
        heap.push(v, dv);
      }
    }
  }
}

/**
 * Corridors between hubs: a minimum spanning tree plus, for each hub, a link to its
 * nearest hub not already connected when that is under 3.5 km (so lines form loops).
 */
export function transitNetwork(pts: [number, number][]): number[] {
  const m = pts.length;
  if (m < 2) return [];
  const dd = (a: number, b: number) => Math.hypot(pts[a][0] - pts[b][0], pts[a][1] - pts[b][1]);
  const edges = new Set<string>();
  const inTree = new Array(m).fill(false);
  inTree[0] = true;
  for (let added = 1; added < m; added++) {
    let ba = -1, bb = -1, bd = Infinity;
    for (let a = 0; a < m; a++) if (inTree[a]) for (let b = 0; b < m; b++) if (!inTree[b] && dd(a, b) < bd) { bd = dd(a, b); ba = a; bb = b; }
    inTree[bb] = true;
    edges.add(`${Math.min(ba, bb)}-${Math.max(ba, bb)}`);
  }
  for (let a = 0; a < m; a++) {
    let nb = -1, nd = Infinity;
    for (let b = 0; b < m; b++) if (b !== a && !edges.has(`${Math.min(a, b)}-${Math.max(a, b)}`) && dd(a, b) < nd) { nd = dd(a, b); nb = b; }
    if (nb >= 0 && nd < 3500) edges.add(`${Math.min(a, nb)}-${Math.max(a, nb)}`);
  }
  const out: number[] = [];
  for (const e of edges) {
    const [a, b] = e.split('-').map(Number);
    out.push(pts[a][0], pts[a][1], pts[b][0], pts[b][1]);
  }
  return out;
}

/** Per-cell residents with those kept on civic land added (the same array when none are). */
export function withKept(residents: Float32Array, kept: CivicKept | null): Float32Array {
  if (!kept) return residents;
  const out = new Float32Array(residents.length);
  for (let i = 0; i < out.length; i++) out[i] = residents[i] + kept.pop[i];
  return out;
}

export interface CleanPlan {
  residents: Float32Array;
  newFloor: Float32Array;
  zone: Uint8Array;
  land: Float32Array;
  stories: Uint8Array;
  height: Float32Array;
  flags: Uint8Array;
  civic: Set<number>;
  dist: Uint16Array;
  centers: ChosenCenter[];
  dStop: Float32Array;
  greenShare: number;
  /** Street share by zone (the pattern's); STREET_SHARE when omitted. */
  shares?: Record<number, number>;
  /** Residents and jobs kept on civic and institutional land (#135), which the new city does not build on. */
  kept?: CivicKept | null;
}

export function cleanMetrics(d: CellData, p: Params, c: CleanPlan): Metrics {
  const f = d.fields;
  const n = d.n;
  const cellArea = d.manifest.cellSize ** 2;
  const green = new Uint8Array(n);
  let pop = 0, homes = 0, jobs = 0, greenM2 = 0, developed = 0, impervious = 0, land = 0;
  let inShed = 0, nearTransit = 0, nearFreq = 0, flood = 0, hilltop = 0, bufferFloor = 0, viewConflicts = 0;
  let fireRes = 0, fireBufRes = 0, nuisanceRes = 0, noiseRes = 0;
  const ex = exposureMaps(d, p);
  for (let i = 0; i < n; i++) {
    if (f.city[i] < 0.5) continue;
    const a = cellArea * f.city[i];
    land += a;
    const e = c.kept?.share[i] ?? 0; // civic land stays as it is: developed, not green
    const r = c.residents[i] + (c.kept?.pop[i] ?? 0);
    jobs += c.kept?.jobs[i] ?? 0;
    const isBuilt = c.newFloor[i] > 0;
    if (!isBuilt) {
      // Natural land, greenways, greenbelt and view parks; open water is not green space.
      greenM2 += a * (1 - Math.min(1, f.water[i])) * (1 - e);
      if (f.water[i] < 0.5 && e < 0.5) green[i] = 1;
      if (e > 0) {
        developed += a * e;
        impervious += Math.min(a * e, (f.bldg_cov[i] + f.road[i] + f.parking[i]) * a);
      }
    } else {
      const z = c.zone[i];
      const civicGreen = c.civic.has(i) ? CIVIC_GREEN : 0;
      greenM2 += c.greenShare * a + civicGreen;
      if (civicGreen) green[i] = 1;
      developed += a;
      const fp = c.newFloor[i] / Math.max(c.stories[i], 1);
      impervious += Math.min(a, (c.shares ?? STREET_SHARE)[z] * a + fp);
      jobs += Math.max(0, c.newFloor[i] - c.residents[i] * (HOUSING.unitSize / HOUSING.householdSize)) / HOUSING.m2PerJob;
      const near = withinShare(p.penalties.stream.buffer, f.d_stream_min[i], f.d_stream_max[i]) +
        withinShare(p.penalties.lake.buffer, f.d_lake_min[i], f.d_lake_max[i]);
      bufferFloor += c.newFloor[i] * clamp01(near);
      if (f.view_cap[i] < 900 && c.height[i] > f.view_cap[i]) viewConflicts++;
    }
    pop += r;
    homes += r / HOUSING.householdSize;
    if (c.centers.some((cc) => c.dist[cc.index * n + i] <= 400)) inShed += r;
    if (c.dStop[i] <= 400) nearTransit += r;
    if (f.d_freq && f.d_freq[i] <= FREQUENT_REACH) nearFreq += r;
    flood += r * clamp01(f.flood_fw[i] + f.flood_100[i]);
    if (r > 0) {
      fireRes += r * counted(ex.fire[i]);
      fireBufRes += r * counted(ex.fireBuffered[i]);
      nuisanceRes += r * counted(ex.buffer[i]);
      noiseRes += r * counted(ex.noise[i]);
    }
    if (f.tpi[i] > p.penalties.hilltop.buffer) hilltop += r / HOUSING.householdSize;
  }
  const res = (i: number) => c.residents[i] + (c.kept?.pop[i] ?? 0);
  const mit = mitigationMetrics(d, res, (i) => f.city[i] >= 0.5, (i) => res(i) / HOUSING.householdSize);
  const gd = greenDistance(d, green);
  let nearGreen = 0;
  for (let i = 0; i < n; i++) if (res(i) > 0 && gd[i] <= 400) nearGreen += res(i);
  const civicM = civicMetrics(d, p, (i) => (f.city[i] >= 0.5 ? res(i) / HOUSING.householdSize : 0),
    (i) => (f.city[i] >= 0.5 ? c.residents[i] / HOUSING.householdSize : 0));
  return {
    ...civicM,
    population: pop, homes, jobs, greenHa: greenM2 / 10_000, greenPerResident: ratio(greenM2, pop),
    nearGreenShare: ratio(nearGreen, pop), walkShedShare: ratio(inShed, pop),
    transitShare: ratio(nearTransit, pop), ...(f.d_freq ? { frequentShare: ratio(nearFreq, pop) } : {}), floodResidents: flood, floodResidentsBefore: mit.floodBefore, mitigatedResidents: mit.residents, mitigatedHa: mit.ha, mitigationAchieved: mit.achieved, mitigationCost: mit.cost, detentionHa: mit.detentionHa, fillM3: mit.fillM3, leveeAgainResidents: mit.againResidents, mitigatedProtected: mit.protectedResidents, fillExposedResidents: mit.exposedResidents, fillExposedHa: mit.exposedHa, greenwayHa: mit.greenwayHa, mitigatedNewHomes: mit.newHomes, fireResidents: fireRes, fireBufferedResidents: fireBufRes, nuisanceResidents: nuisanceRes, noiseResidents: noiseRes,
    bufferFloorArea: bufferFloor,
    viewConflicts, hilltopHomes: hilltop, imperviousShare: land ? impervious / land : 0,
    densityDuAc: developed ? homes / (developed / ACRE) : 0, transitSupportiveCenters: 0,
    developedHa: developed / 10_000, jobsPerHome: ratio(jobs, homes, MIN_HOMES),
  };
}

const withinShare = (buffer: number, dmin: number, dmax: number) =>
  buffer <= dmin ? 0 : buffer >= dmax ? 1 : (buffer - dmin) / Math.max(dmax - dmin, 1);
