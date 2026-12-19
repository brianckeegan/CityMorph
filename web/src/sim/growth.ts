/**
 * Growth by a low-parameter growth model (issues #25, #26): a counterpoint to the two designed
 * plans. Like the clean slate it ignores every built feature and houses today's residents,
 * today's jobs and the growth target on the same land, under the same Step 2 penalties. But
 * no one lays it out: random walkers wander in from beyond the city and settle where they
 * first touch it (T. A. Witten & L. M. Sander, Phys. Rev. Lett. 47:1400, 1981; for cities,
 * M. Batty & P. Longley, *Fractal Cities*, 1994).
 *
 *  - Seeds: a core on the best central ground (as the clean slate picks it) and town seeds
 *    on the next-best flat, clear ground at least 2.4 km apart.
 *  - Walkers are released on a circle around the city and random-walk on a 200 m lattice
 *    (2 x 2 cells), taking long jumps through empty country (as far as the distance to the
 *    city allows, so the walk is unchanged where it matters). A walker next to the city
 *    settles on its site with probability `stick x (1 - penalty)`. Water, the floodway,
 *    prominences and land more than 60% penalized take none; protected land within the city
 *    limits can join, rarely, as an unbuilt crossing, so growth can reach the far side.
 *  - Once walkers from outside no longer get through (the city has reached its limits and
 *    its branches screen the land between them), newcomers start on the remaining open land
 *    instead: infill.
 *  - Each built cell is zoned by its distance from its seed (T6 near the core down to T3) and
 *    built, mixed use, at the clean slate's planned intensity for that zone, in the order the
 *    city grew, until everyone and today's jobs are housed. If the land runs out first,
 *    intensity rises in steps, as on the clean slate.
 *
 * A low sticking probability lets walkers slip into the fjords between branches: compact,
 * filled-in growth (Eden-like). At 1 they settle on first contact: thin, branching fingers.
 * The random seed makes each set of settings grow the same city every time.
 *
 * Two other models grow the same way, site by site from the same seeds, and are zoned and
 * built the same way:
 *
 *  - Dielectric breakdown (L. Niemeyer, L. Pietronero & H. J. Wiesmann, Phys. Rev. Lett.
 *    52:1033, 1984; for cities, M. Batty, Environment and Planning A 23:511, 1991). Solve
 *    Laplace's equation around the city (0 on it, 1 at the edge of the region); a site on its
 *    edge joins with probability proportional to `phi^eta x (1 - penalty)`. eta = 0 is Eden
 *    growth (compact blobs), eta = 1 is statistically DLA, and larger eta grows ever
 *    straighter fingers: one exponent spans the family.
 *  - Correlated percolation (H. A. Makse, S. Havlin & H. E. Stanley, Nature 377:608, 1995).
 *    A random field with power-law correlations (exponent alpha: lower is smoother, with
 *    larger patches) is laid over a density that falls off exponentially from the seeds
 *    (length lambda). Sites are occupied where the field beats the falling density, best
 *    first, until everyone is housed: a dense core, satellite towns and a ragged edge. Its
 *    sites need not touch.
 */

import {
  type CellData, type ChosenCenter, type Params, type SimResult, Domain, FLAG_NATURAL, FLAG_VIEW_CAPPED, Sector, Zone,
} from '../types';
import {
  BOOSTS, CIVIC_GREEN, PLANNED_FAR, RES_SHARE, STREET_SHARE, cleanMetrics, corridorStops, gridDistances, landform, massing,
  sumJobs, sumPop, todayMetrics, transitNetwork, xyOf,
} from './cleanSlate';
import { ACRE, HOUSING, ZONE_STANDARDS } from './model';
import { terrainScore } from './siting';

/** Least spacing (m) between seeds: the regional core spacing of Step 3. */
export const SEED_SPACING = 2400;
/** Transect rings (m from the seed) for the core seed and the town seeds: wider than Step 3's
 *  walk sheds, since a grown city has no lattice of neighborhood centers to share them. */
