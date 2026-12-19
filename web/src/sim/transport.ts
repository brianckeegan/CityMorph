/**
 * Transportation layer: a transit network designed for the plan on the map, rebuilt whenever
 * the plan changes (a repaired city or a clean slate). Three generators, each with two
 * settings, share one output (lines with loads, stops, and the inputs they were built from)
 * and one set of metrics, so they can be compared on the same plan (issue #24):
 *
 * - 'fourstep': the conventional travel-demand approach. Trips are distributed between zones
 *   with a gravity model, T_ij ~ R_i J_j d_ij^-gamma (production-constrained), assigned
 *   all-or-nothing to shortest paths, and lines go on the most heavily loaded links until a
 *   length budget is spent (Ortuzar & Willumsen, *Modelling Transport*).
 *
 * - 'slime': R. Kay, A. Mattacchione, C. Katrycz & B. D. Hatton, "Stepwise slime mould growth
 *   as a template for urban design", Scientific Reports 12:1322 (2022). A mesh (today's
 *   streets, or a clean slate's planned grid) is refined by joining each attractor to its p
 *   nearest attractors along the shortest walk. Attractors are the plan's centers, or points
 *   of population density (their Fig. 8).
 *
 * - 'ot': D. Leite & C. De Bacco, "Similarity and economy of scale in urban transportation
 *   networks and optimal transport-based infrastructures", Nature Communications 15:7981
 *   (2024). Discrete Dynamic Monge-Kantorovich dynamics on a terrain-aware grid:
 *       L(mu) u = f,   F_e = (mu_e / l_e)(u_a - u_b),   d mu_e / dt = |F_e|^beta - mu_e.
 *   beta = 1 gives direct, shortest-path-like lines; up to 2, traffic consolidates into
 *   fewer, busier, branched trunks. Origins and destinations are either few (the centers to
 *   the core, as in the paper) or distributed (residents to jobs).
 *
 * Pure functions over typed arrays, so it runs in the worker and in tests.
 */

import type { CellData, ChosenCenter, Params, SimResult } from '../types';
import { HOUSING, ZONE_STANDARDS, greenDistance } from './model';
import { Heap } from './network';

export type Generator = 'fourstep' | 'slime' | 'ot';
export const GENERATORS: Generator[] = ['fourstep', 'slime', 'ot'];

/** Largest number of nodes in the regional grid; the grid coarsens to fit. */
export const GRID_NODES = 1600;
/** Gravity-model zones, at most. */
export const ZONES = 150;
export const STOP_SPACING = 500;
/** Speeds (km/h) for travel times: in-vehicle including stops, and walking to the line. */
export const TRANSIT_KMH = 22;
export const WALK_KMH = 4.8;
/** Hubs used for travel time and vulnerability, and links removed for vulnerability, at most. */
const HUBS = 16;
const VULN_LINKS = 40;
const DIAG = Math.SQRT2;
/** Share of the peak conductivity and flow an edge needs to count as part of the OT network. */
export const SUPPORT = 0.01;
/** Circuity of walking compared with a straight line. */
const CIRCUITY = 1.3;

export interface TransitMetrics {
  km: number;
  stops: number;
  /** Share of residents within 400 m of a stop. */
  coverage: number;
  /** Mean door-to-door time between the main centers: walk to the line, ride, walk off (or
   *  walk the whole way, where that is quicker or the lines do not join them). */
  travelMin: number;
  /** Share of pairs of main centers the network joins. */
  connected: number;
  /** Mean relative rise in that time when one link of the network fails (Kay et al.). */
  vulnerability: number;
  /** Gini coefficient of line loads (0 = even, 1 = all on one link). */
  gini: number;
  /** Share of network nodes that are branch points (degree 3 or more). */
  branching: number;
  /** Optimal transport only: flow-weighted path length l = sum_e l_e |F_e| (km, unit flow),
   *  and the DMK iterations run. */
  pathLength?: number;
  iterations?: number;
}

export type InputKind = 'origin' | 'destination' | 'attractor' | 'zone';

export interface TransitNetwork {
  generator: Generator;
  /** The generator's settings this network was built with (`settingsKey`). */
  settings: string;
  /** Line segments as flat [x1, y1, x2, y2, ...] local meters, and each one's load as a share
   *  of the busiest segment. */
  segs: number[];
  load: number[];
  /** Stops as flat [x, y, ...]. */
  stops: number[];
  /** What the generator was built from, for the map. */
  inputs: { x: number; y: number; kind: InputKind; weight: number }[];
  metrics: TransitMetrics;
  ms: number;
}

export interface TransitPlans {
  active: Generator;
  networks: Partial<Record<Generator, TransitNetwork>>;
}

/** What the transportation layer needs from a model run (copied before the worker transfers it). */
export interface PlanSnapshot {
  plan: SimResult['plan'];
  residents: Float32Array;
  newFloor: Float32Array;
  zone: Uint8Array;
  penalty: Float32Array;
  centers: ChosenCenter[];
}

export function snapshot(r: SimResult): PlanSnapshot {
  return {
    plan: r.plan, residents: r.residents.slice(), newFloor: r.newFloor.slice(), zone: r.zone.slice(),
    penalty: r.penalty.slice(), centers: r.centers,
  };
}

/** Jobs in a cell under the plan: today's plus the non-residential share of new floor area
 *  (repair), or the floor area not housing residents (clean slate, growth). */
export function jobsAt(d: CellData, s: PlanSnapshot, i: number): number {
  if (s.plan !== 'repair') {
    const resFloor = s.residents[i] * (HOUSING.unitSize / HOUSING.householdSize);
    return Math.max(0, s.newFloor[i] - resFloor) / HOUSING.m2PerJob;
  }
  const std = ZONE_STANDARDS[s.zone[i]];
  const add = s.newFloor[i] > 0 && std ? (s.newFloor[i] * (1 - std.resShare)) / HOUSING.m2PerJob : 0;
  return d.fields.jobs0[i] + add;
}

