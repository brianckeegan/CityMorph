/**
 * The 15-minute city overlay (issue #129), after Moreno et al. (2021): everyone should reach six social
 * functions (living, working, commerce, health care, education, entertainment and recreation) within a short walk
 * or ride. This module has three parts:
 *
 *  1. **The measure** (always on, whatever the switch says). Each function has a set of source cells, drawn from the data
 *     the city bundles already carry (`categorySources`, proxies documented in `ACCESS_PROXIES`) or, when the bundle was
 *     built with the pipeline's amenity counts (`am_*` fields), from OpenStreetMap amenities. A multi-source Dijkstra on
 *     the walk graph gives every cell its network distance to the nearest source of each function; the mode sets the
 *     speed (walking 80 m/min, cycling 240 m/min), so a threshold in minutes is a distance. The share of residents with
 *     every function within the threshold, the share for each function and the land that lacks each are the metrics.
 *  2. **The plan's supply.** A plan's centers bring functions to their surroundings. Every chosen center supplies
 *     commerce and work (its ground-floor retail and offices). With the overlay on they supply their tier's full mix of
 *     uses: a neighborhood center adds education and recreation, town and regional centers all six. A clean slate and a
 *     growth plan erase today's shops and offices, so there the sources are what the plan itself lays out: its homes, its
 *     green land, the civic land it keeps, and every center's full mix, whatever the switch says (`planSources`, issue #178).
 *  3. **Access hubs** (overlay on, sprawl repair). Step 3 adds small mixed-use centers where the most residents lack the most
 *     functions, greedily and under a land budget: a neighborhood hub costs 1 unit, a town hub 2. Hubs join the chosen centers,
 *     so the zoning, density and transit steps that follow treat them like any other.
 *
 * With the overlay off nothing here changes a result of the seven steps: it only reads them.
 */
import type {
  AccessCategory, AccessMode, AccessParams, AccessResult, AccessSummary, CellData, CenterTier, ChosenCenter, FieldName, Params,
  SimResult, WalkGraph,
} from '../../types';
import { FLAG_VIEW_PARK } from '../../types';
import { isCityCell } from '../today';
import { CIVIC_EDUCATION, CIVIC_HEALTH, civicCellKind, civicExempt } from '../civic';
import { gridDistances as passableDistances, isPassable, streetLayout } from '../cleanSlate';
import { Heap, UNREACHABLE, cellDistancesFrom } from '../network';

export const ACCESS_CATEGORIES: readonly AccessCategory[] = ['living', 'working', 'commerce', 'health', 'education', 'recreation'];

export const ACCESS_LABELS: Record<AccessCategory, string> = {
  living: 'Living', working: 'Working', commerce: 'Commerce', health: 'Health care', education: 'Education', recreation: 'Recreation',
};

/** Threshold range, in minutes. */
export const ACCESS_MINUTES = { min: 10, max: 20, step: 1, default: 15 } as const;
/** The largest land budget, in hub units. */
export const ACCESS_HUBS_MAX = 12;
export const ACCESS_HUBS_DEFAULT = 6;
/** Meters covered per minute: a brisk walk (4.8 km/h) and an easy bicycle ride (14.4 km/h, 3 times as fast). */
export const SPEED_M_PER_MIN: Record<AccessMode, number> = { walk: 80, bike: 240 };
/** Without a walk graph (a few older or browser-built cities), network distance is the straight line times this. */
export const GRID_DETOUR = 1.3;
/** The functions a neighborhood hub (or center) supplies under the overlay; town and regional ones supply all six. */
export const NEIGHBORHOOD_MIX: readonly AccessCategory[] = ['living', 'working', 'commerce', 'education', 'recreation'];
/** What every chosen center supplies whatever the switch says: ground-floor retail and offices. */
export const BASE_MIX: readonly AccessCategory[] = ['working', 'commerce'];
/** Hub cost in land-budget units, by tier. */
export const HUB_COST: Record<'neighborhood' | 'town', number> = { neighborhood: 1, town: 2 };
/** Hubs sit at least this far (m) from any other center. */
export const HUB_SPACING = 500;
/** The network distance (m) the pipeline's center rows reach; a longer threshold routes on the graph instead. */
const ROW_REACH = 2400;

export const defaultAccess = (): AccessParams => ({
  on: false,
  minutes: ACCESS_MINUTES.default,
  mode: 'walk',
  hubs: ACCESS_HUBS_DEFAULT,
  categories: { living: true, working: true, commerce: true, health: true, education: true, recreation: true },
});