export const GROWTH_RINGS = [{ t6: 400, t5: 1000, t4: 2400 }, { t6: 0, t5: 600, t4: 1600 }];
/** Lattice spacing for the walk, in cells (200 m). */
export const BLOCK = 2;
/** Distance field cap (lattice sites): walkers this far from the city jump this far. */
const CAP = 12;
/** Walkers in a row from outside that may fail to settle before growth turns to infill. */
const STALL = 200;
/** Walkers in a row on open land that may fail to settle before growth gives up (no land is
 *  left that walkers can reach). */
const GIVE_UP = 1000;
/** Steps a walker may take before it is dropped (it is circling land it cannot settle). */
const MAX_STEPS = 2000;
/**
 * Chance, relative to settling, that a walker next to the city on protected land (a park,
 * a creek setback, a steep bank) joins it as an unbuilt crossing, the way streets cross a
 * greenway. Without it the city could never reach land on the far side. Water and land
 * outside the city limits are never crossed.
 */
export const CROSSING = 0.15;

const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v);

/** In-place radix-2 complex FFT of length 2^k (inverse when `inv`; unscaled). */
export function fft(re: Float64Array, im: Float64Array, inv = false): void {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      [re[i], re[j]] = [re[j], re[i]];
      [im[i], im[j]] = [im[j], im[i]];
    }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = ((inv ? 2 : -2) * Math.PI) / len;
    const wr = Math.cos(ang), wi = Math.sin(ang);
    for (let i = 0; i < n; i += len) {
      let cr = 1, ci = 0;
      for (let k = 0; k < len / 2; k++) {
        const a = i + k, b = a + len / 2;
        const tr = re[b] * cr - im[b] * ci, ti = re[b] * ci + im[b] * cr;
        re[b] = re[a] - tr; im[b] = im[a] - ti;
        re[a] += tr; im[a] += ti;
        const t = cr * wr - ci * wi;
        ci = cr * wi + ci * wr;
        cr = t;
      }
    }
  }
}

/**
 * A Gaussian random field on a w x h lattice whose correlations fall off as r^-alpha (power
 * spectrum k^(alpha - 2) in two dimensions), by filtering white noise in Fourier space.
 * Returned with zero mean and unit variance.
 */
