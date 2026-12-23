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
  type CellData, type CenterTier, type ChosenCenter, Domain, FLAG_NATURAL, FLAG_NO_HOMES, FLAG_VIEW_CAPPED, FloorWhy, ZoneWhy, type Params,
  type SimResult, Zone,
} from '../types';
import { civicKept } from './civic';
import { cleanExclusions } from './hazards';
import { clamp01 } from './math';
import { densityNear, developedShareNew, newCityHomes, newCityMetrics, supportsTransit, todayMetrics } from './metrics';
import { UNREACHABLE } from './network';
import {
  CENTER_LAND,
  BOOSTS, corridorStops, gridDistances, landCenter, landform, massing, noMoves, populationFit, standing, stopDistances, streetLayout,
  transitNetwork, withKept, xyOf,
} from './newCity';
import { clusterOn, clusterStats, reshapePlanned } from './overlays/cluster';
import { terrainScore } from './siting';
import { CIVIC_GREEN, GREEN_SHARE, HOUSING, PER_RESIDENT, PLANNED_FAR, RES_SHARE, MIN_ROOM, RINGS, ZONE_STANDARDS, usedRoom } from './standards';
import { plannedSource, transitAnchor } from './transitAnchor';
import { isCityCell, sumTodayJobs, sumTodayPop } from './today';
import { capZone, placeViewParks, reachOf, transitZoneReach, zoneWhy, type Reach } from './zones';
import { sectors } from './sectors';

/** Lattice spacing (m): a half mile, so quarter-mile sheds touch. */
export const LATTICE = 800;

/** Most infill neighborhoods added on land the lattice left unclaimed. */
const MAX_INFILL = 60;