// ------------------------------------------------------------------- graphs
/** Undirected graph as an edge list: `len` is the routing cost (terrain-stretched meters),
 *  `geo` the straight length. */
export interface EdgeGraph {
  n: number;
  x: Float32Array;
  y: Float32Array;
  ea: Uint32Array;
  eb: Uint32Array;
  len: Float32Array;
  geo: Float32Array;
}

/** Directed CSR adjacency; `edge` maps each arc to its undirected edge, `from` to its source. */
interface Csr {
  n: number;
  offsets: Uint32Array;
  targets: Uint32Array;
  lengths: Float32Array;
  edge?: Uint32Array;
  from?: Uint32Array;
}

function toCsr(g: EdgeGraph): Csr {
  const deg = new Uint32Array(g.n + 1);
  for (let e = 0; e < g.ea.length; e++) { deg[g.ea[e] + 1]++; deg[g.eb[e] + 1]++; }
  for (let i = 0; i < g.n; i++) deg[i + 1] += deg[i];
  const fill = deg.slice(0, g.n);
  const m = 2 * g.ea.length;
  const targets = new Uint32Array(m), lengths = new Float32Array(m), edge = new Uint32Array(m), from = new Uint32Array(m);
  for (let e = 0; e < g.ea.length; e++) {
    const a = g.ea[e], b = g.eb[e];
    let k = fill[a]++;
    targets[k] = b; lengths[k] = g.len[e]; edge[k] = e; from[k] = a;
    k = fill[b]++;
    targets[k] = a; lengths[k] = g.len[e]; edge[k] = e; from[k] = b;
  }
  return { n: g.n, offsets: deg, targets, lengths, edge, from };
}

/** The node each arc starts from (CSR stores only targets). */
function arcSources(g: Csr): Uint32Array {
  if (g.from) return g.from;
  const out = new Uint32Array(g.targets.length);
  for (let v = 0; v < g.n; v++) for (let k = g.offsets[v]; k < g.offsets[v + 1]; k++) out[k] = v;
  return out;
}

export interface RegionGrid {
  g: EdgeGraph;
  res: Float64Array;
  jobs: Float64Array;
  /** Nodes of the largest connected component. */
  comp: Uint8Array;
  /** Node spacing (m). */
  step: number;
}

/**
 * The regional grid: cells grouped into k x k blocks (at most GRID_NODES of them touch the
 * city), each joined to its 8 neighbors. Routing costs are stretched by slope, water and the
 * plan's hazard penalty, so lines prefer easy, safe ground and cross water only where they must.
 */
export function regionGrid(d: CellData, s: PlanSnapshot): RegionGrid {
  const { nx, ny, cellSize } = d.manifest;
  const f = d.fields;
  let active = 0;
  for (let i = 0; i < d.n; i++) if (f.city[i] > 0.05) active++;
  const k = Math.max(1, Math.ceil(Math.sqrt(active / GRID_NODES)));
  const bx = Math.ceil(nx / k), by = Math.ceil(ny / k);
  const nb = bx * by;
  const res = new Float64Array(nb), jobs = new Float64Array(nb);
  const cells = new Uint16Array(nb), city = new Float32Array(nb), water = new Float32Array(nb);
  const slope = new Float32Array(nb), pen = new Float32Array(nb), sx = new Float64Array(nb), sy = new Float64Array(nb);
  for (let i = 0; i < d.n; i++) {
    const c = i % nx, r = (i / nx) | 0;
    const b = ((r / k) | 0) * bx + ((c / k) | 0);
    cells[b]++;
    city[b] += f.city[i];
    water[b] += f.water[i];
    slope[b] += f.slope[i];
    pen[b] += s.penalty[i];
    sx[b] += (c + 0.5) * cellSize;
    sy[b] += (r + 0.5) * cellSize;
    if (f.city[i] > 0.05) {
      res[b] += s.residents[i];
      jobs[b] += jobsAt(d, s, i);
    }
  }
  const id = new Int32Array(nb).fill(-1);
  const xs: number[] = [], ys: number[] = [], cost: number[] = [], keep: number[] = [];
  for (let b = 0; b < nb; b++) {
    if (!cells[b] || city[b] / cells[b] < 0.05) continue;
    const w = water[b] / cells[b];
    if (w > 0.85) continue; // open water: no line across a lake or bay
    id[b] = keep.length;
    keep.push(b);
    xs.push(sx[b] / cells[b]);
    ys.push(sy[b] / cells[b]);
    cost.push(1 + slope[b] / cells[b] / 10 + 3 * w + 0.5 * (pen[b] / cells[b]));
  }
  const ea: number[] = [], eb: number[] = [], len: number[] = [], geo: number[] = [];
  const step = k * cellSize;
  for (let b = 0; b < nb; b++) {
    const a = id[b];
    if (a < 0) continue;
    const c = b % bx, r = (b / bx) | 0;
    for (const [dc, dr, m] of [[1, 0, 1], [0, 1, 1], [1, 1, DIAG], [-1, 1, DIAG]] as const) {
      const cc = c + dc, rr = r + dr;
      if (cc < 0 || cc >= bx || rr >= by) continue;
      const o = id[rr * bx + cc];
      if (o < 0) continue;
      ea.push(a);
      eb.push(o);
      len.push(step * m * 0.5 * (cost[a] + cost[o]));
      geo.push(Math.hypot(xs[a] - xs[o], ys[a] - ys[o]));
    }
  }
  const g: EdgeGraph = {
    n: keep.length, x: Float32Array.from(xs), y: Float32Array.from(ys),
    ea: Uint32Array.from(ea), eb: Uint32Array.from(eb), len: Float32Array.from(len), geo: Float32Array.from(geo),
  };
  return {
    g, res: Float64Array.from(keep, (b) => res[b]), jobs: Float64Array.from(keep, (b) => jobs[b]),
    comp: largestComponent(g), step,
  };
}