/** The access settings, with the defaults for a parameter set that predates them. */
export const accessOf = (p: Pick<Params, 'access'>): AccessParams => p.access ?? defaultAccess();

/** The chosen functions (at least one: none chosen counts as all six). */
export function chosenCategories(a: AccessParams): AccessCategory[] {
  const on = ACCESS_CATEGORIES.filter((c) => a.categories?.[c] !== false && a.categories?.[c] !== undefined);
  return on.length ? [...on] : [...ACCESS_CATEGORIES];
}

/** Distance (m) a threshold buys. */
export const accessLimit = (a: Pick<AccessParams, 'minutes' | 'mode'>): number => a.minutes * SPEED_M_PER_MIN[a.mode];

const bit = (c: AccessCategory): number => 1 << ACCESS_CATEGORIES.indexOf(c);
const maskOf = (cs: readonly AccessCategory[]): number => cs.reduce((m, c) => m | bit(c), 0);

/** What the six functions are read from, for the documentation and the help text. */
export const ACCESS_PROXIES: Record<AccessCategory, { proxy: string; osm: string }> = {
  living: { proxy: 'cells with homes: a house\u2019s worth of residential floor area, or at least two residents', osm: 'the same' },
  working: { proxy: 'cells with at least 10 jobs (estimated from building floor area and type)', osm: 'the same' },
  commerce: {
    proxy: 'cells at least a quarter commercial land use, or with at least two mapped shops, offices and services (the poi count)',
    osm: 'cells with a grocery store, supermarket, convenience store or marketplace',
  },
  health: {
    proxy: 'hospital grounds, and civic cells of hospitals and clinics (the bundles hold no clinics, so this is the thinnest proxy)',
    osm: 'cells with a pharmacy, clinic or doctor, hospital grounds, and civic cells of hospitals and clinics',
  },
  education: {
    proxy: 'school grounds, and civic cells of schools and universities',
    osm: 'school grounds, civic cells of schools and universities, and cells with a library',
  },
  recreation: {
    proxy: 'parks (a quarter of the cell) and open space that is not farmland (half of the cell)',
    osm: 'the same, and cells with a cafe, restaurant, bar, pub, cinema, theater or community center',
  },
};

type Maybe = Partial<Record<FieldName, Float32Array>>;

/** The cells that supply each function today, from the bundle's own fields. 1 = a source. */
export function categorySources(d: CellData): Record<AccessCategory, Uint8Array> {
  const n = d.n;
  const f = d.fields as Maybe;
  const half = d.manifest.cellSize / 2;
  const out = Object.fromEntries(ACCESS_CATEGORIES.map((c) => [c, new Uint8Array(n)])) as Record<AccessCategory, Uint8Array>;
  const am = (name: FieldName, i: number) => (f[name]?.[i] ?? 0) >= 1;
  const hasAm = f.am_grocery !== undefined;
  for (let i = 0; i < n; i++) {
    if ((f.floor_res?.[i] ?? 0) >= 100 || (f.pop0?.[i] ?? 0) >= 2) out.living[i] = 1;
    if ((f.jobs0?.[i] ?? 0) >= 10) out.working[i] = 1;
    if (hasAm ? am('am_grocery', i) : (f.lu_com?.[i] ?? 0) >= 0.25 || (f.poi?.[i] ?? 0) >= 2) out.commerce[i] = 1;
    // A civic cell of education or health kind is a destination too. Each category is one yes/no per cell, so a cell
    // the am_* counts already include stays one source.
    const kind = civicCellKind(f, i);
    if ((f.d_hospital_min?.[i] ?? Infinity) < half || (hasAm && (am('am_pharmacy', i) || am('am_clinic', i))) || kind === CIVIC_HEALTH) out.health[i] = 1;
    if ((f.school?.[i] ?? 0) >= 0.05 || (hasAm && am('am_library', i)) || kind === CIVIC_EDUCATION) out.education[i] = 1;
    const green = (f.park?.[i] ?? 0) >= 0.25 || ((f.open?.[i] ?? 0) >= 0.5 && (f.farm?.[i] ?? 0) < 0.5);
    if (green || (hasAm && (am('am_food', i) || am('am_culture', i)))) out.recreation[i] = 1;
  }
  return out;
}

// --------------------------------------------------------------------------- travel time

