/**
 * Growth by a low-parameter growth model (issues #25, #26, #77): a counterpoint to the two
 * designed plans. Like the clean slate it ignores every built feature and houses today's
 * residents, today's jobs and the growth target on the same land, under the same Step 2
 * penalties. But no one lays it out. Three models, each with one or two settings, grow the
 * city on a 200 m lattice (2 x 2 cells per site):
 *
 *  - Directed aggregation (seeded). Newcomers settle on the city's edge, as in diffusion-limited
 *    aggregation (T. A. Witten & L. M. Sander, Phys. Rev. Lett. 47:1400, 1981; for cities,
 *    M. Batty & P. Longley, *Fractal Cities*, 1994), dielectric breakdown (L. Niemeyer,
 *    L. Pietronero & H. J. Wiesmann, Phys. Rev. Lett. 52:1033, 1984; M. Batty, Environment and
 *    Planning A 23:511, 1991) and ballistic aggregation (M. J. Vold, J. Colloid Sci. 18:684,
 *    1963; F. Family & T. Vicsek, J. Phys. A 18:L75, 1985), which this one model folds into a
 *    single family. Laplace's equation is solved around the city (0 on it, 1 at the edge of the
 *    region) and an edge site joins with weight `chance x ((1 - stick) + stick x phi^eta)`,
 *    where `chance` is 1 - penalty (water, the floodway, prominences and land more than 60%
 *    penalized take none; protected land within the city limits can join, rarely, as an unbuilt
 *    crossing, so growth can reach the far side) and eta = 3 x directedness. Directedness 0 is
 *    Eden growth, a compact blob; a third (eta = 1) is statistically DLA, with branching; higher
 *    values race ahead at the tips and grow straight fingers, the way ballistic newcomers
 *    follow their lines of approach. Sticking is the compact-to-branching control: at 0 every
 *    edge site is equally likely whatever the directedness, at 1 the potential rules.
 *  - Simulated annealing of a lattice gas (seedless; Ising model; S. Kirkpatrick, C. D. Gelatt
 *    & M. P. Vecchi, Science 220:671, 1983). Sites are built or open; the energy rewards built
 *    neighbors (coupling J, agglomeration) and charges each site its penalty. Built sites swap
 *    places by Metropolis moves while the temperature cools to T: a few large, compact
 *    districts when cold, a scattered mix when warm. The biggest pieces become the seeds (the
 *    largest is the core).
 *  - Gravity attraction with spring repulsion (seeded; a force-directed layout, T. M. J.
 *    Fruchterman & E. M. Reingold, Software: Practice and Experience 21:1129, 1991, with
 *    Newtonian gravity; for the gravity analogy in urban models, A. G. Wilson, *Entropy in
 *    Urban and Regional Modelling*, 1970). Development parcels are particles (at most 240,
 *    each a clump of the sites the city needs). Gravity pulls each toward the seeds and the
 *    other parcels, proportional to mass over distance squared (the seeds together weigh 30%
 *    of the parcels, the core counting double); parcels closer than the spring's rest length
 *    (one parcel's side when soft, up to 3.5 when stiff) push apart; and the slope of the settling chance pushes them off poor ground. They
 *    relax in 160 damped steps from a seeded random start, then each snaps to the nearest free
 *    buildable sites, weighted by penalty. Strong gravity gives a dense core with satellites;
 *    stiff springs (stiffer and longer-reaching) give an even, polycentric spread.
 *
 * Seeded models start from a core on the best central ground (as the clean slate picks it) and
 * town seeds on the next-best flat, clear ground at least 2.4 km apart, or from seeds placed by
 * hand. Each built cell is zoned by its distance from its seed (T6 near the core down to T3)
 * and built, mixed use, at the clean slate's planned intensity for that zone, in the order the
 * city grew, until everyone and today's jobs are housed. If the land runs out first,
 * intensity rises in steps, as on the clean slate. The random seed makes each set of settings
 * grow the same city every time. A model name saved by an earlier version (DLA, dielectric
 * breakdown, correlated percolation, ballistic aggregation, cluster condensation,
 * reaction-diffusion) runs as directed aggregation.
 */

import {
  type CellData, type ChosenCenter, Domain, FLAG_NATURAL, FLAG_VIEW_CAPPED, FLAG_VIEW_PARK, FloorWhy, GROWTH_DEFAULTS, RS_TIER, ZoneWhy, growthModelOf, type Params,
  type SimResult, Zone,
} from '../types';
import {
  CENTER_LAND,
  BOOSTS, corridorStops, gridDistances, landCenter, landform, massing, noMoves, populationFit, standing, streetLayout,
  transitNetwork, withKept, xyOf,
} from './newCity';
import { CIVIC_GREEN, GREEN_SHARE, PER_RESIDENT, PLANNED_FAR, RES_SHARE } from './standards';
import { densityNear, developedShareNew, newCityHomes, newCityMetrics, supportsTransit, todayMetrics } from './metrics';
import { HOUSING, ZONE_STANDARDS, usedRoom } from './standards';
import { civicKept } from './civic';
import { terrainScore } from './siting';
import { rightSizeGrown } from './overlays/rightsize';
import { clusterOn, clusterStats, reshapePlanned } from './overlays/cluster';
import { plannedSource, transitAnchor } from './transitAnchor';
import { clamp01 } from './math';
import { isCityCell, sumTodayJobs, sumTodayPop } from './today';
import { cleanExclusions } from './hazards';
import { capZone, placeViewParks, ringZone, zoneWhy } from './zones';
import { sectors } from './sectors';

/** Least spacing (m) between seeds: the regional core spacing of Step 3. */
export const SEED_SPACING = 2400;
/** Transect rings (m from the seed) for the core seed and the town seeds: wider than Step 3's
 *  walk sheds, since a grown city has no lattice of neighborhood centers to share them. */
export const GROWTH_RINGS = [{ t6: 400, t5: 1000, t4: 2400 }, { t6: 0, t5: 600, t4: 1600 }];
/** A town seed's distance counts this many times when a site picks its seed, so the core reaches farther. */
const TOWN_DISTANCE = 1.5;
/** Lattice spacing for the walk, in cells (200 m). */
export const BLOCK = 2;
/** Most seeds a seedless model may find (its biggest pieces, core first). */
const MAX_FOUND = 8;
/** Annealing sweeps (proposals per built site). */
const SWEEPS = 300;
/** Gravity-spring: most parcels (particles) carrying the city's sites, and relaxation steps. */
const PARTICLES = 240;
const ITERATIONS = 160;
/** Gravity-spring: extra rest length, in parcel sides, at full stiffness; and the gravitational
 *  constant (in R0^3 / P). */