/** Nodes of the largest connected component. */
export function largestComponent(g: EdgeGraph): Uint8Array {
  const parent = Int32Array.from({ length: g.n }, (_, i) => i);
  const find = (a: number): number => {
    while (parent[a] !== a) a = parent[a] = parent[parent[a]];
    return a;
  };
  for (let e = 0; e < g.ea.length; e++) {
    const a = find(g.ea[e]), b = find(g.eb[e]);
    if (a !== b) parent[a] = b;
  }
  const size = new Map<number, number>();
  for (let i = 0; i < g.n; i++) size.set(find(i), (size.get(find(i)) ?? 0) + 1);
  let best = -1, bestSize = 0;
  for (const [root, sz] of size) if (sz > bestSize) { best = root; bestSize = sz; }
  const out = new Uint8Array(g.n);
  for (let i = 0; i < g.n; i++) out[i] = find(i) === best ? 1 : 0;
  return out;
}

/** Nearest node of the largest component to a point. */
function nearestNode(grid: RegionGrid, x: number, y: number): number {
  let best = -1, bd = Infinity;
  for (let i = 0; i < grid.g.n; i++) {
    if (!grid.comp[i]) continue;
    const dd = (grid.g.x[i] - x) ** 2 + (grid.g.y[i] - y) ** 2;
    if (dd < bd) { bd = dd; best = i; }
  }
  return best;
}

/** Dijkstra with predecessor arcs and settle order, stopping at `limit`. */
function shortestTree(g: Csr, source: number, limit = Infinity) {
  const dist = new Float64Array(g.n).fill(Infinity);
  const predArc = new Int32Array(g.n).fill(-1);
  const order: number[] = [];
  const heap = new Heap();
  dist[source] = 0;
  heap.push(source, 0);
  while (heap.size) {
    const [v, dv] = heap.pop();
    if (dv > dist[v]) continue;
    order.push(v);
    for (let k = g.offsets[v]; k < g.offsets[v + 1]; k++) {
      const t = g.targets[k];
      const nd = dv + g.lengths[k];
      if (nd < dist[t] && nd <= limit) { dist[t] = nd; predArc[t] = k; heap.push(t, nd); }
    }
  }
  return { dist, predArc, order };
}

// ------------------------------------------------------------------- 1. four-step baseline
interface Lines {
  segs: number[];
  load: number[];
  inputs: TransitNetwork['inputs'];
  pathLength?: number;
  iterations?: number;
}

/** Zones of the regional grid for the gravity model: square blocks of nodes, each
 *  represented by its busiest node. */
function zones(grid: RegionGrid) {
  const { g, res, jobs, comp } = grid;
  let area = 0;
  for (let i = 0; i < g.n; i++) if (comp[i]) area += grid.step * grid.step;
  const Z = Math.max(2 * grid.step, Math.sqrt(area / ZONES));
  const zoneOf = new Map<number, number>();
  const R: number[] = [], J: number[] = [], node: number[] = [], best: number[] = [];
  for (let i = 0; i < g.n; i++) {
    if (!comp[i]) continue;
    const key = Math.floor(g.x[i] / Z) * 100_000 + Math.floor(g.y[i] / Z);
    let z = zoneOf.get(key);
    if (z === undefined) { z = R.length; zoneOf.set(key, z); R.push(0); J.push(0); node.push(i); best.push(-1); }
    R[z] += res[i];
    J[z] += jobs[i];
    if (res[i] + jobs[i] > best[z]) { best[z] = res[i] + jobs[i]; node[z] = i; }
  }
  return { Z, R, J, node };
}

/**
 * The four-step baseline: gravity distribution between zones (production-constrained,
 * T_oj = R_o J_j d_oj^-gamma / sum_k J_k d_ok^-gamma), all-or-nothing assignment to shortest
 * paths, then lines on the most heavily loaded links up to `budgetKm`. Returns the edge loads
 * too, for tests.
 */