/**
 * Shortest network distance (m) from the nearest of several source nodes to every node, stopping at `limit`:
 * one Dijkstra run with every source at distance 0.
 */
export function multiSourceDistances(g: WalkGraph, sources: Iterable<number>, limit: number, out: Float32Array): void {
  out.fill(Infinity);
  const heap = new Heap();
  for (const s of sources) {
    if (s < 0 || out[s] === 0) continue;
    out[s] = 0;
    heap.push(s, 0);
  }
  while (heap.size) {
    const [u, du] = heap.pop();
    if (du > out[u] || du > limit) continue;
    for (let e = g.offsets[u]; e < g.offsets[u + 1]; e++) {
      const v = g.targets[e];
      // Float32 keys, as in network.dijkstra: a float64 key that rounds on storage would look stale when popped.
      const dv = Math.fround(du + g.lengths[e]);
      if (dv < out[v] && dv <= limit) {
        out[v] = dv;
        heap.push(v, dv);
      }
    }
  }
}

/** Grid chamfer distance (m) from the nearest source cell, times the detour factor: the fallback without a walk graph. */
function gridDistances(d: CellData, source: Uint8Array, limit: number): Float32Array {
  const { nx, ny, cellSize } = d.manifest;
  const dist = new Float32Array(nx * ny).fill(1e9);
  for (let i = 0; i < dist.length; i++) if (source[i]) dist[i] = 0;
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
  for (let i = 0; i < dist.length; i++) dist[i] = dist[i] * GRID_DETOUR <= limit ? dist[i] * GRID_DETOUR : Infinity;
  return dist;
}

/**
 * Network distance (m) from every cell to the nearest source cell, `Infinity` beyond `limit` or off the network. A source
 * cell is 0; any other cell adds its own snap to the network, as `cellDistancesFrom` does.
 */
export function travelMeters(d: CellData, source: Uint8Array, limit: number): Float32Array {
  const n = d.n;
  if (!d.walk) return gridDistances(d, source, limit);
  const g = d.walk;
  const nodes: number[] = [];
  for (let i = 0; i < n; i++) if (source[i] && g.cellNode[i] >= 0) nodes.push(g.cellNode[i]);
  const node = new Float32Array(g.offsets.length - 1);
  multiSourceDistances(g, nodes, limit, node);
  const snap = d.fields.snap;
  const out = new Float32Array(n).fill(Infinity);
  for (let i = 0; i < n; i++) {
    if (source[i]) { out[i] = 0; continue; }
    const k = g.cellNode[i];
    if (k < 0) continue;
    const v = node[k] + (snap ? snap[i] : 0);
    if (v <= limit) out[i] = v;
  }
  return out;
}

interface TodayEntry { key: string; sources: Record<AccessCategory, Uint8Array>; dist: Float32Array[] }
const todayCache = new WeakMap<object, TodayEntry>();
const sameMask = (a: Uint8Array, b: Uint8Array) => a.length === b.length && a.every((v, i) => v === b[i]);

/**
 * Today's distance to each function, in `ACCESS_CATEGORIES` order. It depends only on the bundle, the mode and the
 * threshold, so it is computed once and reused until one of those changes.
 */
export function todayDistances(d: CellData, a: Pick<AccessParams, 'minutes' | 'mode'>): Float32Array[] {
  const limit = accessLimit(a);
  const key = `${a.mode}|${limit}|${d.walk ? 'walk' : 'grid'}`;
  const sources = categorySources(d);
  const hit = todayCache.get(d.fields.city);
  if (hit && hit.key === key && ACCESS_CATEGORIES.every((c) => sameMask(hit.sources[c], sources[c]))) return hit.dist;
  const dist = ACCESS_CATEGORIES.map((c) => travelMeters(d, sources[c], limit));
  todayCache.set(d.fields.city, { key, sources, dist });
  return dist;
}

// --------------------------------------------------------------------------- what a plan's centers supply

/** The functions a center supplies: its retail and offices always, its tier's full mix when the overlay is on. */
export function supplyOf(tier: CenterTier, on: boolean): number {
  if (!on) return maskOf(BASE_MIX);
  return tier === 'neighborhood' ? maskOf(NEIGHBORHOOD_MIX) : maskOf(ACCESS_CATEGORIES);
}