const REST = 2.5;
const GRAVITY_GAIN = 0.005;
/** Gravity-spring: all the seeds' mass together, in parcel masses per parcel. */
const SEED_MASS = 0.3;
/** Directed aggregation: the exponent eta at full directedness (eta 1 is DLA, so a third). */
const ETA_MAX = 3;
/** Models that lay the city out in one go: most times to try again at a better number of sites, and the miss (share) that is close enough. */
const REFITS = 2;
const REFIT_WITHIN = 0.1;
/**
 * Chance, relative to settling, that a walker next to the city on protected land (a park,
 * a creek setback, a steep bank) joins it as an unbuilt crossing, the way streets cross a
 * greenway. Without it the city could never reach land on the far side. Water and land
 * outside the city limits are never crossed.
 */
export const CROSSING = 0.15;


/** A small, fast, seeded PRNG (mulberry32). */
export function prng(seed: number): () => number {
  let a = seed >>> 0 || 1;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** The core (best central ground) and up to `count - 1` town seeds. */
export function pickSeeds(d: CellData, land: Float32Array, terrain: Float32Array, count: number): number[] {
  const { nx, ny, cellSize } = d.manifest;
  const [gx, gy] = landCenter(land, nx, ny);
  const seeds: number[] = [];
  // The core as the clean slate picks it: near the middle of the buildable land; then the
  // town seeds, ever farther out, so they spread across the region.
  const reach = [6000, 15_000];
  while (seeds.length < count) {
    const r = reach[seeds.length ? 1 : 0];
    let best = -1, bs = 0;
    for (let i = 0; i < d.n; i++) {
      if (terrain[i] <= 0.05 || land[i] <= CENTER_LAND) continue;
      const x = ((i % nx) + 0.5) * cellSize, y = (Math.floor(i / nx) + 0.5) * cellSize;
      if (seeds.some((s) => Math.hypot(((s % nx) + 0.5) * cellSize - x, (Math.floor(s / nx) + 0.5) * cellSize - y) < SEED_SPACING)) continue;
      const dist = Math.hypot((i % nx) + 0.5 - gx, Math.floor(i / nx) + 0.5 - gy) * cellSize;
      const sc = terrain[i] * (1 - clamp01(dist / r)) ** 2;
      if (sc > bs) { bs = sc; best = i; }
    }
    if (best < 0) break;
    seeds.push(best);
  }
  return seeds;
}

/** Farthest (m) a hand-placed seed may be moved to reach buildable ground. */
export const SNAP_RADIUS = 200;

/** One seed placed by hand: local meters, and whether it is the core. */
export interface ManualSeed { x: number; y: number; core: boolean }

/** Cells a seed may sit on: the ground automatic seeds are picked from, that is buildable
 *  (not water, floodway, prominence or above the Blue Line) and not closed by a view corridor. */
export function seedGround(d: CellData, p: Params): Uint8Array {
  const { land, domain, viewStories } = landform(d, p);
  return groundOf(d.n, terrainScore(d, p, true), land, domain, viewStories);
}

function groundOf(n: number, terrain: Float32Array, land: Float32Array, domain: Uint8Array, viewStories: Float32Array): Uint8Array {
  const ok = new Uint8Array(n);
  for (let i = 0; i < n; i++)
    if (terrain[i] > 0.05 && land[i] > CENTER_LAND && domain[i] === Domain.Vacant && viewStories[i] > 0) ok[i] = 1;
  return ok;
}

/** The nearest seedable cell within `SNAP_RADIUS` of (x, y), or -1 (water, floodway, hills, etc.). */
export function snapSeed(d: CellData, ground: Uint8Array, x: number, y: number): number {
  const { nx, ny, cellSize } = d.manifest;
  const c0 = Math.floor(x / cellSize), r0 = Math.floor(y / cellSize), k = Math.ceil(SNAP_RADIUS / cellSize) + 1;
  let best = -1, bd = Infinity;
  for (let r = Math.max(0, r0 - k); r <= Math.min(ny - 1, r0 + k); r++)
    for (let c = Math.max(0, c0 - k); c <= Math.min(nx - 1, c0 + k); c++) {
      const i = r * nx + c;
      if (!ground[i]) continue;
      const dd = Math.hypot((c + 0.5) * cellSize - x, (r + 0.5) * cellSize - y);
      if (dd <= SNAP_RADIUS && dd < bd) { bd = dd; best = i; }
    }
  return best;
}

/** Hand-placed seeds as cells: each snapped to buildable ground (those that cannot be are
 *  dropped, and so are repeats), the core first: the first one marked core, else the first. */
export function resolveSeeds(d: CellData, ground: Uint8Array, manual: ManualSeed[]): { cells: number[]; dropped: number } {
  const cells: number[] = [];
  let core = -1;
  for (const m of manual) {
    const i = snapSeed(d, ground, m.x, m.y);
    if (i < 0 || cells.includes(i)) continue;
    if (m.core && core < 0) core = cells.length;
    cells.push(i);
  }
  if (core > 0) cells.unshift(...cells.splice(core, 1));
  return { cells, dropped: manual.length - cells.length };
}

/** Box-counting dimension of the occupied sites of a lattice `nx` wide, over boxes of 1 to
 *  16 sites. */
export function fractalDimension(occupied: Uint8Array, nx: number): number {
  const xs: number[] = [], ys: number[] = [];
  for (let s = 1; s <= 16; s *= 2) {
    const bx = Math.ceil(nx / s);
    const boxes = new Set<number>();
    for (let i = 0; i < occupied.length; i++)
      if (occupied[i]) boxes.add(Math.floor(((i / nx) | 0) / s) * bx + Math.floor((i % nx) / s));
    if (boxes.size < 4 && xs.length >= 2) break;
    xs.push(Math.log(1 / s));
    ys.push(Math.log(boxes.size));
  }
  const m = xs.length;
  if (m < 2) return 0;
  const mx = xs.reduce((a, b) => a + b, 0) / m, my = ys.reduce((a, b) => a + b, 0) / m;
  let num = 0, den = 0;
  for (let k = 0; k < m; k++) { num += (xs[k] - mx) * (ys[k] - my); den += (xs[k] - mx) ** 2; }
  return den ? num / den : 0;
}

export function runGrowth(d: CellData, p: Params): SimResult {
  const t0 = performance.now();
  const f = d.fields;
  const n = d.n;
  const { nx, ny, cellSize } = d.manifest;
  const cellArea = cellSize * cellSize;
  const layout = streetLayout(d, p);
  const rand = prng(p.growth.seed * 7919 + 17);

  // ---- land and seeds -----------------------------------------------------------------
  const { penalty, zoned, viewStories, domain, land, passable, naturalLand, why: whyZone } = landform(d, p);
  const whyFloor = new Uint8Array(n);
  // Airports and seaports stay where they are, unless they are moved away.
  const infrastructure = cleanExclusions(d, { ...p, retreat: { flood: 0, fire: 0, nuisance: 0 } }, true).infrastructure;
  for (let i = 0; i < n; i++) if (infrastructure[i]) { whyZone[i] = ZoneWhy.Kept; domain[i] = Domain.Preserve; land[i] = 0; }
  const terrain = terrainScore(d, p, true);
  let seeds = pickSeeds(d, land, terrain, Math.max(1, Math.round(p.growth.seeds)));
  // Seeds placed by hand replace the automatic ones in the seeded models; the seedless models
  // find their own centers. If none of them can be built on, the automatic seeds stay.
  let droppedSeeds = 0;
  const manual = p.growth.manual;
  const model = growthModelOf(p.growth.model);
  if (manual?.length && model !== 'annealing') {
    const r = resolveSeeds(d, groundOf(n, terrain, land, domain, viewStories), manual);
    droppedSeeds = r.dropped;
    if (r.cells.length) seeds = r.cells;
  }

  const greenShare = GREEN_SHARE * p.profile.green;
  // Civic and institutional land (#135) keeps its buildings, residents and jobs: the grown city houses the rest.
  const kept = civicKept(d);
  const baselinePop = sumTodayPop(d) - (kept?.totalPop ?? 0);
  const target = baselinePop + p.targetResidents;
  const jobsTarget = Math.max(0, sumTodayJobs(d) - (kept?.totalJobs ?? 0));

  const stories = new Uint8Array(n);
  const flags = new Uint8Array(n);
  for (let i = 0; i < n; i++) if (isCityCell(f.city[i]) && naturalLand(i)) flags[i] |= FLAG_NATURAL;
  // The best viewpoints become parks before anything is built, as in the other plans.
  placeViewParks(d, p.viewParks, (i) => ((domain[i] === Domain.Vacant && land[i] > 0.02) || (flags[i] & FLAG_NATURAL) !== 0) && !seeds.includes(i), new Uint8Array(n), flags, whyZone);
  for (let i = 0; i < n; i++) if (flags[i] & FLAG_VIEW_PARK) { domain[i] = Domain.Preserve; land[i] = 0; }
  // Buildable (a view corridor that closes a cell entirely leaves it unbuildable), and
  // crossable: protected land within the city limits that is not open water.
  const open = (i: number) => domain[i] === Domain.Vacant && land[i] > 0.02 && viewStories[i] > 0;
  const crossable = (i: number) => isCityCell(f.city[i]) && f.water[i] < 0.6 && !open(i);

  // ---- the site lattice: 2 x 2 cells per site ----------------------------------------------
  const bx = Math.ceil(nx / BLOCK), by = Math.ceil(ny / BLOCK), nb = bx * by;
  const members = (b: number): number[] => {
    const out: number[] = [];
    const c0 = (b % bx) * BLOCK, r0 = Math.floor(b / bx) * BLOCK;
    for (let r = r0; r < Math.min(r0 + BLOCK, ny); r++) for (let c = c0; c < Math.min(c0 + BLOCK, nx); c++) out.push(r * nx + c);
    return out;
  };
  const blockOf = (i: number) => Math.floor(((i / nx) | 0) / BLOCK) * bx + Math.floor((i % nx) / BLOCK);
  const chanceAt = new Float32Array(nb); // 1 - penalty: how readily a site takes growth
  for (let b = 0; b < nb; b++) {
    let o = 0, pen = 0, cross = false;
    for (const i of members(b)) {
      if (open(i)) { o++; pen += penalty[i]; } else if (crossable(i)) cross = true;
    }
    chanceAt[b] = o ? 1 - pen / o : cross ? CROSSING : 0;
  }

  // ---- aggregation ----------------------------------------------------------------------
  const occupied = new Uint8Array(nb);
  const owner = new Int16Array(nb).fill(-1);
  const cameFrom = new Int32Array(nb).fill(-1); // the site each one joined from; -1 for a seed, or a site laid out on its own
  const zone = new Uint8Array(n);
  const base = new Float32Array(n); // floor area at the zone's planned intensity
  const form = new Float32Array(n); // most floor area the zone's built form allows
  const order: number[] = []; // buildable cells, in the order they joined the city
  let sites = 0;
  let seedBlocks = seeds.map(blockOf);
  // Room for residents and for jobs at the planned intensity: growth stops once both fit.
  // Homes take their share of each cell, and jobs any floor the homes leave (`allocate`).
  let resRoom = 0, floorRoom = 0;

  // Overlay (#163): the transit anchor of the corridors between the seeds tilts where sites grow and how dense each block is.
  const cl = p.cluster;
  const clOn = clusterOn(p);
  let clAnchor: Float32Array | null = null, clKey = '';
  const nearSeedShare = new Float32Array(n); // closeness of each cell to its seed (0 to 1)
  const siteA = new Float32Array(nb).fill(NaN);
  const anchorOf = (): Float32Array | null => {
    if (!clOn) return null;
    const key = seeds.join(',');
    if (!clAnchor || key !== clKey) {
      clKey = key;
      const xy = seeds.map((s0) => xyOf(s0, nx, cellSize));
      const corr = transitNetwork(xy.map(([x, y]) => [x, y] as [number, number]));
      const { stops, dStop } = corridorStops(d, corr, layout.detour);
      for (const [x, y] of xy) stops.push(x, y);
      clAnchor = transitAnchor(d, cl, plannedSource(corr, stops, dStop));
      siteA.fill(NaN);
    }
    return clAnchor;
  };
  /** How readily site `b` grows: toward the corridors (clustered), or between them (dispersed); 1 with no pull. */
  const tilt = (b: number): number => {
    const a = anchorOf();
    if (!a) return 1;
    if (Number.isNaN(siteA[b])) {
      let sum = 0;
      const ms = members(b);
      for (const i of ms) sum += a[i];
      siteA[b] = sum / ms.length;
    }
    return Math.exp(2 * cl.pull * cl.transit * (siteA[b] - 0.3));
  };

  const seedless = model === 'annealing';
  /** Join site `b` to the city and zone its buildable cells. Its seed is `from`'s, or
   *  `ownerOf` when given (sites that need not touch the city). */
  const settle = (b: number, from: number, ownerOf = -1) => {
    occupied[b] = 1;
    sites++;
    owner[b] = ownerOf >= 0 ? ownerOf : from < 0 ? seedBlocks.indexOf(b) : owner[from];
    cameFrom[b] = from;
    // The transect steps down with straight-line distance from the seed the site grew from.
    const s0 = seeds[owner[b]];
    const ring = GROWTH_RINGS[owner[b] === 0 ? 0 : 1];
    for (const i of members(b)) {
      if (!open(i)) continue; // part of the city's form (a crossing), but nothing is built
      const dist = Math.hypot((i % nx) - (s0 % nx), ((i / nx) | 0) - ((s0 / nx) | 0)) * cellSize;
      const inRing = ringZone(ring, dist), z = capZone(inRing, penalty[i], zoned[i]);
      zone[i] = z;
      whyZone[i] = zoneWhy(inRing, inRing, z);
      const std = ZONE_STANDARDS[z];
      let st = Math.min(std.stories, p.maxStories);
      if (viewStories[i] < st) { st = viewStories[i]; flags[i] |= FLAG_VIEW_CAPPED; }
      stories[i] = Math.max(1, st);
      const civicLand = seeds.includes(i) ? CIVIC_GREEN / cellArea : 0;
      const net = clamp01(1 - layout.shares[z] - greenShare - civicLand);
      base[i] = PLANNED_FAR[z] * p.profile.intensity * land[i] * cellArea;
      nearSeedShare[i] = clamp01(1 - dist / SEED_SPACING);
      form[i] = stories[i] * std.coverage * net * land[i] * cellArea;
      order.push(i);
      const room = Math.min(base[i], form[i]); // the height limit or a view can hold a block below its planned intensity
      resRoom += (room * RES_SHARE[z]) / PER_RESIDENT;
      floorRoom += room;
    }
  };
  const autoSeeds = seeds, autoBlocks = seedBlocks;
  const start = () => { if (!seedless) for (const b of new Set(seedBlocks)) settle(b, -1); };
  /** Back to bare land, to lay the city out again. */
  const restart = () => {
    occupied.fill(0); owner.fill(-1); cameFrom.fill(-1); zone.fill(0); base.fill(0); form.fill(0); stories.fill(0);
    for (let i = 0; i < n; i++) flags[i] &= ~FLAG_VIEW_CAPPED;
    order.length = sites = 0; resRoom = floorRoom = 0;
    seeds = autoSeeds; seedBlocks = autoBlocks;
    start();
  };
  start();

  // Everyone fits once homes and all floor both have the room they need. A clustering pull that costs room raises what growth aims for.
  const floorNeeded = target * PER_RESIDENT + jobsTarget * HOUSING.m2PerJob;
  let resGoal = target, floorGoal = floorNeeded;
  const done = () => resRoom >= resGoal && floorRoom >= floorGoal;

  /** An occupied neighbor of site `b` (8-neighborhood), or -1. */
  const neighborOf = (b: number) => {
    const col = b % bx, row = (b / bx) | 0;
    for (let dy = -1; dy <= 1; dy++)
      for (let dx = -1; dx <= 1; dx++) {
        const c = col + dx, r = row + dy;
        if ((dx || dy) && c >= 0 && r >= 0 && c < bx && r < by && occupied[r * bx + c]) return r * bx + c;
      }
    return -1;
  };

  const stick = clamp01(p.growth.stick ?? GROWTH_DEFAULTS.stick);
  const directedness = clamp01(p.growth.directedness ?? GROWTH_DEFAULTS.directedness);
  // Overlay (#163): with no transit anchor, a pull makes growth compact (less branching toward the open edge: lower stick and
  // directedness), a push makes it branch out.
  const stickE = clOn ? clamp01(stick - 0.5 * cl.pull * (1 - cl.transit)) : stick;
  const dirE = clOn ? clamp01(directedness - 0.5 * cl.pull * (1 - cl.transit)) : directedness;

  /**
   * Directed aggregation. Relax Laplace's equation around the city (0 on it, 1 at the edge of
   * the region; successive over-relaxation, warm-started), then add a batch of edge sites, each
   * drawn with weight chance x ((1 - stick) + stick x (phi / phiMax)^eta), where eta =
   * `ETA_MAX` x directedness (Efraimidis-Spirakis sampling without replacement). Batches grow
   * with the city (about 2% of it), so the potential is re-solved some 200-400 times.
   */
  function aggregation(): void {
    const eta = ETA_MAX * dirE;
    const phi = new Float32Array(nb).fill(1);
    for (let b = 0; b < nb; b++) if (occupied[b]) phi[b] = 0;
    const relax = (sweeps: number) => {
      const w = 1.85;
      for (let s = 0; s < sweeps; s++)
        for (let r = 1; r < by - 1; r++)
          for (let c = 1; c < bx - 1; c++) {
            const b = r * bx + c;
            if (occupied[b]) continue;
            const avg = 0.25 * (phi[b - 1] + phi[b + 1] + phi[b - bx] + phi[b + bx]);
            phi[b] += w * (avg - phi[b]);
          }
    };
    relax(120);
    while (!done()) {
      const edge: number[] = [];
      let top = 1e-9;
      for (let b = 0; b < nb; b++) {
        if (occupied[b] || chanceAt[b] <= 0 || neighborOf(b) < 0) continue;
        edge.push(b);
        if (phi[b] > top) top = phi[b];
      }
      if (!edge.length) break; // no land left that touches the city
      const keys: [number, number][] = edge.map((b) => {
        const reach = (Math.max(phi[b], 1e-9) / top) ** eta;
        const wgt = chanceAt[b] * (1 - stickE + stickE * reach) * tilt(b);
        return [Math.log(Math.max(rand(), 1e-300)) / wgt, b]; // larger is likelier
      });
      keys.sort((a, b) => b[0] - a[0]);
      const batch = Math.max(1, Math.ceil(sites * 0.02));
      for (let k = 0; k < Math.min(batch, keys.length) && !done(); k++) {
        const b = keys[k][1];
        const from = neighborOf(b);
        if (from < 0) continue;
        settle(b, from);
        phi[b] = 0;
      }
      relax(6);
    }
  }

  const buildable = (b: number) => chanceAt[b] > CROSSING;
  const colOf = (b: number) => b % bx, rowOf = (b: number) => (b / bx) | 0;
  const siteDist = (a: number, b: number) => Math.hypot(colOf(a) - colOf(b), rowOf(a) - rowOf(b));
  /** The seed nearest a place on the lattice, and the distance to it in sites. The core reaches farther than the towns. */
  const nearestSeed = (col: number, row: number): [distance: number, seed: number] => {
    let k = 0, bd = Infinity;
    seedBlocks.forEach((s0, j) => {
      const dd = Math.hypot(col - colOf(s0), row - rowOf(s0)) * (j === 0 ? 1 : TOWN_DISTANCE);
      if (dd < bd) { bd = dd; k = j; }
    });
    return [bd, k];
  };
  /** Settles the chosen sites, each with its nearest seed and nearest first, so the centers fill before the edges. */
  const settleNearest = (chosen: number[]) => {
    const keyed = chosen.map((b) => [...nearestSeed(colOf(b), rowOf(b)), b] as const);
    keyed.sort((a, b) => a[0] - b[0] || a[2] - b[2]);
    for (const [, k, b] of keyed) {
      if (done()) break;
      settle(b, -1, k);
    }
  };
  /** A first guess at the sites a city laid out in one go needs: enough, at general-urban (T4) intensity, for everyone and all jobs. */
  const sitesNeeded = (): number => {
    let room = 0, count = 0;
    for (let b = 0; b < nb; b++) {
      if (!buildable(b)) continue;
      count++;
      for (const i of members(b))
        if (open(i)) room += PLANNED_FAR[Zone.T4] * p.profile.intensity * land[i] * cellArea;
    }
    return count ? Math.min(count, Math.ceil(((target * PER_RESIDENT + jobsTarget * HOUSING.m2PerJob) * count) / Math.max(room, 1))) : 0;
  };
  /** Lays the city out at a number of sites, and again at the number it turned out to need, until the pattern is built nearly whole. */
  const buildableSites = chanceAt.reduce((k, v) => k + (v > CROSSING ? 1 : 0), 0);
  const layOut = (model: (sites: number) => void) => {
    let M = sitesNeeded();
    for (let k = 0; M > 0; k++) {
      model(M);
      // A city that takes all the land there is has no pattern left to fit.
      if (k >= REFITS || Math.abs(sites - M) <= REFIT_WITHIN * M || sites >= buildableSites) return;
      M = sites;
      restart();
    }
  };

  /** Grow the city outward from its edge, best land first, until everyone fits (or nothing
   *  left touches it). */
  const extend = (priority: ArrayLike<number> = chanceAt) => {
    while (!done()) {
      const front: number[] = [];
      for (let b = 0; b < nb; b++) if (!occupied[b] && chanceAt[b] > 0 && neighborOf(b) >= 0) front.push(b);
      if (!front.length) return;
      front.sort((a, b) => priority[b] * tilt(b) - priority[a] * tilt(a) || a - b);
      const batch = Math.max(1, Math.ceil(front.length * 0.25));
      for (let k = 0; k < batch && !done(); k++) settle(front[k], neighborOf(front[k]));
    }
  };

  /**
   * Seedless models: turn the sites a model chose into the city. Its biggest pieces become the
   * seeds (the largest is the core); each site belongs to its piece's seed, or the nearest one.
   * Sites settle nearest their seed first, so the centers fill before the edges, then the city
   * grows from its edge if it still needs room.
   */
  const realize = (chosen: number[], priority: ArrayLike<number> = chanceAt) => {
    const mark = new Int32Array(nb).fill(-1);
    for (const b of chosen) mark[b] = -2;
    const pieces: number[][] = [];
    for (const b0 of chosen) {
      if (mark[b0] !== -2) continue;
      const piece = [b0];
      mark[b0] = 0;
      for (let q = 0; q < piece.length; q++) {
        const b = piece[q], c = colOf(b), r = rowOf(b);
        for (let dy = -1; dy <= 1; dy++)
          for (let dx = -1; dx <= 1; dx++) {
            const cc = c + dx, rr = r + dy;
            if (cc < 0 || rr < 0 || cc >= bx || rr >= by) continue;
            const j = rr * bx + cc;
            if (mark[j] === -2) { mark[j] = 0; piece.push(j); }
          }
      }
      pieces.push(piece);
    }
    pieces.sort((a, b) => b.length - a.length || a[0] - b[0]);
    // Seeds: the middle of each piece of 3 or more sites, biggest first (the largest is the
    // core); then, while there is room for more, the chosen site farthest from every seed, if
    // it is at least the seed spacing away (towns along a long stripe or a sprawling piece).
    const middle = (pc: number[]) => {
      const mc = pc.reduce((a, b) => a + colOf(b), 0) / pc.length, mr = pc.reduce((a, b) => a + rowOf(b), 0) / pc.length;
      let best = pc[0], bd = Infinity;
      for (const b of pc) {
        const dd = Math.hypot(colOf(b) - mc, rowOf(b) - mr);
        if (dd < bd) { bd = dd; best = b; }
      }
      return best;
    };
    const found = pieces.filter((pc) => pc.length >= 3).slice(0, MAX_FOUND).map(middle);
    if (!found.length && chosen.length) found.push(chosen[0]);
    const spacing = SEED_SPACING / (cellSize * BLOCK);
    while (found.length && found.length < MAX_FOUND) {
      let far = -1, fd = 0;
      for (const b of chosen) {
        let dd = Infinity;
        for (const s0 of found) dd = Math.min(dd, siteDist(b, s0));
        if (dd > fd) { fd = dd; far = b; }
      }
      if (far < 0 || fd < spacing) break;
      found.push(far);
    }
    if (found.length) {
      // Each seed: the buildable cell with the most land on its site.
      seeds = found.map((b) => {
        let cell = members(b)[0];
        for (const i of members(b)) if (open(i) && (!open(cell) || land[i] > land[cell])) cell = i;
        return cell;
      });
      seedBlocks = seeds.map(blockOf);
    }
    settleNearest(chosen);
    extend(priority);
  };

  /** Simulated annealing of a lattice gas at a fixed number of built sites (Kawasaki moves). */
  function annealing(M: number): void {
    const cand: number[] = [];
    for (let b = 0; b < nb; b++) if (buildable(b)) cand.push(b);
    const J = Math.max(0, p.growth.coupling ?? 1), T = Math.max(0.02, p.growth.temperature ?? 0.3);
    const field = (b: number) => 2 * (1 - chanceAt[b]); // the penalty, as an energy per built site
    const s = new Uint8Array(nb);
    const occ: number[] = [], emp: number[] = [];
    for (let k = cand.length - 1; k > 0; k--) { const j = (rand() * (k + 1)) | 0; [cand[k], cand[j]] = [cand[j], cand[k]]; }
    cand.forEach((b, k) => {
      if (k < M) { s[b] = 1; occ.push(b); } else emp.push(b);
    });
    const bonds = (b: number) => {
      const col = colOf(b), row = rowOf(b);
      return (col > 0 ? s[b - 1] : 0) + (col < bx - 1 ? s[b + 1] : 0) + (row > 0 ? s[b - bx] : 0) + (row < by - 1 ? s[b + bx] : 0);
    };
    const touching = (a: number, b: number) => Math.abs(a - b) === bx || (Math.abs(a - b) === 1 && rowOf(a) === rowOf(b));
    if (emp.length) for (let sw = 0; sw < SWEEPS; sw++) {
      // Cool from well above the ordering temperature down to T.
      const temp = T + 1.5 * J * (1 - sw / (SWEEPS - 1));
      for (let m = 0; m < occ.length; m++) {
        const ki = (rand() * occ.length) | 0, kj = (rand() * emp.length) | 0;
        const i = occ[ki], j = emp[kj];
        const dE = J * bonds(i) - J * (bonds(j) - (touching(i, j) ? 1 : 0)) + field(j) - field(i);
        if (dE > 0 && rand() >= Math.exp(-dE / temp)) continue;
        s[i] = 0; s[j] = 1;
        occ[ki] = j; emp[kj] = i;
      }
    }
    realize([...occ]);
  }

  /**
   * Gravity attraction with spring repulsion: a force-directed layout of development parcels.
   * The sites the city needs are carried by at most `PARTICLES` parcels, each a clump of the
   * same number of sites. Every parcel is pulled toward the seeds and the other parcels by
   * gravity (mass over distance squared, softened at the clump's own size; a seed's mass is its
   * share of everything to be built, the core's counting double), and parcels closer than the
   * spring's rest length push apart. Land the penalties spoil pushes parcels toward better
   * ground. The positions relax by damped steps (`ITERATIONS`, cooling) from a seeded random
   * start around the seeds. Each parcel then settles on its sites, the nearest buildable ones
   * to its position weighted by the site's penalty, centers first.
   */
  function gravity(M: number): void {
    if (!seedBlocks.length) return;
    const gStr = clamp01(p.growth.gravity ?? GROWTH_DEFAULTS.gravity), kStr = clamp01(p.growth.spring ?? GROWTH_DEFAULTS.spring);
    const P = Math.min(PARTICLES, M);
    const per = M / P; // sites carried by each parcel
    const foot = Math.sqrt(per); // a parcel's side, in sites
    const rest = (1 + REST * kStr) * foot; // the spring's rest length: one parcel side when soft
    const R0 = Math.sqrt(M / Math.PI); // radius of the city if packed solid
    const weights = seedBlocks.map((_, k) => (k === 0 ? 2 : 1));
    const wTotal = weights.reduce((a, b) => a + b, 0);
    const sx = seedBlocks.map(colOf), sy = seedBlocks.map(rowOf);
    const sm = weights.map((v) => (SEED_MASS * P * v) / wTotal); // seed masses, in parcel masses
    const gain = (GRAVITY_GAIN * R0 ** 3 * gStr) / P; // gravitational constant: pull of a parcel's mass at R0
    const eps2 = foot * foot;
    const px = new Float64Array(P), py = new Float64Array(P);
    const gauss = () => Math.sqrt(-2 * Math.log(Math.max(rand(), 1e-12))) * Math.cos(2 * Math.PI * rand());
    for (let i = 0; i < P; i++) {
      let u = rand() * wTotal, k = 0;
      while (k < weights.length - 1 && u >= weights[k]) u -= weights[k++];
      px[i] = Math.min(bx - 1.5, Math.max(0.5, sx[k] + 0.9 * R0 * gauss()));
      py[i] = Math.min(by - 1.5, Math.max(0.5, sy[k] + 0.9 * R0 * gauss()));
    }
    const chanceNear = (x: number, y: number) => {
      const c = Math.min(bx - 1, Math.max(0, Math.round(x))), r = Math.min(by - 1, Math.max(0, Math.round(y)));
      return chanceAt[r * bx + c];
    };
    const kSpring = 0.05 + 0.95 * kStr;
    const fx = new Float64Array(P), fy = new Float64Array(P);
    for (let it = 0; it < ITERATIONS; it++) {
      const cool = 1 - (0.9 * it) / ITERATIONS;
      fx.fill(0);
      fy.fill(0);
      for (let i = 0; i < P; i++) {
        let ax = 0, ay = 0;
        for (let k = 0; k < sx.length; k++) {
          const dx = sx[k] - px[i], dy = sy[k] - py[i], r2 = dx * dx + dy * dy + eps2;
          const g = (gain * sm[k]) / (r2 * Math.sqrt(r2));
          ax += g * dx;
          ay += g * dy;
        }
        for (let j = 0; j < P; j++) {
          if (j === i) continue;
          const dx = px[j] - px[i], dy = py[j] - py[i], r2 = dx * dx + dy * dy;
          const r = Math.sqrt(r2);
          const g = gain / ((r2 + eps2) * Math.sqrt(r2 + eps2));
          ax += g * dx;
          ay += g * dy;
          if (r < rest) {
            // Coincident parcels part along a fixed, arbitrary direction.
            const push = (0.25 * kSpring * (rest - r)) / (r || 1);
            ax -= r ? push * dx : 0.25 * kSpring * rest * (i < j ? 1 : -1);
            ay -= push * dy;
          }
        }
        // Toward better ground: the slope of the settling chance.
        ax += 0.25 * foot * (chanceNear(px[i] + 1, py[i]) - chanceNear(px[i] - 1, py[i]));
        ay += 0.25 * foot * (chanceNear(px[i], py[i] + 1) - chanceNear(px[i], py[i] - 1));
        fx[i] = ax;
        fy[i] = ay;
      }
      for (let i = 0; i < P; i++) {
        const m = Math.hypot(fx[i], fy[i]), lim = foot * cool;
        const sc = m > lim ? lim / m : cool;
        px[i] = Math.min(bx - 1.5, Math.max(0.5, px[i] + fx[i] * sc));
        py[i] = Math.min(by - 1.5, Math.max(0.5, py[i] + fy[i] * sc));
      }
    }
    // Settle: parcels nearest a seed first, each taking its share of the nearest free, buildable sites.
    const ranked = Array.from({ length: P }, (_, i) => i).sort((a, b) => nearestSeed(px[a], py[a])[0] - nearestSeed(px[b], py[b])[0] || a - b);
    const claimed = Uint8Array.from(occupied);
    const chosen: number[] = [];
    ranked.forEach((i, q) => {
      const want = Math.round((q + 1) * per) - Math.round(q * per);
      const cx0 = Math.round(px[i]), cy0 = Math.round(py[i]);
      let R = Math.ceil(foot) + 1;
      let found: [number, number][] = [];
      for (;;) {
        found = [];
        for (let r = Math.max(0, cy0 - R); r <= Math.min(by - 1, cy0 + R); r++)
          for (let c = Math.max(0, cx0 - R); c <= Math.min(bx - 1, cx0 + R); c++) {
            const b = r * bx + c;
            if (claimed[b] || !buildable(b)) continue;
            found.push([Math.hypot(c - px[i], r - py[i]) * (1 + 2 * (1 - chanceAt[b])) + 0.5 * foot * rand(), b]);
          }
        if (found.length >= want || R >= Math.max(bx, by)) break;
        R *= 2;
      }
      found.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
      for (let k = 0; k < Math.min(want, found.length); k++) { claimed[found[k][1]] = 1; chosen.push(found[k][1]); }
    });
    settleNearest(chosen);
    extend();
  }

  if (model === 'annealing') layOut(annealing);
  else if (model === 'gravity') layOut(gravity);
  else aggregation();
  // Overlay (#163): the pull moves density among the blocks of the city that grew. They keep their room for homes, but can lose room
  // for workplaces (#205). The city then grows on by what is missing, and its density is moved again, until everyone fits or no land is left.
  const anchored = anchorOf();
  if (anchored) {
    const planned = base.slice();
    for (let grew = true; ;) {
      reshapePlanned(cl, base, form, order, anchored, nearSeedShare, (i) => RES_SHARE[zone[i]]);
      let homes = 0, floor = 0;
      for (const i of order) {
        const room = Math.min(base[i], form[i]);
        homes += (room * RES_SHARE[zone[i]]) / PER_RESIDENT;
        floor += room;
      }
      if (!grew || (homes >= target && floor >= floorNeeded)) break;
      resGoal = Math.max(resGoal, resRoom + target - homes);
      floorGoal = Math.max(floorGoal, floorRoom + floorNeeded - floor);
      const before = sites;
      base.set(planned);
      if (model === 'aggregation') aggregation();
      else extend();
      planned.set(base);
      grew = sites > before;
    }
  }

  // ---- homes and workplaces, in the order the city grew --------------------------------
  // Homes go in the order the city grew, each cell mixed use at its zone's planned intensity.
  // Then the rest of today's jobs, up to the same planned intensity as on the clean slate: offices close to a seed (T4-T6), busiest
  // zones first, then employment districts on the land left over, nearest the first seeds.
  // If the land growth could reach ran out first, intensify in steps, as the clean slate
  // does: near the seeds first (T4-T6), then the suburban edge (T3).
  const newFloor = new Float32Array(n);
  const residents = new Float32Array(n);
  let placed = 0, jobs = 0;
  const offices = order.filter((i) => zone[i] >= Zone.T4).sort((a, b) => zone[b] - zone[a]);
  const allocate = (boost: { hi: number; lo: number }) => {
    placed = 0;
    jobs = 0;
    newFloor.fill(0);
    residents.fill(0);
    const planned = (i: number) => Math.min(base[i] * (zone[i] >= Zone.T4 ? boost.hi : boost.lo), form[i]);
    const addJobs = (i: number, room: number) => {
      const add = Math.max(0, Math.min(room, (jobsTarget - jobs) * HOUSING.m2PerJob));
      newFloor[i] += add;
      jobs += add / HOUSING.m2PerJob;
    };
    for (const i of order) {
      if (placed >= target) break;
      const floor = planned(i);
      const take = Math.min((floor * RES_SHARE[zone[i]]) / PER_RESIDENT, target - placed);
      residents[i] = take;
      placed += take;
      newFloor[i] = take * PER_RESIDENT;
      addJobs(i, floor - newFloor[i]);
    }
    for (const i of offices) if (newFloor[i] > 0 && jobs < jobsTarget) addJobs(i, planned(i) - newFloor[i]);
    for (const i of order) if (!newFloor[i] && jobs < jobsTarget) addJobs(i, planned(i));
  };
  let boost = BOOSTS[0];
  for (const bst of BOOSTS) {
    boost = bst;
    allocate(bst);
    if (placed >= target - 0.5 && jobs >= jobsTarget - 0.5) break;
  }
  for (let i = 0; i < n; i++) if (domain[i] !== Domain.Outside) {
    whyFloor[i] = domain[i] === Domain.Preserve ? FloorWhy.Zone : land[i] <= 0.02 ? FloorWhy.NoLand : !(viewStories[i] > 0) ? FloorWhy.ViewClosed : FloorWhy.NotNeeded;
  }
  for (const i of order) {
    const most = ZONE_STANDARDS[zone[i]].stories, full = base[i] * (zone[i] >= Zone.T4 ? boost.hi : boost.lo);
    whyFloor[i] = usedRoom(newFloor[i], Math.min(full, form[i]), false)
      || (full <= form[i] ? FloorWhy.Intensity : viewStories[i] < Math.min(most, p.maxStories) ? FloorWhy.View : p.maxStories < most ? FloorWhy.Height : FloorWhy.Form);
  }
  // Overlay (issue #128), Step 5b: right-sizing moves the grown city's thinnest cells into its denser ones.
  const rightsize = p.rightsize?.on
    ? rightSizeGrown(d, p, domain, { residents, newFloor, form, zone, perResident: PER_RESIDENT, resShare: (z) => RES_SHARE[z], streetShare: layout.shares })
    : undefined;

  // ---- the city's form: the sites it builds on, and the open ones that link them to their seed --------
  // A city that runs short of land joins every park and creek it can cross on the way; those that lead nowhere are not part of it.
  const formed = new Uint8Array(nb);
  let formSites = 0;
  for (let i = 0; i < n; i++) {
    if (newFloor[i] <= 0) continue;
    for (let b = blockOf(i); b >= 0 && !formed[b]; b = cameFrom[b]) { formed[b] = 1; formSites++; }
  }
  // Its separate pieces (8-connected sites).
  let clusters = 0, largest = 0;
  {
    const seen = new Uint8Array(nb);
    for (let b0 = 0; b0 < nb; b0++) {
      if (!formed[b0] || seen[b0]) continue;
      clusters++;
      const stack = [b0];
      seen[b0] = 1;
      let size = 0;
      while (stack.length) {
        const b = stack.pop()!;
        size++;
        const c = b % bx, r = (b / bx) | 0;
        for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
          const cc = c + dx, rr = r + dy;
          if (cc < 0 || rr < 0 || cc >= bx || rr >= by) continue;
          const j = rr * bx + cc;
          if (formed[j] && !seen[j]) { seen[j] = 1; stack.push(j); }
        }
      }
      largest = Math.max(largest, size);
    }
  }

  // ---- zoning, massing, centers -----------------------------------------------------------
  for (let i = 0; i < n; i++) {
    if (domain[i] === Domain.Outside || newFloor[i] > 0) continue;
    zone[i] = domain[i] === Domain.Preserve ? Zone.T1 : Zone.T2; // greenbelt
    if (zone[i] === Zone.T2) whyZone[i] = ZoneWhy.Unbuilt;
    if (rightsize?.tier[i] === RS_TIER.transform) whyFloor[i] = FloorWhy.Transform;
  }
  const { height, streets, network, streetStats } = massing(d, zone, land, newFloor, stories, layout);
  const scratch = new Float32Array(n);
  const centerDist = new Uint16Array(seeds.length * n);
  const row = new Uint16Array(n);
  seeds.forEach((s, k) => {
    gridDistances(passable, nx, ny, cellSize, s, row, scratch, layout.detour);
    centerDist.set(row, k * n);
  });
  const centers: ChosenCenter[] = seeds.map((s, k) => {
    const [x, y] = xyOf(s, nx, cellSize);
    return {
      id: `g${s}`, index: k, name: k === 0 ? 'Core seed' : `Town seed ${k}`, tier: k === 0 ? 'core' : 'town', x, y,
      duPerAcre: densityNear(centerDist, k, n, (i) => isCityCell(f.city[i]), newCityHomes(residents, kept), (i) => cellArea * f.city[i] * developedShareNew(f, i, p, { newFloor, kept, infrastructure })), duPerAcreBefore: 0,
    };
  });
  const corridors = transitNetwork(centers.map((c) => [c.x, c.y] as [number, number]));
  const { stops, dStop } = corridorStops(d, corridors, layout.detour);

  // Near a seed by the same measure as the zones: straight-line distance.
  const nearSeed = (i: number) => seeds.some((s, k) => Math.hypot((i % nx) - (s % nx), Math.floor(i / nx) - Math.floor(s / nx)) * cellSize <= GROWTH_RINGS[k === 0 ? 0 : 1].t5);
  const sector = sectors(d, p, { domain, zone, newFloor, nearMain: nearSeed, infrastructure });
  const suitability = new Float32Array(n);
  for (let i = 0; i < n; i++) if (domain[i] !== Domain.Outside && open(i)) suitability[i] = 1 - penalty[i];

  const clusterOut = clusterStats({ d, newFloor, homes: residents, src: plannedSource(corridors, stops, dStop) });
  const { metrics: proposed, cover: landCover } = newCityMetrics(d, p, {
    residents, newFloor, zone, stories, height, civic: new Set(seeds), dist: centerDist, centers, dStop, shares: layout.shares, kept, infrastructure,
  });
  proposed.transitSupportiveCenters = centers.filter((c) => supportsTransit(c.duPerAcre)).length;
  let builtHa = 0;
  for (let i = 0; i < n; i++) if (newFloor[i] > 0) builtHa += (cellArea * f.city[i]) / 10_000;
  const fit = populationFit(placed, baselinePop, kept?.totalPop ?? 0, p.targetResidents);
  return {
    plan: 'growth', cluster: clusterOut, streets, network, streetStats, corridors, stops,
    zone, sector, domain, penalty, suitability, newFloor, homeFloor: residents.map((v) => v * PER_RESIDENT), landCover, ...standing(d, newFloor, height, kept), stories, residents: withKept(residents, kept), flags, why: { zone: whyZone, floor: whyFloor },
    centers, centerDist, siting: terrain, baseline: todayMetrics(d, p), proposed,
    placedResidents: fit.placedResidents, shortfall: fit.shortfall, ...noMoves(n),
    growth: {
      model, fractalDim: fractalDimension(formed, bx), cells: formSites * BLOCK * BLOCK, builtHa, reached: sites * BLOCK * BLOCK,
      intensity: boost, droppedSeeds, jobsShortfall: Math.max(0, jobsTarget - jobs),
      displaced: fit.displaced, todayResidents: fit.todayResidents,
      clusters, largestShare: formSites ? largest / formSites : 0,
    },
    ...(rightsize ? { rightsize } : {}),
    ms: performance.now() - t0,
  };
}