export function fourStep(grid: RegionGrid, decay: number, budgetKm: number): Lines & { edgeLoad: Float64Array; trips: number } {
  const { g } = grid;
  const csr = toCsr(g);
  const from = arcSources(csr);
  const { Z, R, J, node } = zones(grid);
  const nz = R.length;
  const edgeLoad = new Float64Array(g.ea.length);
  const acc = new Float64Array(g.n);
  const minD = Z / 2; // intrazonal and very short trips: no closer than half a zone
  let trips = 0;
  for (let o = 0; o < nz; o++) {
    if (!(R[o] > 0)) continue;
    const { dist, predArc, order } = shortestTree(csr, node[o]);
    let A = 0;
    for (let j = 0; j < nz; j++) if (J[j] > 0 && Number.isFinite(dist[node[j]])) A += J[j] * Math.max(dist[node[j]], minD) ** -decay;
    if (!(A > 0)) continue;
    acc.fill(0);
    for (let j = 0; j < nz; j++) {
      if (!(J[j] > 0) || !Number.isFinite(dist[node[j]])) continue;
      const T = (R[o] * J[j] * Math.max(dist[node[j]], minD) ** -decay) / A;
      trips += T;
      if (j !== o) acc[node[j]] += T; // trips within a zone stay off the lines
    }
    // Push trips back up the shortest-path tree: each node's load rides the arc that reached it.
    for (let t = order.length - 1; t > 0; t--) {
      const v = order[t];
      if (!(acc[v] > 0)) continue;
      const k = predArc[v];
      edgeLoad[csr.edge![k]] += acc[v];
      acc[from[k]] += acc[v];
    }
  }
  // Lines grow from the busiest link, always onto the busiest link that touches the network
  // so far, until the budget is spent: one continuous network, as a planner would draw it.
  let max = 0, first = -1;
  for (let e = 0; e < edgeLoad.length; e++) if (edgeLoad[e] > max) { max = edgeLoad[e]; first = e; }
  const segs: number[] = [], load: number[] = [];
  if (first >= 0) {
    const onNet = new Uint8Array(g.n), taken = new Uint8Array(g.ea.length);
    const frontier = new Heap();
    const reach = (v: number) => {
      if (onNet[v]) return;
      onNet[v] = 1;
      for (let k = csr.offsets[v]; k < csr.offsets[v + 1]; k++) {
        const e = csr.edge![k];
        if (!taken[e] && edgeLoad[e] > 0) frontier.push(e, -edgeLoad[e]);
      }
    };
    frontier.push(first, -max);
    let km = 0;
    while (frontier.size && km < budgetKm) {
      const [e] = frontier.pop();
      if (taken[e]) continue;
      taken[e] = 1;
      const a = g.ea[e], b = g.eb[e];
      segs.push(g.x[a], g.y[a], g.x[b], g.y[b]);
      load.push(edgeLoad[e] / max);
      km += g.geo[e] / 1000;
      reach(a);
      reach(b);
    }
  }
  // Mark the zones that generate or attract real travel (at least 5% of the busiest zone).
  let wmax = 0;
  for (let z = 0; z < nz; z++) wmax = Math.max(wmax, R[z] + J[z]);
  const inputs = node.flatMap((v, z) =>
    R[z] + J[z] >= 0.05 * wmax ? [{ x: g.x[v], y: g.y[v], kind: 'zone' as const, weight: R[z] + J[z] }] : []);
  return { segs, load, inputs, edgeLoad, trips };
}

// ------------------------------------------------------------------- 2. slime mould (Kay et al.)
/** The clean slate's mesh: its planned grid, 8-connected, around water and steep ground. */
const meshCache = new WeakMap<CellData, { csr: Csr; x: Float32Array; y: Float32Array }>();
function cellMesh(d: CellData): { csr: Csr; x: Float32Array; y: Float32Array } {
  const hit = meshCache.get(d);
  if (hit) return hit;
  const { nx, ny, cellSize } = d.manifest;
  const f = d.fields;
  const offsets = new Uint32Array(d.n + 1);
  const targets: number[] = [], lengths: number[] = [];
  const ok = (i: number) => f.water[i] < 0.6 && f.slope[i] < 20;
  for (let i = 0; i < d.n; i++) {
    const c = i % nx, r = (i / nx) | 0;
    if (ok(i))
      for (let dr = -1; dr <= 1; dr++)
        for (let dc = -1; dc <= 1; dc++) {
          if (!dr && !dc) continue;
          const cc = c + dc, rr = r + dr;
          if (cc < 0 || rr < 0 || cc >= nx || rr >= ny) continue;
          const j = rr * nx + cc;
          if (!ok(j)) continue;
          targets.push(j);
          lengths.push(cellSize * (dr && dc ? DIAG : 1));
        }
    offsets[i + 1] = targets.length;
  }
  const x = new Float32Array(d.n), y = new Float32Array(d.n);
  for (let i = 0; i < d.n; i++) { x[i] = ((i % nx) + 0.5) * cellSize; y[i] = (((i / nx) | 0) + 0.5) * cellSize; }
  const mesh = { csr: { n: d.n, offsets, targets: Uint32Array.from(targets), lengths: Float32Array.from(lengths) }, x, y };
  meshCache.set(d, mesh);
  return mesh;
}

/** Kay et al.'s population-density attractors: the densest spots, at least 1.2 km apart, one
 *  per ~10,000 residents (6 to 60). */
export function densityAttractors(d: CellData, s: PlanSnapshot): { x: number; y: number; w: number }[] {
  const { nx, ny, cellSize } = d.manifest;
  const sm = new Float32Array(d.n);
  let pop = 0;
  for (let i = 0; i < d.n; i++) {
    if (d.fields.city[i] < 0.5) continue;
    pop += s.residents[i];
    const c = i % nx, r = (i / nx) | 0;
    for (let dr = -2; dr <= 2; dr++)
      for (let dc = -2; dc <= 2; dc++) {
        const cc = c + dc, rr = r + dr;
        if (cc >= 0 && rr >= 0 && cc < nx && rr < ny) sm[i] += s.residents[rr * nx + cc];
      }
  }
  const want = Math.min(60, Math.max(6, Math.round(pop / 10_000)));
  const order = [...sm.keys()].filter((i) => sm[i] > 0).sort((a, b) => sm[b] - sm[a]);
  const out: { x: number; y: number; w: number }[] = [];
  for (const i of order) {
    if (out.length >= want) break;
    const x = ((i % nx) + 0.5) * cellSize, y = (((i / nx) | 0) + 0.5) * cellSize;
    if (out.some((a) => Math.hypot(a.x - x, a.y - y) < 1200)) continue;
    out.push({ x, y, w: sm[i] });
  }
  return out;
}