/** Network distance (m) from a center to every cell: the center's own row when it reaches far enough, else a run on the graph. */
function centerMeters(d: CellData, c: ChosenCenter, limit: number, route?: Route): Float32Array {
  const n = d.n;
  const out = new Float32Array(n).fill(Infinity);
  if (limit <= ROW_REACH && d.centerDist.length >= (c.index + 1) * n) {
    const o = c.index * n;
    for (let i = 0; i < n; i++) {
      const v = d.centerDist[o + i];
      if (v !== UNREACHABLE && v <= limit) out[i] = v;
    }
    return out;
  }
  const cell = cellOf(d, c.x, c.y);
  const source = new Uint8Array(n);
  source[cell] = 1;
  return route ? route(source) : travelMeters(d, source, limit);
}

const cellOf = (d: CellData, x: number, y: number): number => {
  const { nx, ny, cellSize } = d.manifest;
  const col = Math.min(nx - 1, Math.max(0, Math.floor(x / cellSize)));
  const row = Math.min(ny - 1, Math.max(0, Math.floor(y / cellSize)));
  return row * nx + col;
};

/** Distances (m) from the nearest of several source cells to every cell, `Infinity` beyond the threshold. */
type Route = (source: Uint8Array) => Float32Array;

/**
 * The plan's distance to each function: the other sources (`base`: today's, or what a new city lays out) and every chosen
 * center's supply. `d.centerDist` must hold the chosen centers' rows; past their reach a center is routed by `route`, or on
 * today's walk graph without one.
 */
export function planDistances(
  d: CellData, a: AccessParams, base: Float32Array[] | null, centers: ChosenCenter[], on: boolean, route?: Route,
): Float32Array[] {
  const n = d.n;
  const limit = accessLimit(a);
  const byMask = new Map<number, Float32Array>();
  for (const c of centers) {
    const mask = supplyOf(c.tier, on);
    const row = centerMeters(d, c, limit, route);
    const cur = byMask.get(mask);
    if (!cur) byMask.set(mask, row);
    else for (let i = 0; i < n; i++) if (row[i] < cur[i]) cur[i] = row[i];
  }
  return ACCESS_CATEGORIES.map((_, k) => {
    const out = base ? Float32Array.from(base[k]) : new Float32Array(n).fill(Infinity);
    for (const [mask, row] of byMask) {
      if (!(mask & (1 << k))) continue;
      for (let i = 0; i < n; i++) if (row[i] < out[i]) out[i] = row[i];
    }
    return out;
  });
}

// --------------------------------------------------------------------------- metrics

const emptyByCategory = (): Record<AccessCategory, number> =>
  ({ living: 0, working: 0, commerce: 0, health: 0, education: 0, recreation: 0 });

/** Shares of residents within the threshold, the land that lacks each function, and the per-cell count and missing mask. */
export function summarize(
  d: CellData, dist: Float32Array[], weight: Float32Array, cats: AccessCategory[], limit: number,
): { summary: AccessSummary; count: Uint8Array; missing: Uint8Array } {
  const n = d.n;
  const city = d.fields.city;
  const cellHa = d.manifest.cellSize ** 2 / 10_000;
  const chosen = cats.map((c) => ACCESS_CATEGORIES.indexOf(c));
  const count = new Uint8Array(n), missing = new Uint8Array(n);
  const by = emptyByCategory(), miss = emptyByCategory();
  let total = 0, all = 0;
  for (let i = 0; i < n; i++) {
    const w = isCityCell(city[i]) ? weight[i] : 0;
    if (!(w > 0.5)) continue;
    total += w;
    let have = 0, lack = 0;
    for (const k of chosen) {
      if (dist[k][i] <= limit) { have++; by[ACCESS_CATEGORIES[k]] += w; } else { lack |= 1 << k; miss[ACCESS_CATEGORIES[k]] += cellHa * city[i]; }
    }
    count[i] = have;
    missing[i] = lack;
    if (lack === 0) all += w;
  }
  const share = (v: number) => (total > 0 ? v / total : 0);
  for (const c of cats) by[c] = share(by[c]);
  return { summary: { residents: total, all: share(all), byCategory: by, missingHa: miss }, count, missing };
}

/**
 * What a clean slate or a growth plan lays out, apart from its centers (issue #178). 1 = a source. Today's shops, offices,
 * clinics and libraries are gone; what counts is
 *  - living: cells where the plan houses at least two residents;
 *  - working: civic land the plan keeps, with at least 10 of today's jobs;
 *  - health care and education: the hospitals, schools and universities the plan keeps (the same cells as today);
 *  - recreation: view parks, and dry land inside the limits that the plan leaves unbuilt and that is not farmland.
 * Commerce comes from the centers alone.
 */