/** Least unclaimed buildable land (ha) within 400 m that justifies an infill neighborhood. */
const MIN_INFILL_LAND = 6;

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
  const { penalty, zoned, viewStories, domain, land, passable, naturalLand, why: whyLand } = landform(d, cleared);
  // Exposed land (same extents as Step 6 retreat) and kept infrastructure.
  const excl = cleanExclusions(d, p, p.clean.keepInfrastructure);
  let withheldHa = 0, bufferHa = 0;
  for (let i = 0; i < n; i++) {
    if (!isCityCell(f.city[i])) continue;
    if (excl.noBuild[i]) {
      if (domain[i] !== Domain.Preserve) withheldHa += (cellArea * f.city[i]) / 10_000;
      if (domain[i] !== Domain.Preserve) whyLand[i] = excl.infrastructure[i] ? ZoneWhy.Kept : ZoneWhy.Hazard;
      domain[i] = Domain.Preserve;
      land[i] = 0;
    } else if (excl.noHomes[i]) bufferHa += (cellArea * land[i]) / 10_000;
  }
  const noHomes = excl.noHomes;

  // ---- 3. Civic core and the neighborhood lattice -----------------------------------
  const terrain = terrainScore(d, p, true);
  // A center needs ground of its own to build on, away from nuisance buffers: its homes, shops and green stand there.
  const ground = terrain.map((v, i) => (noHomes[i] || land[i] <= CENTER_LAND ? 0 : v));
  const [gx, gy] = landCenter(land, nx, ny);
  let core = -1, best = -1;
  for (let i = 0; i < n; i++) {
    if (ground[i] <= 0.05) continue;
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
        const cell = isCore ? core : snapToBest(ground, nx, ny, col, row, 2);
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
      const cell = ground[row * nx + col] > 0.05 ? row * nx + col : snapToBest(ground, nx, ny, col, row, 2);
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
  // How far each center is from the core on foot, however far: the order neighborhoods are built in. Across water, straight distance after all of those.
  const coreWalk = new Uint16Array(n).fill(UNREACHABLE);
  if (sites.length) gridDistances(passable, nx, ny, cellSize, sites[0].cell, coreWalk, scratch, sl.detour, Infinity);
  const fromCore = (cell: number) => (coreWalk[cell] !== UNREACHABLE ? coreWalk[cell]
    : UNREACHABLE + Math.hypot((cell % nx) - (sites[0].cell % nx), Math.floor(cell / nx) - Math.floor(sites[0].cell / nx)) * cellSize);

  // ---- 4. Transit: corridors linking core and town centers ---------------------------
  const trunk = (built: (slot: number) => boolean) => {
    const corridors = transitNetwork(sites.flatMap((s, k) => (s.tier !== 'neighborhood' && built(k) ? [xyOf(s.cell, nx, cellSize)] : [])));
    const { stops, dStop } = corridorStops(d, corridors, sl.detour);
    // Overlay (#163): the transit anchor of the planned corridors and stops tilts the density of each block.
    return { corridors, stops, dStop, anchor: clusterOn(p) ? transitAnchor(d, p.cluster, plannedSource(corridors, stops, dStop)) : null };
  };
  let lines = trunk(() => true);

  const greenShare = GREEN_SHARE * p.profile.green;
  // Civic and institutional land (#135) keeps its buildings, residents and jobs: the new city houses the rest.
  const kept = civicKept(d);
  const keptPop = kept?.totalPop ?? 0, keptJobs = kept?.totalJobs ?? 0;
  const baselinePop = sumTodayPop(d) - keptPop;
  const buildout = p.growthMode === 'buildout';
  const target = buildout ? Infinity : baselinePop + p.targetResidents;
  const stopReach = transitZoneReach(p);
  // Today's jobs, or the target jobs per home on the planned homes (the homes each fit residents).
  // Build-out has no home target yet: it asks for today's jobs, then the ratio is applied to the homes built.
  const jobsFor = (homesPop: number) => Math.max(0, p.clean.jobsPerHome! * (homesPop / HOUSING.householdSize + keptPop / HOUSING.baselineHouseholdSize) - keptJobs);
  let jobsTarget = p.clean.jobsPerHome == null || buildout ? sumTodayJobs(d) - keptJobs : jobsFor(target);

  /** Steps 5-6 for the current sites at one intensity: zones, parks, capacity, homes. */
  const layout = (boost: { hi: number; lo: number }) => {
    const { dStop, anchor: clAnchor } = lines;
    // ---- 5. Transect zones by walking distance -----------------------------------------
    const zone = new Uint8Array(n);
    const whyZone = Uint8Array.from(whyLand), whyFloor = new Uint8Array(n);
    const access = new Float32Array(n);
    const at: Reach = { zone: Zone.T3, access: 0 };
    for (let i = 0; i < n; i++) {
      if (domain[i] === Domain.Outside) continue;
      if (domain[i] === Domain.Preserve) { zone[i] = Zone.T1; continue; }
      reachOf(sites, dist, n, i, at);
      const ring = at.zone;
      if (dStop[i] <= stopReach) at.zone = Math.max(at.zone, Zone.T4);
      zone[i] = capZone(at.zone, penalty[i], zoned[i]);
      whyZone[i] = zoneWhy(ring, at.zone, zone[i]);
      access[i] = at.access;
    }

    // Public view parks and the civic green at every center.
    const flags = new Uint8Array(n);
    for (let i = 0; i < n; i++) if (isCityCell(f.city[i]) && naturalLand(i)) flags[i] |= FLAG_NATURAL;
    const civic = new Set(sites.map((s) => s.cell));
    placeViewParks(d, p.viewParks, (i) => (zone[i] >= Zone.T3 || (flags[i] & FLAG_NATURAL) !== 0) && !civic.has(i), zone, flags, whyZone);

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
      if (domain[i] === Domain.Outside) continue;
      whyFloor[i] = z < Zone.T3 ? FloorWhy.Zone : land[i] <= 0.02 ? FloorWhy.NoLand : FloorWhy.Far;
      if (whyFloor[i] !== FloorWhy.Far) continue;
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
        if (st === 0) { whyFloor[i] = FloorWhy.ViewClosed; continue; }
      }
      stories[i] = st;
      const civicLand = civic.has(i) ? CIVIC_GREEN / cellArea : 0;
      const net = clamp01(1 - sl.shares[z] - greenShare - civicLand);
      const plannedFar = PLANNED_FAR[z] * p.profile.intensity * (z >= Zone.T4 ? boost.hi : boost.lo), far = Math.min(plannedFar, st * std.coverage * net);
      whyFloor[i] = plannedFar <= far ? FloorWhy.Intensity : flags[i] & FLAG_VIEW_CAPPED ? FloorWhy.View : p.maxStories < std.stories ? FloorWhy.Height : FloorWhy.Form;
      planned[i] = far * land[i] * cellArea;
      if (clCap) clCap[i] = st * std.coverage * net * land[i] * cellArea;
      suitability[i] = 0.5 * access[i] + 0.2 * terrain[i] + 0.15 * clamp01(1 - dStop[i] / 800) - 0.5 * penalty[i];
    }
    if (clAnchor && clCap) {
      const cells: number[] = [];
      for (let i = 0; i < n; i++) if (owner[i] >= 0) cells.push(i);
      reshapePlanned(p.cluster, planned, clCap, cells, clAnchor, access, (i) => RES_SHARE[zone[i]]);
    }
    const members: number[][] = sites.map(() => []);
    for (let i = 0; i < n; i++) if (owner[i] >= 0 && planned[i] > MIN_ROOM) members[owner[i]].push(i);
    const sequence = sites.map((_, slot) => slot)
      .filter((slot) => members[slot].length)
      .sort((a, b) => fromCore(sites[a].cell) - fromCore(sites[b].cell));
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
          const take = Math.min((planned[i] * resShare) / PER_RESIDENT, target - placed);
          newFloor[i] = (take * PER_RESIDENT) / resShare;
          residents[i] = take;
          placed += take;
        }
      }
      for (let i = 0; i < n; i++) if (newFloor[i] > 0) jobs += (newFloor[i] - residents[i] * PER_RESIDENT) / HOUSING.m2PerJob;
    };
    placeHomes(1);
    if (buildout && p.clean.jobsPerHome != null) jobsTarget = jobsFor(placed);
    // Fewer jobs planned than the mixed-use blocks hold anyway: thin out their workplaces.
    if (jobs > jobsTarget) {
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
    else if (buildout && jobs < jobsTarget - 0.5) {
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
    for (let i = 0; i < n; i++) if (whyFloor[i] >= FloorWhy.Intensity && whyFloor[i] <= FloorWhy.Form) whyFloor[i] = usedRoom(newFloor[i], planned[i], false) || whyFloor[i];
    return { zone, whyZone, whyFloor, flags, civic, owner, suitability, stories, newFloor, residents, placed, jobs };
  };

  // Plan, and if today's residents, the growth and today's jobs do not all fit: claim
  // leftover land, then intensify.
  const short = (x: { placed: number; jobs: number }) => !buildout && (x.placed < target - 0.5 || x.jobs < jobsTarget - 0.5);
  let level = 0;
  let L = layout(BOOSTS[level]);
  const intensify = () => { while (short(L) && level < BOOSTS.length - 1) L = layout(BOOSTS[++level]); };
  // Build-out fills every pocket of land, so it always looks for the ones the lattice missed.
  const infillCenters = short(L) || buildout ? addInfill() : 0;
  if (infillCenters) {
    dist = pack();
    L = layout(BOOSTS[level]);
  }
  intensify();
  // Transit runs between the towns that get built. The first plan drew it to all of them: draw it again, and plan again around it.
  const hasHomes = () => {
    const own = new Set<number>([0]);
    for (let i = 0; i < n; i++) if (L.residents[i] > 0) own.add(L.owner[i]);
    return own;
  };
  let own = hasHomes();
  if (sites.some((s, k) => s.tier !== 'neighborhood' && !own.has(k))) {
    lines = trunk((k) => own.has(k));
    L = layout(BOOSTS[level]);
    intensify();
    own = hasHomes();
    lines = trunk((k) => own.has(k));
  }
  const boost = BOOSTS[level];
  const { corridors, stops, dStop } = lines;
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
        if (free[i] <= 0 || land[i] <= CENTER_LAND) continue;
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
  for (let i = 0; i < n; i++) if (zone[i] >= Zone.T3 && !built(i)) { zone[i] = Zone.T2; L.whyZone[i] = ZoneWhy.Unbuilt; }
  // Mark the hazard land that stays unbuilt (greenway, fuel break) and the buffers that take no homes.
  for (let i = 0; i < n; i++) if (excl.why[i]) flags[i] |= excl.why[i] | FLAG_NO_HOMES;

  const { height, streets, network, streetStats } = massing(d, zone, land, newFloor, stories, sl);

  const made = { newFloor, kept, infrastructure: excl.infrastructure };
  // Keep only centers that got homes of their own.
  const centers: ChosenCenter[] = [];
  let townNo = 0, nbhdNo = 0;
  sites.forEach((s, slot) => {
    const duPerAcre = densityNear(dist, slot, n, (i) => isCityCell(f.city[i]), newCityHomes(residents, kept), (i) => cellArea * f.city[i] * developedShareNew(f, i, cleared, made));
    if (!own.has(slot) && s.tier !== 'core' && s.added === undefined) return;
    const [x, y] = xyOf(s.cell, nx, cellSize);
    const name = s.added !== undefined ? `Added center ${s.added + 1}`
      : s.tier === 'core' ? (slot === 0 ? 'Civic core' : 'Civic core 2') : s.tier === 'town' ? `Town center ${++townNo}` : `Neighborhood ${++nbhdNo}`;
    centers.push({
      id: s.added !== undefined ? `m${s.added}` : `n${s.cell}`, ...(s.added !== undefined ? { added: true } : {}), index: slot, name, tier: s.tier, x, y,
      duPerAcre, duPerAcreBefore: 0,
    });
  });

  // ---- 7. Sector map --------------------------------------------------------------------
  const nearHub = (i: number) => sites.some((s, slot) => s.tier !== 'neighborhood' && own.has(slot) && dist[slot * n + i] <= RINGS[s.tier].t5);
  const sector = sectors(d, p, { domain, zone, newFloor, nearMain: nearHub, noHomes, infrastructure: excl.infrastructure });

  // ---- metrics -------------------------------------------------------------------------
  // Neighborhood bus routes feed the trunk corridors; they count toward bus access but
  // not toward the zoning above (which follows the trunk stops).
  const local = p.clean.localBus
    ? localRoutes(sites.filter((_, slot) => own.has(slot)).map((s) => ({ ...s, xy: xyOf(s.cell, nx, cellSize) })), p.clean.localStopSpacing)
    : { routes: [] as number[], stops: [] as number[] };
  const dBus = local.stops.length ? stopDistances(d, local.stops, dStop, sl.detour) : dStop;
  const { metrics: proposed, cover: landCover } = newCityMetrics(d, cleared, { residents, zone, stories, height, civic, dist, centers, dStop: dBus, shares: sl.shares, ...made });
  proposed.transitSupportiveCenters = centers.filter((c) => supportsTransit(c.duPerAcre)).length;
  const fit = populationFit(placed, baselinePop, keptPop, p.targetResidents, buildout);
  const baseline = todayMetrics(d, p);
  // Overlay (#163): where the new floor went, against the planned stops.
  const clusterOut = clusterStats({ d, newFloor, homes: residents, src: plannedSource(corridors, stops, dBus) });

  return {
    plan: 'clean', cluster: clusterOut, streets, network, streetStats, corridors, stops, localRoutes: local.routes, localStops: local.stops,
    zone, sector, domain, penalty, suitability, newFloor, homeFloor: residents.map((v) => v * PER_RESIDENT), landCover, ...standing(d, newFloor, height, kept), stories, residents: withKept(residents, kept), flags, why: { zone: L.whyZone, floor: L.whyFloor },
    centers, centerDist: dist, siting: ground, baseline, proposed,
    placedResidents: fit.placedResidents, shortfall: fit.shortfall, ...noMoves(n),
    cleanFit: {
      displaced: fit.displaced, todayResidents: fit.todayResidents,
      infillCenters, intensity: boost, jobsShortfall: Math.max(0, jobsTarget - jobs),
      jobsTarget, jobsPerHomeTarget: p.clean.jobsPerHome, withheldHa, bufferHa, keptInfrastructure: p.clean.keepInfrastructure,
    },
    ms: performance.now() - t0,
  };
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