export function slimeMould(d: CellData, s: PlanSnapshot, p: number, attractors: 'centers' | 'density'): Lines {
  const pts = attractors === 'density'
    ? densityAttractors(d, s)
    : s.centers.map((c) => ({ x: c.x, y: c.y, w: c.tier === 'core' ? 3 : c.tier === 'town' ? 2 : 1 }));
  const inputs = pts.map((a) => ({ x: a.x, y: a.y, kind: 'attractor' as const, weight: a.w }));
  const K = pts.length;
  if (K < 2 || p < 1) return { segs: [], load: [], inputs };
  const { nx, ny, cellSize } = d.manifest;
  const cellOf = (x: number, y: number) =>
    Math.min(ny - 1, Math.max(0, Math.floor(y / cellSize))) * nx + Math.min(nx - 1, Math.max(0, Math.floor(x / cellSize)));
  // The mesh: today's streets for a repaired city; the planned grid for a clean slate or growth.
  let csr: Csr, X: Float32Array, Y: Float32Array, nodeOf: (cell: number) => number;
  if (s.plan === 'repair' && d.walk) {
    const w = d.walk;
    csr = { n: w.offsets.length - 1, offsets: w.offsets, targets: w.targets, lengths: w.lengths };
    X = new Float32Array(csr.n);
    Y = new Float32Array(csr.n);
    for (let i = 0; i < csr.n; i++) { X[i] = w.xy[2 * i]; Y[i] = w.xy[2 * i + 1]; }
    nodeOf = (cell) => w.cellNode[cell];
  } else {
    ({ csr, x: X, y: Y } = cellMesh(d));
    nodeOf = (cell) => cell;
  }
  const from = arcSources(csr);
  const src = pts.map((a) => nodeOf(cellOf(a.x, a.y)));
  const trees = src.map((v) => (v >= 0 ? shortestTree(csr, v, 12_000) : null));
  const D = (a: number, b: number) => (trees[a] && src[b] >= 0 ? trees[a]!.dist[src[b]] : Infinity);
  const pairs = new Set<number>();
  for (let a = 0; a < K; a++) {
    const near = [...Array(K).keys()].filter((b) => b !== a && Number.isFinite(D(a, b))).sort((u, v) => D(a, u) - D(a, v));
    for (const b of near.slice(0, Math.round(p))) pairs.add(Math.min(a, b) * K + Math.max(a, b));
  }
  // Nearest-neighbor links can leave islands of attractors; a minimum spanning tree over the
  // reachable pairs (Kruskal) joins them, so every attractor is on one network.
  const parent = Int32Array.from({ length: K }, (_, i) => i);
  const find = (a: number): number => { while (parent[a] !== a) a = parent[a] = parent[parent[a]]; return a; };
  for (const key of pairs) parent[find(Math.floor(key / K))] = find(key % K);
  const cand: [number, number, number][] = [];
  for (let a = 0; a < K; a++) for (let b = a + 1; b < K; b++) { const L = Math.min(D(a, b), D(b, a)); if (Number.isFinite(L)) cand.push([L, a, b]); }
  cand.sort((u, v) => u[0] - v[0]);
  for (const [, a, b] of cand) {
    const ra = find(a), rb = find(b);
    if (ra !== rb) { parent[ra] = rb; pairs.add(a * K + b); }
  }
  // Each mesh edge once, loaded by the number of attractor pairs whose walk uses it.
  const use = new Map<number, number>();
  for (const key of pairs) {
    const a = Math.floor(key / K), b = key % K;
    const tree = trees[a]!;
    for (let v = src[b]; v !== src[a] && tree.predArc[v] >= 0; v = from[tree.predArc[v]]) {
      const u = from[tree.predArc[v]];
      const ek = Math.min(u, v) * csr.n + Math.max(u, v);
      use.set(ek, (use.get(ek) ?? 0) + 1);
    }
  }
  let max = 1;
  for (const c of use.values()) max = Math.max(max, c);
  const segs: number[] = [], load: number[] = [];
  for (const [ek, c] of use) {
    const u = Math.floor(ek / csr.n), v = ek % csr.n;
    segs.push(X[u], Y[u], X[v], Y[v]);
    load.push(c / max);
  }
  return { segs, load, inputs };
}

// ------------------------------------------------------------------- 3. optimal transport (Leite & De Bacco)
export interface DmkResult {
  mu: Float64Array;
  flux: Float64Array;
  iterations: number;
}

/** Weighted Laplacian product y = L(w) x (+ a tiny shift that makes L positive definite). */
function laplacian(g: EdgeGraph, w: Float64Array, x: Float64Array, y: Float64Array, shift: number): void {
  for (let i = 0; i < g.n; i++) y[i] = shift * x[i];
  for (let e = 0; e < g.ea.length; e++) {
    const a = g.ea[e], b = g.eb[e];
    const v = w[e] * (x[a] - x[b]);
    y[a] += v;
    y[b] -= v;
  }
}

/** Jacobi-preconditioned conjugate gradients for L(w) u = f, warm-started from u. */
function solve(g: EdgeGraph, w: Float64Array, f: Float64Array, u: Float64Array, tol: number, maxIt: number): void {
  const n = g.n;
  const diag = new Float64Array(n);
  let wsum = 0;
  for (let e = 0; e < g.ea.length; e++) { diag[g.ea[e]] += w[e]; diag[g.eb[e]] += w[e]; wsum += w[e]; }
  const shift = 1e-9 * (wsum / Math.max(n, 1));
  for (let i = 0; i < n; i++) diag[i] += shift;
  const r = new Float64Array(n), z = new Float64Array(n), p = new Float64Array(n), q = new Float64Array(n);
  laplacian(g, w, u, q, shift);
  let bn = 0;
  for (let i = 0; i < n; i++) { r[i] = f[i] - q[i]; bn += f[i] * f[i]; }
  bn = Math.sqrt(bn) || 1;
  let rz = 0;
  for (let i = 0; i < n; i++) { z[i] = r[i] / diag[i]; p[i] = z[i]; rz += r[i] * z[i]; }
  for (let it = 0; it < maxIt; it++) {
    laplacian(g, w, p, q, shift);
    let pq = 0;
    for (let i = 0; i < n; i++) pq += p[i] * q[i];
    if (!(pq > 0)) break;
    const alpha = rz / pq;
    let rn = 0;
    for (let i = 0; i < n; i++) { u[i] += alpha * p[i]; r[i] -= alpha * q[i]; rn += r[i] * r[i]; }
    if (Math.sqrt(rn) < tol * bn) break;
    let rz2 = 0;
    for (let i = 0; i < n; i++) { z[i] = r[i] / diag[i]; rz2 += r[i] * z[i]; }
    const b = rz2 / rz;
    rz = rz2;
    for (let i = 0; i < n; i++) p[i] = z[i] + b * p[i];
  }
}