export function planSources(d: CellData, r: Pick<SimResult, 'residents' | 'newFloor' | 'flags'>): Record<AccessCategory, Uint8Array> {
  const n = d.n;
  const f = d.fields;
  const half = d.manifest.cellSize / 2;
  const out = Object.fromEntries(ACCESS_CATEGORIES.map((c) => [c, new Uint8Array(n)])) as Record<AccessCategory, Uint8Array>;
  for (let i = 0; i < n; i++) {
    if (!isCityCell(f.city[i])) continue;
    if (r.residents[i] >= 2) out.living[i] = 1;
    const kept = civicExempt(f, i);
    if (f.jobs0[i] * kept >= 10) out.working[i] = 1;
    const kind = civicCellKind(f, i);
    if ((f.d_hospital_min?.[i] ?? Infinity) < half || kind === CIVIC_HEALTH) out.health[i] = 1;
    if ((f.school?.[i] ?? 0) >= 0.05 || kind === CIVIC_EDUCATION) out.education[i] = 1;
    const unbuilt = !(r.newFloor[i] > 0) && kept < 0.5 && f.water[i] < 0.5 && (f.farm?.[i] ?? 0) < 0.5;
    if (unbuilt || r.flags[i] & FLAG_VIEW_PARK) out.recreation[i] = 1;
  }
  return out;
}

/** The access result for a finished plan. `weight` is the plan's residents per cell; `hubs` are those Step 3 added. */
export function accessResult(
  d: CellData, p: Pick<Params, 'access'>, centers: ChosenCenter[], weight: Float32Array, hubs: AccessResult['hubs'],
  opts: { builtToday: true } | { builtToday: false; sources: Record<AccessCategory, Uint8Array>; route: Route },
): AccessResult {
  const a = accessOf(p);
  const limit = accessLimit(a);
  const cats = chosenCategories(a);
  const today = todayDistances(d, a);
  const baseWeight = d.fields.pop0;
  const dist = opts.builtToday ? planDistances(d, a, today, centers, a.on)
    : planDistances(d, a, ACCESS_CATEGORIES.map((c) => opts.route(opts.sources[c])), centers, true, opts.route);
  const now = summarize(d, today, baseWeight, cats, limit);
  const plan = summarize(d, dist, weight, cats, limit);
  const res: AccessResult = { minutes: a.minutes, mode: a.mode, limit, categories: cats, today: now.summary, proposed: plan.summary, hubs, count: plan.count, missing: plan.missing };
  if (!opts.builtToday) {
    const supplied = centers.reduce((m, c) => m | supplyOf(c.tier, true), 0);
    res.unplaced = cats.filter((c) => !(supplied & bit(c)) && !opts.sources[c].some((v) => v > 0));
  }
  return res;
}

/**
 * Attach the access result to a clean-slate or growth result: what the plan lays out (`planSources`) and its centers' full
 * mix, over the plan's own walkable ground rather than today's streets, as the centers' distances are.
 */
export function withAccess(r: SimResult, d: CellData, p: Params): SimResult {
  const dd = { ...d, centerDist: r.centerDist };
  const { nx, ny, cellSize } = d.manifest;
  const limit = accessLimit(accessOf(p));
  const passable = new Uint8Array(d.n);
  for (let i = 0; i < d.n; i++) passable[i] = isPassable(d.fields, i) ? 1 : 0;
  const row = new Uint16Array(d.n);
  const { detour } = streetLayout(d, p);
  const route: Route = (source) => {
    const cells: number[] = [];
    source.forEach((v, i) => { if (v) cells.push(i); });
    const out = new Float32Array(d.n);
    passableDistances(passable, nx, ny, cellSize, cells, row, out, detour, limit);
    return out;
  };
  r.access = accessResult(dd, p, r.centers, r.residents, [], { builtToday: false, sources: planSources(d, r), route });
  return r;
}

// --------------------------------------------------------------------------- hubs

export interface Hub { id: string; tier: 'neighborhood' | 'town'; cell: number; row: Uint16Array }

/** An integral image (summed-area table) of `a` on the nx * ny grid, (nx + 1) wide. */
function integral(a: Float32Array, nx: number, ny: number): Float64Array {
  const w = nx + 1;
  const s = new Float64Array(w * (ny + 1));
  for (let y = 0; y < ny; y++) {
    let run = 0;
    for (let x = 0; x < nx; x++) {
      run += a[y * nx + x];
      s[(y + 1) * w + x + 1] = s[y * w + x + 1] + run;
    }
  }
  return s;
}