export function correlatedField(w: number, h: number, alpha: number, rand: () => number): Float64Array {
  let P = 1;
  while (P < Math.max(w, h)) P <<= 1;
  const re = new Float64Array(P * P), im = new Float64Array(P * P);
  for (let i = 0; i < P * P; i++) {
    // Box-Muller
    const u = Math.max(rand(), 1e-12), v = rand();
    re[i] = Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
  }
  const row = (inv: boolean) => {
    const r = new Float64Array(P), m = new Float64Array(P);
    for (let y = 0; y < P; y++) {
      r.set(re.subarray(y * P, y * P + P)); m.set(im.subarray(y * P, y * P + P));
      fft(r, m, inv);
      re.set(r, y * P); im.set(m, y * P);
    }
    for (let x = 0; x < P; x++) {
      for (let y = 0; y < P; y++) { r[y] = re[y * P + x]; m[y] = im[y * P + x]; }
      fft(r, m, inv);
      for (let y = 0; y < P; y++) { re[y * P + x] = r[y]; im[y * P + x] = m[y]; }
    }
  };
  row(false);
  for (let y = 0; y < P; y++)
    for (let x = 0; x < P; x++) {
      const kx = x <= P / 2 ? x : x - P, ky = y <= P / 2 ? y : y - P;
      const k = Math.hypot(kx, ky);
      const amp = k > 0 ? k ** ((alpha - 2) / 2) : 0;
      re[y * P + x] *= amp;
      im[y * P + x] *= amp;
    }
  row(true);
  const out = new Float64Array(w * h);
  let mean = 0;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { out[y * w + x] = re[y * P + x]; mean += re[y * P + x]; }
  mean /= w * h;
  let v = 0;
  for (let i = 0; i < out.length; i++) { out[i] -= mean; v += out[i] * out[i]; }
  const sd = Math.sqrt(v / out.length) || 1;
  for (let i = 0; i < out.length; i++) out[i] /= sd;
  return out;
}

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
  let sx = 0, sy = 0, sw = 0;
  for (let i = 0; i < d.n; i++)
    if (land[i] > 0) {
      sx += ((i % nx) + 0.5) * land[i];
      sy += (Math.floor(i / nx) + 0.5) * land[i];
      sw += land[i];
    }
  const gx = sw ? sx / sw : nx / 2, gy = sw ? sy / sw : ny / 2;
  const seeds: number[] = [];
  // The core as the clean slate picks it: near the middle of the buildable land; then the
  // town seeds, ever farther out, so they spread across the region.
  const reach = [6000, 15_000];
  while (seeds.length < count) {
    const r = reach[seeds.length ? 1 : 0];
    let best = -1, bs = 0;
    for (let i = 0; i < d.n; i++) {
      if (terrain[i] <= 0.05 || land[i] <= 0.3) continue;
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
  const rand = prng(p.growth.seed * 7919 + 17);

  // ---- land and seeds -----------------------------------------------------------------
  const { penalty, viewStories, domain, land, passable, naturalLand } = landform(d, p);
  const terrain = terrainScore(d, p, true);
  const seeds = pickSeeds(d, land, terrain, Math.max(1, Math.round(p.growth.seeds)));

  const greenShare = 0.06 * p.profile.green;
  const baselinePop = sumPop(d);
  const target = baselinePop + p.targetResidents;
  const jobsTarget = sumJobs(d);
  const perResident = HOUSING.unitSize / HOUSING.householdSize;

  const stories = new Uint8Array(n);
  const flags = new Uint8Array(n);
  for (let i = 0; i < n; i++) if (f.city[i] >= 0.5 && naturalLand(i)) flags[i] |= FLAG_NATURAL;
  // Buildable (a view corridor that closes a cell entirely leaves it unbuildable), and
  // crossable: protected land within the city limits that is not open water.
  const open = (i: number) => domain[i] === Domain.Vacant && land[i] > 0.02 && viewStories[i] > 0;
  const crossable = (i: number) => f.city[i] >= 0.5 && f.water[i] < 0.6 && !open(i);

  // ---- the walk lattice: 2 x 2 cells per site ----------------------------------------------
  const bx = Math.ceil(nx / BLOCK), by = Math.ceil(ny / BLOCK), nb = bx * by;
  const members = (b: number): number[] => {
    const out: number[] = [];
    const c0 = (b % bx) * BLOCK, r0 = Math.floor(b / bx) * BLOCK;
    for (let r = r0; r < Math.min(r0 + BLOCK, ny); r++) for (let c = c0; c < Math.min(c0 + BLOCK, nx); c++) out.push(r * nx + c);
    return out;
  };
  const blockOf = (i: number) => Math.floor(((i / nx) | 0) / BLOCK) * bx + Math.floor((i % nx) / BLOCK);
  const chanceAt = new Float32Array(nb); // settling chance per walker visit, before `stick`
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
  const df = new Uint8Array(nb).fill(CAP);
  const zone = new Uint8Array(n);
  const base = new Float32Array(n); // floor area at the zone's planned intensity
  const form = new Float32Array(n); // most floor area the zone's built form allows
  const order: number[] = []; // buildable cells, in the order they joined the city
  let sites = 0, infillSites = 0, infill = false;
  const seedBlocks = seeds.map(blockOf);
  let cx = 0, cy = 0;
  for (const b of seedBlocks) { cx += b % bx; cy += (b / bx) | 0; }
  cx /= Math.max(seeds.length, 1);
  cy /= Math.max(seeds.length, 1);
  let rMax = 0;
  // Room for residents and for jobs at the planned intensity: the walk stops once both fit.
  // Jobs fit in each cell's non-residential share and, at centers and along corridors (T4-T6),
  // in offices up to the zone's built form.
  let resRoom = 0, jobRoom = 0;

  const model = p.growth.model ?? 'dla';
  /** Join site `b` to the city and zone its buildable cells. Its seed is `from`'s, or
   *  `ownerOf` when given (sites that need not touch the city). */
  const settle = (b: number, from: number, ownerOf = -1) => {
    occupied[b] = 1;
    sites++;
    if (infill) infillSites++;
    const col = b % bx, row = (b / bx) | 0;
    rMax = Math.max(rMax, Math.hypot(col - cx, row - cy));
    if (model === 'dla') for (let dy = -CAP; dy <= CAP; dy++) {
      const r = row + dy;
      if (r < 0 || r >= by) continue;
      for (let dx = -CAP; dx <= CAP; dx++) {
        const c = col + dx;
        if (c < 0 || c >= bx) continue;
        const j = r * bx + c, dd = Math.max(Math.abs(dx), Math.abs(dy));
        if (dd < df[j]) df[j] = dd;
      }
    }
    owner[b] = ownerOf >= 0 ? ownerOf : from < 0 ? seedBlocks.indexOf(b) : owner[from];
    // The transect steps down with straight-line distance from the seed the site grew from.
    const s0 = seeds[owner[b]];
    const ring = GROWTH_RINGS[owner[b] === 0 ? 0 : 1];
    for (const i of members(b)) {
      if (!open(i)) continue; // part of the city's form (a crossing), but nothing is built
      const dist = Math.hypot((i % nx) - (s0 % nx), ((i / nx) | 0) - ((s0 / nx) | 0)) * cellSize;
      let z: number = dist <= ring.t6 ? Zone.T6 : dist <= ring.t5 ? Zone.T5 : dist <= ring.t4 ? Zone.T4 : Zone.T3;
      if (penalty[i] > 0.35) z = Math.min(z, Zone.T4);
      zone[i] = z;
      const std = ZONE_STANDARDS[z];
      let st = Math.min(std.stories, p.maxStories);
      if (viewStories[i] < st) { st = viewStories[i]; flags[i] |= FLAG_VIEW_CAPPED; }
      stories[i] = Math.max(1, st);
      const civicLand = seeds.includes(i) ? CIVIC_GREEN / cellArea : 0;
      const net = clamp01(1 - STREET_SHARE[z] - greenShare - civicLand);
      base[i] = PLANNED_FAR[z] * p.profile.intensity * land[i] * cellArea;
      form[i] = stories[i] * std.coverage * net * land[i] * cellArea;
      order.push(i);
      resRoom += (base[i] * RES_SHARE[z]) / perResident;
      jobRoom += (z >= Zone.T4 ? form[i] - base[i] * RES_SHARE[z] : base[i] * (1 - RES_SHARE[z])) / HOUSING.m2PerJob;
    }
  };
  for (const b of new Set(seedBlocks)) settle(b, -1);

  // Open land a walker can start on once growth from outside stalls (infill).
  let pool: number[] = [];
  const release = (): [number, number] | null => {
    if (!infill) {
      const a = rand() * Math.PI * 2, rl = rMax + 4;
      return [cx + rl * Math.cos(a), cy + rl * Math.sin(a)];
    }
    while (pool.length) {
      const k = (rand() * pool.length) | 0;
      const b = pool[k];
      if (!occupied[b]) return [b % bx, (b / bx) | 0];
      pool[k] = pool[pool.length - 1];
      pool.pop();
    }
    return null;
  };

  const done = () => resRoom >= target && jobRoom >= jobsTarget;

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

  /**
   * Dielectric breakdown: relax Laplace's equation around the city (successive
   * over-relaxation, warm-started), then add a batch of edge sites, each drawn with weight
   * phi^eta x chance (Efraimidis-Spirakis sampling without replacement). Batches grow with
   * the city (about 2% of it), so the potential is re-solved some 200-400 times.
   */
  function breakdown(): void {
    const eta = Math.max(0, p.growth.eta);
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
      const keys: [number, number][] = [];
      for (let b = 0; b < nb; b++) {
        if (occupied[b] || chanceAt[b] <= 0 || neighborOf(b) < 0) continue;
        const wgt = Math.max(phi[b], 1e-9) ** eta * chanceAt[b];
        keys.push([Math.log(Math.max(rand(), 1e-300)) / wgt, b]); // larger is likelier
      }
      if (!keys.length) break; // no land left that touches the city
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

  /**
   * Correlated percolation: rank buildable sites by (field quantile) x e^(r / lambda) /
   * chance, where r is the distance to the nearest seed (a town seed's counts 1.5 times, so the
   * core dominates), and occupy them best first until everyone fits.
   */
  function percolation(): void {
    const field = correlatedField(bx, by, Math.min(1.99, Math.max(0.05, p.growth.alpha)), rand);
    const rank = Array.from({ length: nb }, (_, b) => b).sort((a, b) => field[a] - field[b]);
    const quantile = new Float32Array(nb);
    rank.forEach((b, k) => { quantile[b] = (k + 0.5) / nb; });
    const lambda = Math.max(0.2, p.growth.lambda) * 1000 / (cellSize * BLOCK); // in sites
    const owners = new Int16Array(nb);
    const keys: [number, number][] = [];
    for (let b = 0; b < nb; b++) {
      if (occupied[b] || chanceAt[b] <= CROSSING) continue; // buildable land only
      const col = b % bx, row = (b / bx) | 0;
      let r = Infinity;
      seedBlocks.forEach((s, k) => {
        const dd = Math.hypot(col - (s % bx), row - ((s / bx) | 0)) * (k === 0 ? 1 : 1.5);
        if (dd < r) { r = dd; owners[b] = k; }
      });
      keys.push([quantile[b] * Math.exp(Math.min(r / lambda, 600)) / chanceAt[b], b]);
    }
    keys.sort((a, b) => a[0] - b[0]);
    for (const [, b] of keys) {
      if (done()) break;
      settle(b, -1, owners[b]);
    }
  }
  const stick = clamp01(p.growth.stick);
  let walkers = 0, sinceLast = 0;
  if (model === 'dbm') breakdown();
  else if (model === 'percolation') percolation();
  while (model === 'dla' && seeds.length && !done()) {
    if (sinceLast >= (infill ? GIVE_UP : STALL)) {
      if (infill) break;
      // Walkers from outside no longer get through: from now on newcomers start on the
      // remaining open land and settle where they first meet the city.
      infill = true;
      sinceLast = 0;
      pool = [];
      for (let b = 0; b < nb; b++) if (!occupied[b] && chanceAt[b] > CROSSING) pool.push(b);
    }
    const start = release();
    if (!start) break;
    let [x, y] = start;
    walkers++;
    sinceLast++;
    let stuck = false;
    for (let steps = 0; steps < MAX_STEPS; steps++) {
      const r = Math.hypot(x - cx, y - cy);
      if (r > 2 * rMax + 16) {
        // Wandered off: send it back in.
        const again = release();
        if (!again) break;
        [x, y] = again;
        continue;
      }
      const col = Math.round(x), row = Math.round(y);
      const inGrid = col >= 0 && row >= 0 && col < bx && row < by;
      const dd = inGrid ? df[row * bx + col] : CAP;
      if (dd > 1 || !inGrid) {
        // Nothing within dd - 1 sites (nor within r - rMax of the center): jump that far in a
        // random direction, from the site itself so rounding never lands on the city.
        if (inGrid) { x = col; y = row; }
        const L = Math.max(inGrid ? dd - 1 : 1, Math.floor(r - rMax) - 2);
        const a = rand() * Math.PI * 2;
        x += L * Math.cos(a);
        y += L * Math.sin(a);
        continue;
      }
      const b = row * bx + col;
      x = col;
      y = row;
      if (!occupied[b] && chanceAt[b] > 0 && rand() < stick * chanceAt[b]) {
        // Join along a settled neighbor.
        let from = -1;
        for (let dy = -1; dy <= 1 && from < 0; dy++)
          for (let dx = -1; dx <= 1; dx++) {
            const c = col + dx, rr = row + dy;
            if (c >= 0 && rr >= 0 && c < bx && rr < by && occupied[rr * bx + c]) { from = rr * bx + c; break; }
          }
        if (from >= 0) {
          settle(b, from);
          stuck = true;
          break;
        }
      }
      // One lattice step, never onto the city.
      const k = (rand() * 4) | 0;
      const nxp = col + (k === 0 ? 1 : k === 1 ? -1 : 0), nyp = row + (k === 2 ? 1 : k === 3 ? -1 : 0);
      if (nxp >= 0 && nyp >= 0 && nxp < bx && nyp < by && occupied[nyp * bx + nxp]) continue;
      x = nxp;
      y = nyp;
    }
    if (stuck) sinceLast = 0;
  }

  // ---- homes and workplaces, in the order the city grew --------------------------------
  // Homes go in the order the city grew, each cell mixed use at its zone's planned intensity.
  // Then the rest of today's jobs: offices at centers and along corridors (T4-T6), busiest
  // zones first, up to each zone's built form; then employment districts on the newest land.
  // If the land walkers could reach ran out first, intensify in steps, as the clean slate
  // does: centers and corridors first, then the suburban edge.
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
      const take = Math.min((floor * RES_SHARE[zone[i]]) / perResident, target - placed);
      residents[i] = take;
      placed += take;
      newFloor[i] = take * perResident;
      addJobs(i, floor - newFloor[i]);
    }
    for (const i of offices) if (newFloor[i] > 0 && jobs < jobsTarget) addJobs(i, form[i] - newFloor[i]);
    for (const i of order) if (!newFloor[i] && jobs < jobsTarget) addJobs(i, planned(i));
  };
  let boost = BOOSTS[0];
  for (const bst of BOOSTS) {
    boost = bst;
    allocate(bst);
    if (placed >= target - 0.5 && jobs >= jobsTarget - 0.5) break;
  }

  // ---- zoning, massing, centers -----------------------------------------------------------
  for (let i = 0; i < n; i++) {
    if (domain[i] === Domain.Outside || newFloor[i] > 0) continue;
    zone[i] = domain[i] === Domain.Preserve ? Zone.T1 : Zone.T2; // greenbelt
  }
  const { height, streets } = massing(d, zone, land, newFloor, stories);
  const scratch = new Float32Array(n);
  const centerDist = new Uint16Array(seeds.length * n);
  const row = new Uint16Array(n);
  seeds.forEach((s, k) => {
    gridDistances(passable, nx, ny, cellSize, s, row, scratch);
    centerDist.set(row, k * n);
  });
  const centers: ChosenCenter[] = seeds.map((s, k) => {
    let homes = 0, area = 0;
    for (let i = 0; i < n; i++) {
      if (centerDist[k * n + i] > 400 || f.city[i] < 0.5) continue;
      homes += residents[i] / HOUSING.householdSize;
      area += cellArea * land[i];
    }
    const [x, y] = xyOf(s, nx, cellSize);
    return {
      id: `g${s}`, index: k, name: k === 0 ? 'Core seed' : `Town seed ${k}`, tier: k === 0 ? 'core' : 'town', x, y,
      duPerAcre: area > 0 ? homes / (area / ACRE) : 0, duPerAcreBefore: 0,
    };
  });
  const corridors = transitNetwork(centers.map((c) => [c.x, c.y] as [number, number]));
  const { stops, dStop } = corridorStops(d, corridors);

  const sector = new Uint8Array(n);
  const suitability = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    if (domain[i] === Domain.Outside) continue;
    if (open(i)) suitability[i] = 0.8 * stick * (1 - penalty[i]);
    if (zone[i] === Zone.T1) sector[i] = Sector.O1;
    else if (!(newFloor[i] > 0)) sector[i] = Sector.O2;
    else sector[i] = zone[i] >= Zone.T5 ? Sector.G4 : zone[i] >= Zone.T4 ? Sector.G3 : Sector.G2;
  }

  const proposed = cleanMetrics(d, p, {
    residents, newFloor, zone, land, stories, height, flags, civic: new Set(seeds), dist: centerDist, centers, dStop, greenShare,
  });
  proposed.transitSupportiveCenters = centers.filter((c) => c.duPerAcre >= 15).length;
  return {
    plan: 'growth', streets, corridors, stops,
    zone, sector, domain, penalty, suitability, newFloor, totalFloor: newFloor, height, stories, residents, flags,
    centers, centerDist, siting: terrain, baseline: todayMetrics(d, p, penalty), proposed,
    placedResidents: placed - baselinePop, shortfall: Math.max(0, target - placed), retreatedResidents: 0,
    retreat: { flood: 0, fire: 0, nuisance: 0, openHa: 0 },
    growth: {
      model, fractalDim: fractalDimension(occupied, bx), walkers, cells: sites * BLOCK * BLOCK,
      infillCells: infillSites * BLOCK * BLOCK, intensity: boost, jobsShortfall: Math.max(0, jobsTarget - jobs),
    },
    ms: performance.now() - t0,
  };
}