/**
 * Discrete Dynamic Monge-Kantorovich dynamics: conductivities grow on edges whose flux
 * exceeds them and decay elsewhere, toward mu_e = |F_e|^beta. `f` must sum to zero (sources
 * positive, sinks negative). The network has settled by about 40 steps of 0.5.
 */
export function dmk(g: EdgeGraph, f: Float64Array, beta: number, maxIt = 40, tau = 0.5): DmkResult {
  const E = g.ea.length;
  const mu = new Float64Array(E).fill(1);
  const w = new Float64Array(E);
  const flux = new Float64Array(E);
  const u = new Float64Array(g.n);
  let it = 0;
  for (; it < maxIt; it++) {
    let muMax = 0;
    for (let e = 0; e < E; e++) { w[e] = Math.max(mu[e], 1e-12) / g.len[e]; muMax = Math.max(muMax, mu[e]); }
    solve(g, w, f, u, 1e-6, 300);
    let change = 0;
    for (let e = 0; e < E; e++) {
      flux[e] = w[e] * (u[g.ea[e]] - u[g.eb[e]]);
      const next = mu[e] + tau * (Math.abs(flux[e]) ** beta - mu[e]);
      change = Math.max(change, Math.abs(next - mu[e]));
      mu[e] = next;
    }
    if (change < 1e-4 * muMax) { it++; break; }
  }
  return { mu, flux, iterations: it };
}

/** The destination for few origins and destinations: the core, or failing that the center
 *  with the most jobs within 1 km. */
function hubCenter(d: CellData, s: PlanSnapshot): ChosenCenter | null {
  const core = s.centers.find((c) => c.tier === 'core');
  if (core) return core;
  const { nx, cellSize } = d.manifest;
  let best: ChosenCenter | null = null, bj = -1;
  for (const c of s.centers) {
    let j = 0;
    for (let i = 0; i < d.n; i++) {
      const x = ((i % nx) + 0.5) * cellSize, y = (((i / nx) | 0) + 0.5) * cellSize;
      if (Math.hypot(x - c.x, y - c.y) <= 1000) j += jobsAt(d, s, i);
    }
    if (j > bj) { bj = j; best = c; }
  }
  return best;
}

/**
 * As in the paper, trips run from many origins to one destination, the main center: from the
 * other centers (each weighted by the residents nearer to it than to any other center), or
 * from every home on the grid.
 */
export function optimalTransport(d: CellData, s: PlanSnapshot, grid: RegionGrid, beta: number, od: 'centers' | 'distributed'): Lines {
  const { g, res, comp } = grid;
  const f = new Float64Array(g.n);
  const inputs: TransitNetwork['inputs'] = [];
  const dest = hubCenter(d, s);
  if (!dest) return { segs: [], load: [], inputs };
  const dn = nearestNode(grid, dest.x, dest.y);
  if (dn < 0) return { segs: [], load: [], inputs };
  let W = 0;
  if (od === 'distributed') {
    for (let i = 0; i < g.n; i++) if (comp[i] && i !== dn && res[i] > 0) W += res[i];
    if (!(W > 0)) return { segs: [], load: [], inputs };
    for (let i = 0; i < g.n; i++)
      if (comp[i] && i !== dn && res[i] > 0) {
        f[i] = res[i] / W;
        inputs.push({ x: g.x[i], y: g.y[i], kind: 'origin', weight: res[i] });
      }
  } else {
    const origins = s.centers.filter((c) => c !== dest);
    if (!origins.length) return { segs: [], load: [], inputs };
    const { nx, cellSize } = d.manifest;
    const w = new Float64Array(origins.length);
    for (let i = 0; i < d.n; i++) {
      if (!(s.residents[i] > 0) || d.fields.city[i] < 0.5) continue;
      const x = ((i % nx) + 0.5) * cellSize, y = (((i / nx) | 0) + 0.5) * cellSize;
      let best = -1, bd = Math.hypot(x - dest.x, y - dest.y);
      origins.forEach((c, k) => { const dd = Math.hypot(x - c.x, y - c.y); if (dd < bd) { bd = dd; best = k; } });
      if (best >= 0) w[best] += s.residents[i];
    }
    W = w.reduce((a, b) => a + b, 0);
    if (!(W > 0)) return { segs: [], load: [], inputs };
    origins.forEach((c, k) => {
      const v = nearestNode(grid, c.x, c.y);
      if (v >= 0 && v !== dn) f[v] += w[k] / W;
      inputs.push({ x: c.x, y: c.y, kind: 'origin', weight: w[k] });
    });
  }
  let sum = 0;
  for (let i = 0; i < g.n; i++) sum += f[i];
  f[dn] -= sum;
  inputs.push({ x: dest.x, y: dest.y, kind: 'destination', weight: W });
  const { mu, flux, iterations } = dmk(g, f, beta);
  let fmax = 0, mumax = 0;
  for (let e = 0; e < flux.length; e++) { fmax = Math.max(fmax, Math.abs(flux[e])); mumax = Math.max(mumax, mu[e]); }
  const segs: number[] = [], load: number[] = [];
  let pathLength = 0;
  if (fmax > 0)
    for (let e = 0; e < flux.length; e++) {
      const F = Math.abs(flux[e]);
      // The network is the support of the conductivity: edges the dynamics kept alive, with
      // at least 1% of the peak conductivity and flow (below that, the diffuse remainder
      // of flows the dynamics has not yet consolidated).
      if (mu[e] < SUPPORT * mumax || F < SUPPORT * fmax) continue;
      const a = g.ea[e], b = g.eb[e];
      segs.push(g.x[a], g.y[a], g.x[b], g.y[b]);
      load.push(F / fmax);
      pathLength += (g.geo[e] / 1000) * F;
    }
  return { segs, load, inputs, pathLength, iterations };
}