function boxSum(s: Float64Array, nx: number, ny: number, col: number, row: number, r: number): number {
  const w = nx + 1;
  const x0 = Math.max(0, col - r), x1 = Math.min(nx, col + r + 1), y0 = Math.max(0, row - r), y1 = Math.min(ny, row + r + 1);
  return s[y1 * w + x1] - s[y0 * w + x1] - s[y1 * w + x0] + s[y0 * w + x0];
}

/**
 * Where to put access hubs: greedily, the cell (and tier) whose catchment holds the most residents who lack the functions
 * it would supply, per unit of land budget; a resident who would reach all the functions counts extra. After each pick the
 * distances update exactly (one run on the walk graph from the hub), so the next pick sees the gap that is left.
 * Hubs keep to developed land clear of the Step 2 penalties, apart from every other center. Deterministic.
 */
export function placeHubs(d: CellData, p: Params, centers: ChosenCenter[], penalty: Float32Array): Hub[] {
  const a = accessOf(p);
  if (!a.on || !(a.hubs > 0)) return [];
  const { nx, ny, cellSize } = d.manifest;
  const n = d.n;
  const f = d.fields;
  const limit = accessLimit(a);
  const cats = chosenCategories(a);
  const chosenMask = maskOf(cats);
  const skip = new Set(p.excludedCenters.filter((id) => /^h\d+$/.test(id)).map((id) => Number(id.slice(1))));
  // The plan's distances with the chosen centers already supplying their mix.
  const dist = planDistances(d, a, todayDistances(d, a), centers, true);
  const weight = f.pop0;
  const eligible = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    if (!isCityCell(f.city[i]) || penalty[i] >= 0.5 || skip.has(i)) continue;
    if (d.walk && d.walk.cellNode[i] < 0) continue;
    if (f.bldg_cov[i] + f.road[i] + f.parking[i] <= 0.12 || f.open[i] >= 0.5) continue;
    if ((f.facility?.[i] ?? 0) > 0.2) continue;
    eligible[i] = 1;
  }
  const placed: { x: number; y: number }[] = centers.map((c) => ({ x: c.x, y: c.y }));
  const tooClose = (i: number) => {
    const x = ((i % nx) + 0.5) * cellSize, y = (Math.floor(i / nx) + 0.5) * cellSize;
    return placed.some((q) => Math.hypot(q.x - x, q.y - y) < HUB_SPACING);
  };
  const radius = Math.max(2, Math.floor(limit / (1.5 * cellSize)));
  const tiers: ('neighborhood' | 'town')[] = ['neighborhood', 'town'];
  const supply = tiers.map((t) => supplyOf(t, true) & chosenMask);
  let budget = a.hubs;
  const hubs: Hub[] = [];
  const scratchRow = new Float32Array(d.walk ? d.walk.offsets.length - 1 : 0);
  while (budget >= HUB_COST.neighborhood && hubs.length < 64) {
    // Residents lacking each function, and (per tier) those whose every missing function this tier would supply.
    const lack = ACCESS_CATEGORIES.map(() => new Float32Array(n));
    const full = tiers.map(() => new Float32Array(n));
    for (let i = 0; i < n; i++) {
      const w = isCityCell(f.city[i]) ? weight[i] : 0;
      if (!(w > 0.5)) continue;
      let miss = 0;
      for (let k = 0; k < ACCESS_CATEGORIES.length; k++) {
        if (!(chosenMask & (1 << k)) || dist[k][i] <= limit) continue;
        lack[k][i] = w;
        miss |= 1 << k;
      }
      if (!miss) continue;
      tiers.forEach((_, t) => { if ((miss & ~supply[t]) === 0) full[t][i] = w; });
    }
    const lackImg = lack.map((x) => integral(x, nx, ny));
    const fullImg = full.map((x) => integral(x, nx, ny));
    let best = { score: 0, cell: -1, tier: 0 };
    for (let i = 0; i < n; i++) {
      if (!eligible[i]) continue;
      const col = i % nx, row = (i / nx) | 0;
      for (let t = 0; t < tiers.length; t++) {
        const cost = HUB_COST[tiers[t]];
        if (cost > budget) continue;
        let gain = 2 * boxSum(fullImg[t], nx, ny, col, row, radius);
        for (let k = 0; k < ACCESS_CATEGORIES.length; k++) if (supply[t] & (1 << k)) gain += boxSum(lackImg[k], nx, ny, col, row, radius);
        const score = gain / cost;
        if (score > best.score && gain >= MIN_GAIN) {
          if (tooClose(i)) continue;
          best = { score, cell: i, tier: t };
        }
      }
    }
    if (best.cell < 0) break;
    const cell = best.cell;
    const tier = tiers[best.tier];
    const row = new Uint16Array(n);
    const onGraph = d.walk ? cellDistancesFrom(d.walk, cell, f.snap, ROW_REACH, row, scratchRow) : false;
    if (!onGraph) gridRow(d, cell, row);
    // Exact update: the hub's reach, at the threshold, for every function it supplies.
    const reach = limit <= ROW_REACH ? rowMetersToFloat(row, limit) : farRow(d, cell, limit);
    for (let k = 0; k < ACCESS_CATEGORIES.length; k++) {
      if (!(supply[best.tier] & (1 << k))) continue;
      const dk = dist[k];
      for (let i = 0; i < n; i++) if (reach[i] < dk[i]) dk[i] = reach[i];
    }
    placed.push({ x: ((cell % nx) + 0.5) * cellSize, y: (Math.floor(cell / nx) + 0.5) * cellSize });
    hubs.push({ id: `h${cell}`, tier, cell, row });
    budget -= HUB_COST[tier];
  }
  return hubs;
}