// ------------------------------------------------------------------- shared evaluation
/** Gini coefficient of non-negative values. */
export function gini(values: number[]): number {
  const v = values.filter((x) => x > 0).sort((a, b) => a - b);
  const n = v.length;
  if (n < 2) return 0;
  let cum = 0, sum = 0;
  for (let i = 0; i < n; i++) { cum += (i + 1) * v[i]; sum += v[i]; }
  return (2 * cum) / (n * sum) - (n + 1) / n;
}

/** The lines as a graph: nodes merged where segment ends meet; edge e is segment e. */
function lineGraph(segs: number[]): { g: EdgeGraph; csr: Csr; degree: Uint16Array } {
  const key = new Map<string, number>();
  const xs: number[] = [], ys: number[] = [];
  const node = (x: number, y: number) => {
    const k = `${Math.round(x)},${Math.round(y)}`;
    let v = key.get(k);
    if (v === undefined) { v = xs.length; key.set(k, v); xs.push(x); ys.push(y); }
    return v;
  };
  const m = segs.length / 4;
  const ea = new Uint32Array(m), eb = new Uint32Array(m), len = new Float32Array(m);
  for (let e = 0; e < m; e++) {
    ea[e] = node(segs[4 * e], segs[4 * e + 1]);
    eb[e] = node(segs[4 * e + 2], segs[4 * e + 3]);
    len[e] = Math.hypot(segs[4 * e + 2] - segs[4 * e], segs[4 * e + 3] - segs[4 * e + 1]);
  }
  const g: EdgeGraph = { n: xs.length, x: Float32Array.from(xs), y: Float32Array.from(ys), ea, eb, len, geo: len };
  const degree = new Uint16Array(g.n);
  for (let e = 0; e < m; e++) if (ea[e] !== eb[e]) { degree[ea[e]]++; degree[eb[e]]++; }
  return { g, csr: toCsr(g), degree };
}

/** Stops: every end and branch point, then the busiest line nodes at least STOP_SPACING apart. */
function placeStops(g: EdgeGraph, degree: Uint16Array, nodeLoad: Float64Array): number[] {
  const order = [...Array(g.n).keys()].filter((v) => degree[v] > 0).sort((a, b) =>
    Number(degree[b] !== 2) - Number(degree[a] !== 2) || nodeLoad[b] - nodeLoad[a]);
  const cell = STOP_SPACING;
  const buckets = new Map<string, number[]>();
  const out: number[] = [];
  for (const v of order) {
    const x = g.x[v], y = g.y[v];
    const cx = Math.floor(x / cell), cy = Math.floor(y / cell);
    const gap = degree[v] !== 2 ? cell / 3 : cell * 0.9;
    let near = false;
    for (let dx = -1; dx <= 1 && !near; dx++)
      for (let dy = -1; dy <= 1 && !near; dy++)
        for (const s of buckets.get(`${cx + dx},${cy + dy}`) ?? [])
          if (Math.hypot(out[2 * s] - x, out[2 * s + 1] - y) < gap) { near = true; break; }
    if (near) continue;
    const k = `${cx},${cy}`;
    if (!buckets.has(k)) buckets.set(k, []);
    buckets.get(k)!.push(out.length / 2);
    out.push(x, y);
  }
  return out;
}

/** Share of residents within `reach` m of any of the points. */
function coverage(d: CellData, s: PlanSnapshot, pts: number[], reach: number): number {
  const { nx, ny, cellSize } = d.manifest;
  const mask = new Uint8Array(d.n);
  for (let j = 0; j < pts.length; j += 2) {
    const c = Math.floor(pts[j] / cellSize), r = Math.floor(pts[j + 1] / cellSize);
    if (c >= 0 && r >= 0 && c < nx && r < ny) mask[r * nx + c] = 1;
  }
  const dist = greenDistance(d, mask);
  let near = 0, all = 0;
  for (let i = 0; i < d.n; i++) {
    if (d.fields.city[i] < 0.5) continue;
    all += s.residents[i];
    if (dist[i] <= reach) near += s.residents[i];
  }
  return all > 0 ? near / all : 0;
}

/**
 * Door-to-door time between the main centers (walk to the nearest line node, ride, walk off;
 * or walk the whole way, if that is quicker or the network does not join them), the share of
 * center pairs the network joins, and the mean relative rise in that time when one link
 * fails (Kay et al.'s vulnerability; a pair cut off falls back to walking).
 */