/** A hub must gain at least this many resident-functions to be worth its land. */
const MIN_GAIN = 150;

function rowMetersToFloat(row: Uint16Array, limit: number): Float32Array {
  const out = new Float32Array(row.length).fill(Infinity);
  for (let i = 0; i < row.length; i++) if (row[i] !== UNREACHABLE && row[i] <= limit) out[i] = row[i];
  return out;
}

function farRow(d: CellData, cell: number, limit: number): Float32Array {
  const source = new Uint8Array(d.n);
  source[cell] = 1;
  return travelMeters(d, source, limit);
}

/** A hub's row on the grid when there is no walk graph. */
function gridRow(d: CellData, cell: number, row: Uint16Array): Uint16Array {
  const source = new Uint8Array(d.n);
  source[cell] = 1;
  const m = gridDistances(d, source, ROW_REACH);
  for (let i = 0; i < d.n; i++) row[i] = Number.isFinite(m[i]) ? Math.round(m[i]) : UNREACHABLE;
  return row;
}

/** Name hubs after the street they sit on, numbered when two would read alike. */
export function hubName(d: CellData, cell: number, taken: Set<string>, k: number): string {
  const sid = d.fields.street ? d.fields.street[cell] : -1;
  const street = d.manifest.streetNames && sid >= 0 ? d.manifest.streetNames[sid] : null;
  let name = street ? `${street} hub` : `Access hub ${k}`;
  if (taken.has(name)) name = `${name} ${k}`;
  taken.add(name);
  return name;
}

/**
 * Step 3 under the overlay: the centers the seven steps chose, plus the access hubs. With the overlay off, or no budget,
 * or nowhere a hub would help, the plan comes back unchanged (the same object).
 */
export function withHubs<T extends { centers: ChosenCenter[]; dist: Uint16Array }>(
  d: CellData, p: Params, plan: T, penalty: Float32Array,
): T & { hubs: Hub[] } {
  const hubs = placeHubs(d, p, plan.centers, penalty);
  if (!hubs.length) return Object.assign(plan, { hubs });
  const n = d.n;
  const { cellSize, nx } = d.manifest;
  const dist = new Uint16Array((plan.centers.length + hubs.length) * n);
  dist.set(plan.dist.subarray(0, plan.centers.length * n));
  const names = new Set(plan.centers.map((c) => c.name));
  const centers = [...plan.centers];
  hubs.forEach((h, k) => {
    const slot = centers.length;
    dist.set(h.row, slot * n);
    centers.push({
      id: h.id, index: slot, tier: h.tier, name: hubName(d, h.cell, names, k + 1),
      x: ((h.cell % nx) + 0.5) * cellSize, y: (Math.floor(h.cell / nx) + 0.5) * cellSize, duPerAcre: 0, duPerAcreBefore: 0,
    });
  });
  return { ...plan, centers, dist, hubs };
}