function travelAndVulnerability(s: PlanSnapshot, lg: ReturnType<typeof lineGraph>, loads: number[]) {
  const { g, csr } = lg;
  const tiers = { core: 0, town: 1, neighborhood: 2 };
  const hubs = [...s.centers].sort((a, b) => tiers[a.tier] - tiers[b.tier]).slice(0, HUBS);
  if (hubs.length < 2 || g.n < 2) return { travelMin: 0, vulnerability: 0, connected: 0 };
  const attach = hubs.map((h) => {
    let best = 0, bd = Infinity;
    for (let v = 0; v < g.n; v++) { const dd = Math.hypot(g.x[v] - h.x, g.y[v] - h.y); if (dd < bd) { bd = dd; best = v; } }
    return { node: best, walk: bd };
  });
  const walkMin = (m: number) => (m / 1000 / WALK_KMH) * 60;
  const meanTime = (skipEdge: number) => {
    let sum = 0, pairs = 0, joined = 0;
    for (let a = 0; a < hubs.length; a++) {
      const dist = new Float64Array(g.n).fill(Infinity);
      const heap = new Heap();
      dist[attach[a].node] = 0;
      heap.push(attach[a].node, 0);
      while (heap.size) {
        const [v, dv] = heap.pop();
        if (dv > dist[v]) continue;
        for (let k = csr.offsets[v]; k < csr.offsets[v + 1]; k++) {
          if (csr.edge![k] === skipEdge) continue;
          const t = csr.targets[k], nd = dv + csr.lengths[k];
          if (nd < dist[t]) { dist[t] = nd; heap.push(t, nd); }
        }
      }
      for (let b = a + 1; b < hubs.length; b++) {
        const ride = dist[attach[b].node];
        const walk = walkMin(CIRCUITY * Math.hypot(hubs[a].x - hubs[b].x, hubs[a].y - hubs[b].y));
        let t = walk;
        if (Number.isFinite(ride)) {
          joined++;
          t = Math.min(walk, (ride / 1000 / TRANSIT_KMH) * 60 + walkMin(CIRCUITY * (attach[a].walk + attach[b].walk)));
        }
        sum += t;
        pairs++;
      }
    }
    return { mean: sum / pairs, joined: joined / pairs };
  };
  const base = meanTime(-1);
  if (!(base.mean > 0) || !g.ea.length) return { travelMin: base.mean, vulnerability: 0, connected: base.joined };
  // Fail links spread across the load ranking, busiest to quietest.
  const ranked = [...Array(g.ea.length).keys()].sort((a, b) => loads[b] - loads[a]);
  const step = Math.max(1, ranked.length / VULN_LINKS);
  let rise = 0, tried = 0;
  for (let t = 0; t < ranked.length; t += step) { rise += meanTime(ranked[Math.floor(t)]).mean / base.mean - 1; tried++; }
  return { travelMin: base.mean, vulnerability: tried ? rise / tried : 0, connected: base.joined };
}

function evaluate(d: CellData, s: PlanSnapshot, generator: Generator, lines: Lines, t0: number): Omit<TransitNetwork, 'settings'> {
  const lg = lineGraph(lines.segs);
  const nodeLoad = new Float64Array(lg.g.n);
  for (let e = 0; e < lines.load.length; e++) {
    nodeLoad[lg.g.ea[e]] = Math.max(nodeLoad[lg.g.ea[e]], lines.load[e]);
    nodeLoad[lg.g.eb[e]] = Math.max(nodeLoad[lg.g.eb[e]], lines.load[e]);
  }
  const stops = placeStops(lg.g, lg.degree, nodeLoad);
  let km = 0;
  for (let e = 0; e < lg.g.len.length; e++) km += lg.g.len[e] / 1000;
  let branch = 0, nodes = 0;
  for (let v = 0; v < lg.g.n; v++) if (lg.degree[v]) { nodes++; if (lg.degree[v] >= 3) branch++; }
  const tv = travelAndVulnerability(s, lg, lines.load);
  return {
    generator, segs: lines.segs, load: lines.load, stops, inputs: lines.inputs,
    metrics: {
      km, stops: stops.length / 2, coverage: coverage(d, s, stops, 400), travelMin: tv.travelMin,
      vulnerability: tv.vulnerability, connected: tv.connected, gini: gini(lines.load), branching: nodes ? branch / nodes : 0,
      pathLength: lines.pathLength, iterations: lines.iterations,
    },
    ms: performance.now() - t0,
  };
}

/** The settings a generator reads, as a key: a network is current while this is unchanged. */
export function settingsKey(g: Generator, n: Params['network']): string {
  if (g === 'fourstep') return `${n.decay}|${n.budgetKm}`;
  if (g === 'slime') return `${n.proximity}|${n.attractors}`;
  return `${n.beta}|${n.od}`;
}

/** One generator's network for a plan. */
export function planNetwork(d: CellData, s: PlanSnapshot, p: Params, generator: Generator, grid?: RegionGrid): TransitNetwork {
  const t0 = performance.now();
  const n = p.network;
  let lines: Lines;
  if (generator === 'slime') lines = slimeMould(d, s, n.proximity, n.attractors);
  else {
    grid ??= regionGrid(d, s);
    lines = generator === 'fourstep' ? fourStep(grid, n.decay, n.budgetKm) : optimalTransport(d, s, grid, n.beta, n.od);
  }
  return { ...evaluate(d, s, generator, lines, t0), settings: settingsKey(generator, n) };
}

/** All three generators for a plan, the active one first. */
export function planTransport(d: CellData, s: PlanSnapshot, p: Params): TransitPlans {
  const grid = regionGrid(d, s);
  const active = p.network.generator;
  const networks: TransitPlans['networks'] = {};
  for (const gen of [active, ...GENERATORS.filter((x) => x !== active)]) networks[gen] = planNetwork(d, s, p, gen, grid);
  return { active, networks };
}
