/**
 * Transportation layer: a transit network designed for the plan on the map, rebuilt whenever
 * the plan changes (a repaired city, a clean slate or a grown city). Three generators, each with its own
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
 * One more setting is shared by all three (issue #29): the network's topology, from 0 (every
 * crosstown trip goes through the core: hub and spoke) to 1 (hubs linked directly to each
 * other: a wheel of ring links and spokes). The four-step model routes a share 1 - t of each
 * trip through the core; the slime mold joins every attractor to the core and adds ring and
 * nearest-neighbor links up to a length that grows with t; optimal transport mixes flow to the
 * core with flows to every hub (a multi-commodity problem with shared conductivities).
 *
 * Networks serve the city (issue #75): trips, attractors, origins and destinations come from the
 * city's cells alone, in every generator and every plan. Lines need not obey the city limits,
 * though: the routing grid keeps a band of land (`BAND`) around the city, so a line may leave
 * it to take the better path between two places inside it. Nothing reaches for neighboring
 * towns or the map edge. (The regional reach of issue #40 and the gateways of issue #70, which
 * drew lines out to them, were dropped; the manifest still lists `gateways`, unused here.)
 *
 * Pure functions over typed arrays, so it runs in the worker and in tests.
 */

import type { CellData, ChosenCenter, Params, ScaffoldNetwork, ScaffoldParams, SimResult } from '../types';
import { HOUSING, PER_RESIDENT, SHORT_WALK, WALK_DETOUR, WALKABLE, ZONE_STANDARDS } from './standards';
import { isCityCell } from './today';
import { Heap } from './network';
import { type LineIndex, PRIOR_DISCOUNT, frequentIndex, keepFrequent, nodesAlong, priorGrid, scaffoldNetwork, scaffoldUse } from './scaffold';
import { type Fallbacks, type Routable, arcCosts, followThoroughfares, noStopPoints, snapToThoroughfare } from './thoroughfare';
import { gini } from './math';
import { civicExempt } from './civic';
import { stopDistances, streetLayout } from './newCity';
import { travelMeters } from './overlays/access';

export type Generator = 'fourstep' | 'slime' | 'ot';
export const GENERATORS: Generator[] = ['fourstep', 'slime', 'ot'];

/** About the most nodes in the routing grid, which coarsens to fit. Part cells at the edge can take it slightly over. */
export const GRID_NODES = 1600;
/** About the most gravity-model zones. Blocks are sized by area, so part blocks at the edge add some (164 to 182 in the prebuilt cities). */
export const ZONES = 150;
/** Target distance between stops on a designed line (m). Planned corridors (rail or rapid bus) use 600 and neighborhood buses 400: faster lines stop less often. */
export const STOP_SPACING = 500;
/** Band (m) of land around the city that the routing grid keeps, so lines can cut across the
 *  limits where that is shorter: about two stop spacings, wide enough to take a corner of the
 *  limits or round an enclave, too narrow to reach another town. */
export const BAND = 1000;
/** Speeds (km/h) for travel times: in-vehicle including stops, and walking to the line. */
export const TRANSIT_KMH = 22;
export const WALK_KMH = 4.8;
/** Hubs used for travel time and vulnerability, and links removed for vulnerability, at most. */
const HUBS = 16;
/** The four-step line budget is spent on routed length (issue #94): most routings tried, and the share of the budget that is close enough. */
const ROUTE_TRIES = 4;
const ROUTE_TOL = 0.03;
const VULN_LINKS = 40;
const DIAG = Math.SQRT2;
/** Share of the peak conductivity and flow an edge needs to count as part of the OT network. */
export const SUPPORT = 0.01;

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
  /** Mean door-to-door time between hubs away from the core (minutes): the trips a wheel speeds up. */
  crosstownMin: number;
  /** Share of the crosstown trips that ride transit, not walk, that go through the core: each is a transfer there. */
  throughCore: number;
  /** Mean rise in center-to-center time when one of the links at the core fails. */
  coreVulnerability: number;
  /** Optimal transport only: mean length of a trip over the flows, sum_k sum_e l_e |F_ke| over the trips (km), and the DMK iterations run. */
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
  /** 1 for a segment on a crosstown (ring) link, 0 for a spoke or a line at the core. */
  ring: number[];
  /** The core: where trips routed through the center transfer. */
  core: { x: number; y: number } | null;
  /** What the generator was built from, for the map. */
  inputs: { x: number; y: number; kind: InputKind; weight: number }[];
  metrics: TransitMetrics;
  /** How often routing fell back to a straight link where no street route existed (repaired cities only; issue #85). Not shown in the app: a check
   *  for tests. It counts street pieces for the slime mold and grid links for the other two. */
  fallbacks?: Fallbacks;
  /** The scaffold options (#160) were on: the length shared with today's frequent lines, and the length that is new. */
  scaffold?: ScaffoldNetwork;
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
 *  (repair), or the floor area not housing residents and the jobs kept on civic land (clean slate, growth). */
export function jobsAt(d: CellData, s: PlanSnapshot, i: number): number {
  if (s.plan !== 'repair') {
    const f = d.fields, kept = isCityCell(f.city[i]) ? civicExempt(f, i) : 0;
    const resFloor = (s.residents[i] - kept * f.pop0[i]) * PER_RESIDENT;
    return Math.max(0, s.newFloor[i] - resFloor) / HOUSING.m2PerJob + kept * f.jobs0[i];
  }
  const std = ZONE_STANDARDS[s.zone[i]];
  const add = s.newFloor[i] > 0 && std ? (s.newFloor[i] * (1 - std.resShare)) / HOUSING.m2PerJob : 0;
  return d.fields.jobs0[i] + add;
}

/** Residents of a cell for the network: the plan's in the city, none beyond it. */
export function cityResidents(d: CellData, s: PlanSnapshot, i: number): number {
  return isCityCell(d.fields.city[i]) ? s.residents[i] : 0;
}

/** Jobs of a cell for the network: the plan's in the city, none beyond it. */
export function cityJobs(d: CellData, s: PlanSnapshot, i: number): number {
  return isCityCell(d.fields.city[i]) ? jobsAt(d, s, i) : 0;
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

/**
 * The cells the network may use: the city's (more than half inside the limits) and every cell
 * within `BAND` m of one. Slightly generous: a cell counts when its center is in reach.
 */
export function cityBand(d: CellData): Uint8Array {
  const { nx, ny, cellSize } = d.manifest;
  const out = new Uint8Array(d.n);
  const reach = Math.ceil(BAND / cellSize);
  const offs: [number, number][] = [];
  for (let dr = -reach; dr <= reach; dr++)
    for (let dc = -reach; dc <= reach; dc++) if (Math.hypot(dr, dc) * cellSize <= BAND) offs.push([dc, dr]);
  for (let i = 0; i < d.n; i++) {
    if (!isCityCell(d.fields.city[i])) continue;
    const c = i % nx, r = (i / nx) | 0;
    for (const [dc, dr] of offs) {
      const cc = c + dc, rr = r + dr;
      if (cc >= 0 && rr >= 0 && cc < nx && rr < ny) out[rr * nx + cc] = 1;
    }
  }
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
 * The routing grid: cells grouped into k x k blocks (at most GRID_NODES of them in the city
 * and its band), each joined to its 8 neighbors. The grid keeps the city's blocks and a band
 * of `BAND` m around them, so a line may leave the limits where that is the better path, but
 * no node lies farther out. Only the city's homes and jobs are demand. Routing costs are
 * stretched by slope, water and the plan's hazard penalty, so lines prefer easy, safe ground
 * and cross water only where they must.
 */
export function regionGrid(d: CellData, s: PlanSnapshot): RegionGrid {
  const { nx, ny, cellSize } = d.manifest;
  const f = d.fields;
  // Size the blocks by the cells the grid keeps: the city and its band.
  const inBand = cityBand(d);
  let active = 0;
  for (let i = 0; i < d.n; i++) if (inBand[i]) active++;
  const k = Math.max(1, Math.ceil(Math.sqrt(active / GRID_NODES)));
  const bx = Math.ceil(nx / k), by = Math.ceil(ny / k);
  const nb = bx * by;
  const res = new Float64Array(nb), jobs = new Float64Array(nb);
  const cells = new Uint16Array(nb), kept = new Uint16Array(nb), water = new Float32Array(nb);
  const slope = new Float32Array(nb), pen = new Float32Array(nb), sx = new Float64Array(nb), sy = new Float64Array(nb);
  for (let i = 0; i < d.n; i++) {
    const c = i % nx, r = (i / nx) | 0;
    const b = ((r / k) | 0) * bx + ((c / k) | 0);
    cells[b]++;
    if (inBand[i]) kept[b]++;
    water[b] += f.water[i];
    slope[b] += f.slope[i];
    pen[b] += s.penalty[i];
    // A node sits at the mean of the block's cells that are in the band, so it is in the band.
    if (inBand[i]) { sx[b] += (c + 0.5) * cellSize; sy[b] += (r + 0.5) * cellSize; }
    res[b] += cityResidents(d, s, i);
    jobs[b] += cityJobs(d, s, i);
  }
  const id = new Int32Array(nb).fill(-1);
  const xs: number[] = [], ys: number[] = [], cost: number[] = [], keep: number[] = [];
  for (let b = 0; b < nb; b++) {
    if (!cells[b] || !kept[b]) continue;
    const w = water[b] / cells[b];
    if (w > 0.85) continue; // open water: no line across a lake or bay
    id[b] = keep.length;
    keep.push(b);
    xs.push(sx[b] / kept[b]);
    ys.push(sy[b] / kept[b]);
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
  /** Line nodes that cannot host a stop (motorways, nodes off the walk graph; flat [x, y, ...]). */
  noStop?: number[];
  fallbacks?: Fallbacks;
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
export function fourStep(grid: RegionGrid, decay: number, budgetKm: number, topology = 1, hub = -1, route?: (l: Lines) => Lines):
  Lines & { edgeLoad: Float64Array; trips: number } {
  const { g } = grid;
  const csr = toCsr(g);
  const from = arcSources(csr);
  const { Z, R, J, node } = zones(grid);
  const nz = R.length;
  const edgeLoad = new Float64Array(g.ea.length);
  const acc = new Float64Array(g.n);
  // Topology: a share 1 - t of each trip transfers at the core, riding origin -> core on the
  // origin's tree and core -> destination on the core's own tree (pushed up once, at the end).
  const via = hub >= 0 && topology < 1 ? 1 - Math.max(0, topology) : 0;
  const hubTree = via > 0 ? shortestTree(csr, hub) : null;
  const accHub = new Float64Array(g.n);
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
      if (j === o) continue; // trips within a zone stay off the lines
      if (hubTree && node[o] !== hub && node[j] !== hub && Number.isFinite(dist[hub]) && Number.isFinite(hubTree.dist[node[j]])) {
        acc[hub] += via * T;
        accHub[node[j]] += via * T;
        acc[node[j]] += (1 - via) * T;
      } else acc[node[j]] += T;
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
  if (hubTree)
    for (let t = hubTree.order.length - 1; t > 0; t--) {
      const v = hubTree.order[t];
      if (!(accHub[v] > 0)) continue;
      const k = hubTree.predArc[v];
      edgeLoad[csr.edge![k]] += accHub[v];
      accHub[from[k]] += accHub[v];
    }
  // Lines grow from the busiest link, always onto the busiest link that touches the network
  // so far, until the budget is spent: one continuous network, as a planner would draw it.
  let max = 0, first = -1;
  for (let e = 0; e < edgeLoad.length; e++) if (edgeLoad[e] > max) { max = edgeLoad[e]; first = e; }
  const select = (budget: number): { segs: number[]; load: number[] } => {
    const segs: number[] = [], load: number[] = [];
    if (first < 0) return { segs, load };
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
    while (frontier.size && km < budget) {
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
    return { segs, load };
  };
  // The budget is the length of the lines as drawn. Where the lines are then laid onto real
  // streets (`route`), those run longer than the grid's straight links (issue #94), so the
  // straight length spent is scaled by the measured detour and the selection redone until the
  // routed length is within a few percent of the budget (at most ROUTE_TRIES routings).
  let chosen: Lines = { ...select(budgetKm), inputs: [] };
  if (route) {
    const lengthOf = (l: { segs: number[] }) => {
      let m = 0;
      for (let j = 0; j < l.segs.length; j += 4) m += Math.hypot(l.segs[j + 2] - l.segs[j], l.segs[j + 3] - l.segs[j + 1]) / 1000;
      return m;
    };
    let spend = budgetKm, best: Lines | null = null, bestErr = Infinity;
    for (let t = 0; t < ROUTE_TRIES; t++) {
      const routed = route(t === 0 ? chosen : { ...select(spend), inputs: [] });
      const km = lengthOf(routed);
      const err = Math.abs(km - budgetKm) / budgetKm;
      if (err < bestErr) { bestErr = err; best = routed; }
      if (err < ROUTE_TOL || !(km > 0)) break;
      spend *= budgetKm / km;
    }
    chosen = best!;
  }
  const { segs, load } = chosen;
  // Mark the zones that generate or attract real travel (at least 5% of the busiest zone).
  let wmax = 0;
  for (let z = 0; z < nz; z++) wmax = Math.max(wmax, R[z] + J[z]);
  const inputs = node.flatMap((v, z) =>
    R[z] + J[z] >= 0.05 * wmax ? [{ x: g.x[v], y: g.y[v], kind: 'zone' as const, weight: R[z] + J[z] }] : []);
  return { ...chosen, segs, load, inputs, edgeLoad, trips };
}

// ------------------------------------------------------------------- 2. slime mold (Kay et al.)
/** The clean slate's mesh: its planned grid, 8-connected, around water and steep ground, over
 *  the city and its band. */
const meshCache = new WeakMap<CellData, { csr: Csr; x: Float32Array; y: Float32Array }>();
function cellMesh(d: CellData): { csr: Csr; x: Float32Array; y: Float32Array } {
  const hit = meshCache.get(d);
  if (hit) return hit;
  const { nx, ny, cellSize } = d.manifest;
  const f = d.fields;
  const offsets = new Uint32Array(d.n + 1);
  const targets: number[] = [], lengths: number[] = [];
  const inBand = cityBand(d);
  const ok = (i: number) => inBand[i] === 1 && f.water[i] < WALKABLE.water && f.slope[i] < WALKABLE.slope;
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
    const here = cityResidents(d, s, i);
    pop += here;
    if (!(here > 0)) continue;
    const c = i % nx, r = (i / nx) | 0;
    // Spread each cell's residents over its 5 x 5 neighborhood (the smoothed density).
    for (let dr = -2; dr <= 2; dr++)
      for (let dc = -2; dc <= 2; dc++) {
        const cc = c + dc, rr = r + dr;
        if (cc >= 0 && rr >= 0 && cc < nx && rr < ny) sm[rr * nx + cc] += here;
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

/**
 * The centers the network connects. A repaired city and a clean slate have a lattice of
 * centers. A grown city has only its seeds (3 by default; a seedless model finds a few more),
 * so a network built on them alone joins the seeds and leaves the grown area unserved (issue
 * #93). For growth, the seeds are kept and the densest spots of the grown city (the density
 * attractors, at least 1.2 km from every center) are added as neighborhood hubs, up to one
 * hub per 10,000 residents (6 to 60 in all).
 */
export function networkCenters(d: CellData, s: PlanSnapshot): ChosenCenter[] {
  if (s.plan !== 'growth') return s.centers;
  const out = [...s.centers];
  const want = Math.min(60, Math.max(6, Math.round(Array.from(s.residents).reduce((a, b, i) => a + (isCityCell(d.fields.city[i]) ? b : 0), 0) / 10_000)));
  for (const a of densityAttractors(d, s)) {
    if (out.length >= want) break;
    if (out.some((c) => Math.hypot(c.x - a.x, c.y - a.y) < 1200)) continue;
    out.push({ id: `n${out.length}`, index: -1, name: `Hub ${out.length}`, tier: 'neighborhood', x: a.x, y: a.y, duPerAcre: 0, duPerAcreBefore: 0 });
  }
  return out;
}

/** Ring members at most this many; attractors this close to the core are not on the ring. */
const RING_MAX = 8;
const CORE_REACH = 1500;

/**
 * Kay et al.'s refinement, with a topology t: every attractor is joined to the core (the
 * spokes); then ring links through the outer hubs in angular order around the core, and links
 * to each attractor's p nearest neighbors, are added shortest first: a share t of them (all at
 * t = 1; none at t = 0, a star).
 */
export function slimeMold(
  d: CellData, s: PlanSnapshot, p: number, attractors: 'centers' | 'density', topology = 1, prior?: { idx: LineIndex; strength: number },
): Lines {
  const pts = attractors === 'density'
    ? densityAttractors(d, s)
    : s.centers.map((c) => ({ x: c.x, y: c.y, w: c.tier === 'core' ? 3 : c.tier === 'town' ? 2 : 1, town: c.tier === 'town' }));
  const inputs = pts.map((a) => ({ x: a.x, y: a.y, kind: 'attractor' as const, weight: a.w }));
  const K = pts.length;
  if (K < 2 || p < 1) return { segs: [], load: [], inputs };
  const { nx, ny, cellSize } = d.manifest;
  const cellOf = (x: number, y: number) =>
    Math.min(ny - 1, Math.max(0, Math.floor(y / cellSize))) * nx + Math.min(nx - 1, Math.max(0, Math.floor(x / cellSize)));
  // The mesh: today's streets for a repaired city; the planned grid for a clean slate or growth.
  let csr: Csr, X: Float32Array, Y: Float32Array, nodeOf: (cell: number) => number;
  // Lines in a repaired city follow today's thoroughfares (issue #51): the search runs on a cost
  // that favors arterials and collectors, and each attractor joins the street network at a
  // thoroughfare node. Without street classes (older bundles) it runs on plain lengths.
  let snapPoint: ((a: { x: number; y: number }) => number) | null = null;
  // Since bundle format 2 the lines run on the vehicle layer (issue #85), which stays one network
  // where the walk graph's roads break; older bundles route on the walk graph.
  const road: Routable | undefined = s.plan === 'repair' ? d.road ?? d.walk : undefined;
  let onRoad = false;
  if (road) {
    const w = road;
    onRoad = w === d.road;
    csr = { n: w.offsets.length - 1, offsets: w.offsets, targets: w.targets, lengths: arcCosts(w) };
    if (w.cls) snapPoint = onRoad ? (a) => { const v = snapToThoroughfare(w, a.x, a.y); return v >= 0 ? v : snapToThoroughfare(w, a.x, a.y, 1000); } : (a) => snapToThoroughfare(w, a.x, a.y);
    X = new Float32Array(csr.n);
    Y = new Float32Array(csr.n);
    for (let i = 0; i < csr.n; i++) { X[i] = w.xy[2 * i]; Y[i] = w.xy[2 * i + 1]; }
    // The streets beyond the city's band are closed: no path leaves it (the arcs cost infinity).
    const inBand = cityBand(d);
    const open = Uint8Array.from({ length: csr.n }, (_, i) => inBand[cellOf(X[i], Y[i])]);
    const lengths = Float32Array.from(csr.lengths);
    for (let v = 0; v < csr.n; v++)
      for (let k = csr.offsets[v]; k < csr.offsets[v + 1]; k++) if (!open[v] || !open[csr.targets[k]]) lengths[k] = Infinity;
    // Scaffold prior (#160): streets along today's frequent lines cost less, so the shortest walks follow them.
    if (prior && prior.strength > 0) {
      const along = nodesAlong(X, Y, prior.idx);
      for (let v = 0; v < csr.n; v++)
        for (let k = csr.offsets[v]; k < csr.offsets[v + 1]; k++) if (along[v] && along[csr.targets[k]]) lengths[k] *= 1 - PRIOR_DISCOUNT * prior.strength;
    }
    csr = { ...csr, lengths };
    nodeOf = onRoad ? () => -1 : (cell) => d.walk!.cellNode[cell];
  } else {
    ({ csr, x: X, y: Y } = cellMesh(d));
    nodeOf = (cell) => cell;
  }
  const from = arcSources(csr);
  const src = pts.map((a) => {
    const v = snapPoint ? snapPoint(a) : -1;
    return v >= 0 ? v : nodeOf(cellOf(a.x, a.y));
  });
  // The core is the attractor at the network's hub, or the one nearest to it. The ring runs
  // through the towns (or the heaviest outer peaks) in angular order around it.
  const hub = hubCenter(d, s);
  let core = 0;
  if (hub) pts.forEach((a, k) => { if (Math.hypot(a.x - hub.x, a.y - hub.y) < Math.hypot(pts[core].x - hub.x, pts[core].y - hub.y)) core = k; });
  const outer = [...Array(K).keys()].filter((k) => k !== core
    && Math.hypot(pts[k].x - pts[core].x, pts[k].y - pts[core].y) > CORE_REACH);
  const towns = outer.filter((k) => (pts[k] as { town?: boolean }).town);
  const ring = (towns.length >= 2 ? towns : outer.sort((a, b) => pts[b].w - pts[a].w)).slice(0, RING_MAX)
    .sort((a, b) => Math.atan2(pts[a].y - pts[core].y, pts[a].x - pts[core].x) - Math.atan2(pts[b].y - pts[core].y, pts[b].x - pts[core].x));
  // The core's and the ring's trees reach the whole mesh; the others stop at 12 km.
  const far = new Set([core, ...ring]);
  const trees = src.map((v, k) => (v >= 0 ? shortestTree(csr, v, far.has(k) ? Infinity : 12_000) : null));
  const D = (a: number, b: number) => Math.min(
    trees[a] && src[b] >= 0 ? trees[a]!.dist[src[b]] : Infinity, trees[b] && src[a] >= 0 ? trees[b]!.dist[src[a]] : Infinity);
  const key = (a: number, b: number) => Math.min(a, b) * K + Math.max(a, b);
  const pairs = new Set<number>();
  for (let k = 0; k < K; k++) if (k !== core && Number.isFinite(D(core, k))) pairs.add(key(core, k));
  const extra: [number, number][] = [];
  // A closed ring through three or more hubs; with two, one link between them.
  for (let j = 0; j < (ring.length > 2 ? ring.length : ring.length - 1); j++) extra.push([ring[j], ring[(j + 1) % ring.length]]);
  for (let a = 0; a < K; a++) {
    const near = [...Array(K).keys()].filter((b) => b !== a && Number.isFinite(D(a, b))).sort((u, v) => D(a, u) - D(a, v));
    for (const b of near.slice(0, Math.round(p))) extra.push([a, b]);
  }
  // The blend keeps the shortest share t of these links: crosstown links only between near neighbors.
  const reachable = extra.filter(([a, b]) => Number.isFinite(D(a, b))).sort((u, v) => D(u[0], u[1]) - D(v[0], v[1]));
  const keep = Math.round(Math.min(1, Math.max(0, topology)) * reachable.length);
  for (const [a, b] of reachable.slice(0, keep)) pairs.add(key(a, b));
  // Nearest-neighbor links can leave islands of attractors; a minimum spanning tree over the
  // reachable pairs (Kruskal) joins them, so every attractor is on one network.
  const parent = Int32Array.from({ length: K }, (_, i) => i);
  const find = (a: number): number => { while (parent[a] !== a) a = parent[a] = parent[parent[a]]; return a; };
  for (const k of pairs) parent[find(Math.floor(k / K))] = find(k % K);
  const cand: [number, number, number][] = [];
  for (let a = 0; a < K; a++) for (let b = a + 1; b < K; b++) { const L = Math.min(D(a, b), D(b, a)); if (Number.isFinite(L)) cand.push([L, a, b]); }
  cand.sort((u, v) => u[0] - v[0]);
  for (const [, a, b] of cand) {
    const ra = find(a), rb = find(b);
    if (ra !== rb) { parent[ra] = rb; pairs.add(key(a, b)); }
  }
  // Attractors the streets do not join (the band cuts them off, or the street graph has a gap)
  // are still part of the city: a straight link joins each such group to the nearest other one.
  const gaps: number[] = [];
  const at = (k: number): [number, number] => (src[k] >= 0 ? [X[src[k]], Y[src[k]]] : [pts[k].x, pts[k].y]);
  for (;;) {
    let bd = Infinity, ba = -1, bb = -1;
    for (let a = 0; a < K; a++)
      for (let b = a + 1; b < K; b++) {
        if (find(a) === find(b)) continue;
        const dd = Math.hypot(pts[a].x - pts[b].x, pts[a].y - pts[b].y);
        if (dd < bd) { bd = dd; ba = a; bb = b; }
      }
    if (ba < 0) break;
    parent[find(ba)] = find(bb);
    gaps.push(...at(ba), ...at(bb));
  }
  // Each mesh edge once, loaded by the number of attractor pairs whose walk uses it.
  const use = new Map<number, number>();
  for (const k of pairs) {
    // Walk the pair's path on whichever end's tree reaches the other.
    let a = Math.floor(k / K), b = k % K;
    if (!(trees[a] && Number.isFinite(trees[a]!.dist[src[b]]))) [a, b] = [b, a];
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
  // Gap links carry the least load drawn (the weakest segment's).
  let low = 1;
  for (const l of load) low = Math.min(low, l);
  for (let j = 0; j < gaps.length; j += 4) { segs.push(gaps[j], gaps[j + 1], gaps[j + 2], gaps[j + 3]); load.push(low); }
  const usedNodes = new Set<number>();
  for (const ek of use.keys()) { usedNodes.add(Math.floor(ek / csr.n)); usedNodes.add(ek % csr.n); }
  return {
    segs, load, inputs, fallbacks: { links: gaps.length / 4, of: load.length },
    ...(onRoad ? { noStop: noStopPoints(road!, usedNodes) } : {}),
  };
}

// ------------------------------------------------------------------- 3. optimal transport (Leite & De Bacco)
export interface DmkResult {
  mu: Float64Array;
  flux: Float64Array;
  iterations: number;
  /** Meters traveled by all the flows together (`scale` times the flow solved, per commodity). */
  meters: number;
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
/** Solver tolerance with several commodities: each is warm-started from the last iteration, and
 *  the shared conductivities need their flows only to a few digits. */
const MULTI_TOL = 1e-3;

export function dmk(g: EdgeGraph, f: Float64Array | Float64Array[], beta: number, maxIt = 40, tau = 0.5, mu0?: Float64Array, scale?: number[]): DmkResult {
  // Several commodities (one per destination) share the conductivities: each is solved on its
  // own, and an edge grows with the 2-norm of its fluxes (the multi-commodity dynamics of
  // Lonardi, Facca, Putti & De Bacco 2021). With one commodity the flux keeps its sign.
  const fs = Array.isArray(f) ? f : [f];
  const E = g.ea.length;
  const mu = mu0 ? Float64Array.from(mu0) : new Float64Array(E).fill(1);
  const w = new Float64Array(E);
  const flux = new Float64Array(E);
  const us = fs.map(() => new Float64Array(g.n));
  let it = 0;
  for (; it < maxIt; it++) {
    let muMax = 0;
    for (let e = 0; e < E; e++) { w[e] = Math.max(mu[e], 1e-12) / g.len[e]; muMax = Math.max(muMax, mu[e]); }
    flux.fill(0);
    fs.forEach((fk, k) => {
      const u = us[k];
      solve(g, w, fk, u, fs.length > 1 ? MULTI_TOL : 1e-6, 300);
      for (let e = 0; e < E; e++) {
        const F = w[e] * (u[g.ea[e]] - u[g.eb[e]]);
        flux[e] = fs.length === 1 ? F : flux[e] + F * F;
      }
    });
    if (fs.length > 1) for (let e = 0; e < E; e++) flux[e] = Math.sqrt(flux[e]);
    let change = 0;
    for (let e = 0; e < E; e++) {
      const next = mu[e] + tau * (Math.abs(flux[e]) ** beta - mu[e]);
      change = Math.max(change, Math.abs(next - mu[e]));
      mu[e] = next;
    }
    if (change < 1e-4 * muMax) { it++; break; }
  }
  // Meters each unit of flow travels, over all the commodities: flows that cross an edge in different directions both count.
  let meters = 0;
  us.forEach((u, k) => { for (let e = 0; e < E; e++) meters += (scale?.[k] ?? 1) * g.geo[e] * Math.abs(w[e] * (u[g.ea[e]] - u[g.eb[e]])); });
  return { mu, flux, iterations: it, meters };
}

/** The hub of the network, for every generator and figure: the core, or failing that the center with the most of the city's jobs within 1 km. */
function hubCenter(d: CellData, s: PlanSnapshot): ChosenCenter | null {
  const core = s.centers.find((c) => c.tier === 'core');
  if (core) return core;
  const { nx, cellSize } = d.manifest;
  let best: ChosenCenter | null = null, bj = -1;
  for (const c of s.centers) {
    let j = 0;
    for (let i = 0; i < d.n; i++) {
      const x = ((i % nx) + 0.5) * cellSize, y = (((i / nx) | 0) + 0.5) * cellSize;
      if (Math.hypot(x - c.x, y - c.y) <= 1000) j += cityJobs(d, s, i);
    }
    if (j > bj) { bj = j; best = c; }
  }
  return best;
}

/** At most this many hubs exchange trips in a wheel (the core and towns first); each one more
 *  is one more solve per iteration. */
const OT_HUBS = 8;

/**
 * As in the paper, trips run from many origins to one destination, the main center: from the
 * other centers (each weighted by the residents nearer to it than to any other center), or
 * from every home on the grid. With topology t > 0, a share t of the trips instead goes to
 * every hub in proportion to its catchment, one commodity per hub.
 */
export function optimalTransport(d: CellData, s: PlanSnapshot, grid: RegionGrid, beta: number, od: 'centers' | 'distributed', topology = 0, mu0?: Float64Array): Lines {
  const { g, res, comp } = grid;
  const inputs: TransitNetwork['inputs'] = [];
  const dest = hubCenter(d, s);
  if (!dest) return { segs: [], load: [], inputs };
  const dn = nearestNode(grid, dest.x, dest.y);
  if (dn < 0) return { segs: [], load: [], inputs };
  const t = Math.min(1, Math.max(0, topology));
  // The hubs: the destination first, then the other centers by tier (all of them, for the
  // single-destination problem; up to OT_HUBS when trips also go hub to hub).
  const tiers = { core: 0, town: 1, neighborhood: 2 };
  const others = s.centers.filter((c) => c !== dest).sort((a, b) => tiers[a.tier] - tiers[b.tier]);
  const hubs = [dest, ...others];
  const { nx, cellSize } = d.manifest;
  // Each hub's catchment: the residents nearer to it than to any other hub.
  const catchment = (list: ChosenCenter[]) => {
    const w = new Float64Array(list.length);
    for (let i = 0; i < d.n; i++) {
      if (!(cityResidents(d, s, i) > 0)) continue;
      const x = ((i % nx) + 0.5) * cellSize, y = (((i / nx) | 0) + 0.5) * cellSize;
      let best = 0, bd = Infinity;
      list.forEach((c, k) => { const dd = Math.hypot(x - c.x, y - c.y); if (dd < bd) { bd = dd; best = k; } });
      w[best] += cityResidents(d, s, i);
    }
    return w;
  };
  const hubW = catchment(hubs);
  const hubNode = hubs.map((c) => nearestNode(grid, c.x, c.y));
  let homeW = 0;
  for (let i = 0; i < g.n; i++) if (comp[i] && res[i] > 0) homeW += res[i];
  /** One commodity: unit mass from the origins (other hubs, or every home) to hub h's node. */
  const commodity = (h: number): Float64Array | null => {
    const f = new Float64Array(g.n);
    const sink = hubNode[h];
    if (sink < 0) return null;
    if (od === 'distributed') {
      let W = 0;
      for (let i = 0; i < g.n; i++) if (comp[i] && i !== sink && res[i] > 0) W += res[i];
      if (!(W > 0)) return null;
      for (let i = 0; i < g.n; i++) if (comp[i] && i !== sink && res[i] > 0) f[i] = res[i] / W;
    } else {
      let W = 0;
      hubs.forEach((_, k) => { if (k !== h && hubNode[k] >= 0 && hubNode[k] !== sink) W += hubW[k]; });
      if (!(W > 0)) return null;
      hubs.forEach((_, k) => { if (k !== h && hubNode[k] >= 0 && hubNode[k] !== sink) f[hubNode[k]] += hubW[k] / W; });
    }
    let sum = 0;
    for (let i = 0; i < g.n; i++) sum += f[i];
    f[sink] -= sum;
    return f;
  };
  // Via the core: one commodity, today's. Hub to hub: one per hub, weighted by its catchment.
  const fs: Float64Array[] = [];
  const toCore = commodity(0);
  if (!toCore) return { segs: [], load: [], inputs };
  // The core's flow appears in both mixes; fluxes are linear in f, so one solve, scaled by the
  // 2-norm of its two weights, is exactly the same as solving it twice.
  let coreW = t < 1 ? 1 - t : 0, coreTrips = coreW;
  if (t > 0) {
    const wheel = hubs.slice(0, OT_HUBS);
    const total = hubW.slice(0, wheel.length).reduce((a, b) => a + b, 0) || 1;
    coreTrips = coreW + t * (hubW[0] / total);
    coreW = Math.hypot(coreW, t * (hubW[0] / total));
    wheel.forEach((_, h) => {
      const f = h === 0 ? null : commodity(h);
      if (f && hubW[h] > 0) fs.push(f.map((v) => v * t * (hubW[h] / total)));
    });
  }
  // Trips each commodity really stands for, per unit of the flow solved: the core's two flows add, though they were solved as one.
  const trips = fs.map(() => 1);
  let all = fs.reduce((a, f) => a + f.reduce((b, v) => b + (v > 0 ? v : 0), 0), 0);
  if (coreW > 0) {
    fs.unshift(toCore.map((v) => v * coreW));
    trips.unshift(coreTrips / coreW);
    all += coreTrips;
  }
  if (od === 'distributed') {
    for (let i = 0; i < g.n; i++) if (comp[i] && i !== dn && res[i] > 0) inputs.push({ x: g.x[i], y: g.y[i], kind: 'origin', weight: res[i] });
  } else hubs.forEach((c, k) => { if (k > 0) inputs.push({ x: c.x, y: c.y, kind: 'origin', weight: hubW[k] }); });
  inputs.push({ x: dest.x, y: dest.y, kind: 'destination', weight: od === 'distributed' ? homeW : hubW.reduce((a, b) => a + b, 0) - hubW[0] });
  const { mu, flux, iterations, meters } = dmk(g, fs, beta, undefined, undefined, mu0, trips);
  let fmax = 0, mumax = 0;
  for (let e = 0; e < flux.length; e++) { fmax = Math.max(fmax, Math.abs(flux[e])); mumax = Math.max(mumax, mu[e]); }
  const segs: number[] = [], load: number[] = [];
  const pathLength = all > 0 ? meters / 1000 / all : 0;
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
    }
  return { segs, load, inputs, pathLength, iterations };
}

// ------------------------------------------------------------------- shared evaluation
/** The lines as a graph: nodes merged where segment ends meet; edge e is segment e. */
function lineGraph(segs: number[]): { g: EdgeGraph; csr: Csr; degree: Uint16Array } {
  const key = new Map<string, number>();
  const xs: number[] = [], ys: number[] = [];
  const node = (x: number, y: number) => {
    const k = nodeKey(x, y);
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

const nodeKey = (x: number, y: number) => `${Math.round(x)},${Math.round(y)}`;

/**
 * Stops: every end and branch point, then evenly along the line between them, about every STOP_SPACING. A stop next to another line's
 * is dropped. `noStop`: the intersections where a line may not stop, for lines that follow streets; null for lines on the planning grid,
 * which can stop anywhere. Busiest lines first.
 */
function placeStops(g: EdgeGraph, csr: Csr, degree: Uint16Array, nodeLoad: Float64Array, noStop: ReadonlySet<string> | null): number[] {
  const cell = STOP_SPACING, edgeOf = csr.edge!;
  const buckets = new Map<string, number[]>();
  const out: number[] = [];
  const add = (x: number, y: number, gap: number) => {
    const cx = Math.floor(x / cell), cy = Math.floor(y / cell);
    for (let dx = -1; dx <= 1; dx++)
      for (let dy = -1; dy <= 1; dy++)
        for (const s of buckets.get(`${cx + dx},${cy + dy}`) ?? [])
          if (Math.hypot(out[2 * s] - x, out[2 * s + 1] - y) < gap) return;
    const k = `${cx},${cy}`;
    if (!buckets.has(k)) buckets.set(k, []);
    buckets.get(k)!.push(out.length / 2);
    out.push(x, y);
  };
  const allowed = (v: number) => !noStop?.has(nodeKey(g.x[v], g.y[v]));
  const byLoad = (a: number, b: number) => nodeLoad[b] - nodeLoad[a] || a - b;
  const ends = [...Array(g.n).keys()].filter((v) => degree[v] > 0 && degree[v] !== 2).sort(byLoad);
  for (const v of ends) if (allowed(v)) add(g.x[v], g.y[v], cell / 3);
  // The runs of line between ends and branches (a ring with neither starts anywhere on it).
  const used = new Uint8Array(g.ea.length);
  const runs: { nodes: number[]; load: number }[] = [];
  const follow = (from: number) => {
    for (let k = csr.offsets[from]; k < csr.offsets[from + 1]; k++) {
      if (used[edgeOf[k]]) continue;
      used[edgeOf[k]] = 1;
      const nodes = [from, csr.targets[k]];
      let load = nodeLoad[from];
      for (let v = csr.targets[k]; ;) {
        load = Math.max(load, nodeLoad[v]);
        if (degree[v] !== 2 || v === from) break;
        let next = -1;
        for (let q = csr.offsets[v]; q < csr.offsets[v + 1]; q++) if (!used[edgeOf[q]]) { next = q; break; }
        if (next < 0) break;
        used[edgeOf[next]] = 1;
        v = csr.targets[next];
        nodes.push(v);
      }
      runs.push({ nodes, load });
    }
  };
  for (const v of ends) follow(v);
  for (let v = 0; v < g.n; v++) if (degree[v] === 2) follow(v);
  runs.sort((a, b) => b.load - a.load || a.nodes[0] - b.nodes[0]);
  for (const { nodes } of runs) {
    const at = [0];
    for (let q = 1; q < nodes.length; q++) at.push(at[q - 1] + Math.hypot(g.x[nodes[q]] - g.x[nodes[q - 1]], g.y[nodes[q]] - g.y[nodes[q - 1]]));
    const total = at[at.length - 1], parts = Math.max(1, Math.round(total / cell));
    for (let t = nodes[0] === nodes[nodes.length - 1] ? 0 : 1, q = 1; t < parts; t++) {
      const want = (total * t) / parts;
      while (q < nodes.length - 1 && at[q] < want) q++;
      if (noStop) {
        // On streets a stop sits at an intersection people can reach on foot: the nearest one, if there is one close by.
        let best = -1;
        for (let k = 0; k < nodes.length; k++) if (allowed(nodes[k]) && Math.abs(at[k] - want) <= cell / 2 && (best < 0 || Math.abs(at[k] - want) < Math.abs(at[best] - want))) best = k;
        if (best >= 0) add(g.x[nodes[best]], g.y[nodes[best]], cell * 0.6);
        continue;
      }
      const a = nodes[q - 1], b = nodes[q];
      const w = at[q] > at[q - 1] ? (want - at[q - 1]) / (at[q] - at[q - 1]) : 0;
      add(g.x[a] + (g.x[b] - g.x[a]) * w, g.y[a] + (g.y[b] - g.y[a]) * w, cell * 0.6);
    }
  }
  return out;
}

/**
 * Each cell's walk (m) to the nearest of the points (flat x, y), as the plan measures its own stops: on today's streets in a repair plan, and in
 * a new city the straight line times the detour of its street pattern.
 */
function walkTo(d: CellData, s: PlanSnapshot, p: Params, pts: number[], reach: number): Float32Array {
  if (s.plan !== 'repair') return stopDistances(d, pts, undefined, streetLayout(d, p).detour);
  const { nx, ny, cellSize } = d.manifest;
  const mask = new Uint8Array(d.n);
  for (let j = 0; j < pts.length; j += 2) {
    const c = Math.floor(pts[j] / cellSize), r = Math.floor(pts[j + 1] / cellSize);
    if (c >= 0 && r >= 0 && c < nx && r < ny) mask[r * nx + c] = 1;
  }
  return travelMeters(d, mask, reach);
}

/** Share of the city's residents within a walk of `reach` m of any of the points. */
function coverage(d: CellData, s: PlanSnapshot, p: Params, pts: number[], reach: number): number {
  const dist = walkTo(d, s, p, pts, reach);
  let near = 0, all = 0;
  for (let i = 0; i < d.n; i++) {
    const r = cityResidents(d, s, i);
    all += r;
    if (dist[i] <= reach) near += r;
  }
  return all > 0 ? near / all : 0;
}

/** Hubs within this distance of the core count as the core: no crosstown trips to them, and
 *  line nodes this close to it are where trips through the center transfer. */
const CORE_RADIUS = 1000;
/** Links at the core tried for its vulnerability. */
const CORE_LINKS = 12;

/**
 * Door-to-door time between the main centers (walk to the nearest stop, ride, walk off;
 * or walk the whole way, if that is quicker or the network does not join them), the share of
 * center pairs the network joins, and the mean relative rise in that time when one link
 * fails (Kay et al.'s vulnerability; a pair cut off falls back to walking). Also, for the
 * topology (issue #29): the time between hubs away from the core, the share of those trips
 * whose ride passes through the core, and the vulnerability of the links at the core.
 */
function travelAndVulnerability(s: PlanSnapshot, lg: ReturnType<typeof lineGraph>, stops: number[], loads: number[], core: { x: number; y: number } | null) {
  const { g, csr } = lg;
  const tiers = { core: 0, town: 1, neighborhood: 2 };
  const hubs = [...s.centers].sort((a, b) => tiers[a.tier] - tiers[b.tier]).slice(0, HUBS);
  const none = { travelMin: 0, vulnerability: 0, connected: 0, crosstownMin: 0, throughCore: 0, coreVulnerability: 0 };
  if (hubs.length < 2 || g.n < 2 || !stops.length) return none;
  // Each center boards at its nearest stop; `ride` is the stretch from there to the line node the ride is measured from.
  const nearest = (x: number, y: number, n: number, at: (k: number) => [number, number]) => {
    let best = 0, bd = Infinity;
    for (let k = 0; k < n; k++) { const [px, py] = at(k), dd = Math.hypot(px - x, py - y); if (dd < bd) { bd = dd; best = k; } }
    return { k: best, m: bd };
  };
  const attach = hubs.map((h) => {
    const stop = nearest(h.x, h.y, stops.length / 2, (k) => [stops[2 * k], stops[2 * k + 1]]);
    const line = nearest(stops[2 * stop.k], stops[2 * stop.k + 1], g.n, (v) => [g.x[v], g.y[v]]);
    return { node: line.k, walk: stop.m, ride: line.m };
  });
  const nearCore = (x: number, y: number) => !!core && Math.hypot(x - core.x, y - core.y) <= CORE_RADIUS;
  const atCore = Uint8Array.from({ length: g.n }, (_, v) => Number(nearCore(g.x[v], g.y[v])));
  const outer = hubs.map((h) => !!core && Math.hypot(h.x - core.x, h.y - core.y) > 1.5 * CORE_RADIUS);
  const walkMin = (m: number) => (m / 1000 / WALK_KMH) * 60;
  const meanTime = (skipEdge: number) => {
    let sum = 0, pairs = 0, joined = 0, cross = 0, crossN = 0, rides = 0, via = 0;
    const dist = new Float64Array(g.n), pred = new Int32Array(g.n);
    for (let a = 0; a < hubs.length; a++) {
      dist.fill(Infinity);
      pred.fill(-1);
      const heap = new Heap();
      dist[attach[a].node] = 0;
      heap.push(attach[a].node, 0);
      while (heap.size) {
        const [v, dv] = heap.pop();
        if (dv > dist[v]) continue;
        for (let k = csr.offsets[v]; k < csr.offsets[v + 1]; k++) {
          if (csr.edge![k] === skipEdge) continue;
          const t = csr.targets[k], nd = dv + csr.lengths[k];
          if (nd < dist[t]) { dist[t] = nd; pred[t] = v; heap.push(t, nd); }
        }
      }
      for (let b = a + 1; b < hubs.length; b++) {
        const ride = attach[a].ride + dist[attach[b].node] + attach[b].ride;
        const walk = walkMin(WALK_DETOUR * Math.hypot(hubs[a].x - hubs[b].x, hubs[a].y - hubs[b].y));
        let t = walk, rode = false;
        if (Number.isFinite(ride)) {
          joined++;
          const byLine = (ride / 1000 / TRANSIT_KMH) * 60 + walkMin(WALK_DETOUR * (attach[a].walk + attach[b].walk));
          if (byLine < walk) { t = byLine; rode = true; }
        }
        sum += t;
        pairs++;
        if (outer[a] && outer[b]) {
          cross += t;
          crossN++;
          if (rode) {
            rides++;
            for (let v = attach[b].node; v >= 0; v = pred[v]) if (atCore[v]) { via++; break; }
          }
        }
      }
    }
    return { mean: sum / pairs, joined: joined / pairs, cross: crossN ? cross / crossN : 0, through: rides ? via / rides : 0 };
  };
  const base = meanTime(-1);
  const out = { ...none, travelMin: base.mean, connected: base.joined, crosstownMin: base.cross, throughCore: base.through };
  if (!(base.mean > 0) || !g.ea.length) return out;
  const rise = (edges: number[]) => {
    let r = 0;
    for (const e of edges) r += meanTime(e).mean / base.mean - 1;
    return edges.length ? r / edges.length : 0;
  };
  // Fail links spread across the load ranking, busiest to quietest; then the core's busiest.
  const ranked = [...Array(g.ea.length).keys()].sort((a, b) => loads[b] - loads[a]);
  const step = Math.max(1, ranked.length / VULN_LINKS);
  const spread: number[] = [];
  for (let t = 0; t < ranked.length; t += step) spread.push(ranked[Math.floor(t)]);
  out.vulnerability = rise(spread);
  out.coreVulnerability = rise(ranked.filter((e) => atCore[g.ea[e]] || atCore[g.eb[e]]).slice(0, CORE_LINKS));
  return out;
}

/**
 * Marks each segment as a ring (crosstown) link or not. The lines split into chains between
 * ends and junctions; a chain that turns around the core more than it runs toward it, and
 * stays clear of the core, is a ring link. Spokes, and everything at the core, are not.
 */
function ringLinks(lg: ReturnType<typeof lineGraph>, core: { x: number; y: number } | null): number[] {
  const { g, csr, degree } = lg;
  const out = new Array<number>(g.ea.length).fill(0);
  if (!core) return out;
  const r = (v: number) => Math.hypot(g.x[v] - core.x, g.y[v] - core.y);
  const th = (v: number) => Math.atan2(g.y[v] - core.y, g.x[v] - core.x);
  const seen = new Uint8Array(g.ea.length);
  const chain = (start: number, k0: number) => {
    const edges: number[] = [];
    let v = start, k = k0, minR = r(start);
    for (;;) {
      const e = csr.edge![k];
      if (seen[e]) break;
      seen[e] = 1;
      edges.push(e);
      v = csr.targets[k];
      minR = Math.min(minR, r(v));
      if (degree[v] !== 2 || v === start) break;
      let next = -1;
      for (let j = csr.offsets[v]; j < csr.offsets[v + 1]; j++) if (!seen[csr.edge![j]]) { next = j; break; }
      if (next < 0) break;
      k = next;
    }
    let dth = Math.abs(th(v) - th(start));
    if (dth > Math.PI) dth = 2 * Math.PI - dth;
    const around = Math.min(r(start), r(v)) * dth, toward = Math.abs(r(v) - r(start));
    if (minR > CORE_RADIUS && around > toward) for (const e of edges) out[e] = 1;
  };
  for (let v = 0; v < g.n; v++) if (degree[v] && degree[v] !== 2) for (let k = csr.offsets[v]; k < csr.offsets[v + 1]; k++) chain(v, k);
  // Closed loops with no junction: a ring of their own, if clear of the core.
  for (let v = 0; v < g.n; v++) for (let k = csr.offsets[v]; k < csr.offsets[v + 1]; k++) if (!seen[csr.edge![k]]) chain(v, k);
  return out;
}

function evaluate(d: CellData, s: PlanSnapshot, p: Params, generator: Generator, lines: Lines, t0: number): Omit<TransitNetwork, 'settings'> {
  const lg = lineGraph(lines.segs);
  const nodeLoad = new Float64Array(lg.g.n);
  for (let e = 0; e < lines.load.length; e++) {
    nodeLoad[lg.g.ea[e]] = Math.max(nodeLoad[lg.g.ea[e]], lines.load[e]);
    nodeLoad[lg.g.eb[e]] = Math.max(nodeLoad[lg.g.eb[e]], lines.load[e]);
  }
  const noStop = new Set<string>();
  for (let j = 0; j < (lines.noStop?.length ?? 0); j += 2) noStop.add(nodeKey(lines.noStop![j], lines.noStop![j + 1]));
  const stops = placeStops(lg.g, lg.csr, lg.degree, nodeLoad, lines.noStop ? noStop : null);
  let km = 0;
  for (let e = 0; e < lg.g.len.length; e++) km += lg.g.len[e] / 1000;
  let branch = 0, nodes = 0;
  for (let v = 0; v < lg.g.n; v++) if (lg.degree[v]) { nodes++; if (lg.degree[v] >= 3) branch++; }
  const hub = hubCenter(d, s);
  const core = hub ? { x: hub.x, y: hub.y } : null;
  const tv = travelAndVulnerability(s, lg, stops, lines.load, core);
  const cov = coverage(d, s, p, stops, SHORT_WALK);
  return {
    generator, segs: lines.segs, load: lines.load, stops, inputs: lines.inputs, ring: ringLinks(lg, core), core,
    metrics: {
      km, stops: stops.length / 2, coverage: cov, travelMin: tv.travelMin,
      vulnerability: tv.vulnerability, connected: tv.connected, gini: gini(lines.load), branching: nodes ? branch / nodes : 0,
      crosstownMin: tv.crosstownMin, throughCore: tv.throughCore, coreVulnerability: tv.coreVulnerability,
      pathLength: lines.pathLength, iterations: lines.iterations,
    },
    fallbacks: lines.fallbacks,
    ms: performance.now() - t0,
  };
}

/** The settings a generator reads, as a key: a network is current while this is unchanged. The scaffold options (#160) that reach the network add to it only when on. */
export function settingsKey(g: Generator, n: Params['network'], sc?: Pick<ScaffoldParams, 'prior' | 'keep'>): string {
  const base = g === 'fourstep' ? `${n.decay}|${n.budgetKm}|${n.topology}` : g === 'slime' ? `${n.proximity}|${n.attractors}|${n.topology}` : `${n.beta}|${n.od}|${n.topology}`;
  return sc && (sc.prior > 0 || sc.keep) ? `${base}|scaffold:${sc.prior}${sc.keep ? 'k' : ''}` : base;
}

/** One generator's network for a plan. */
export function planNetwork(d: CellData, s: PlanSnapshot, p: Params, generator: Generator, grid?: RegionGrid): TransitNetwork {
  const t0 = performance.now();
  if (s.plan === 'growth') s = { ...s, centers: networkCenters(d, s) };
  const n = p.network;
  // The scaffold options (#160) act in sprawl repair on a bundle with frequent lines; otherwise `use` is null and nothing below changes.
  const use = scaffoldUse(d, { plan: s.plan, scaffold: p.scaffold });
  const band = use && (use.prior > 0 || use.keep) ? cityBand(d) : null;
  const idx = use && use.prior > 0 ? frequentIndex(d, use.src) : null;
  let lines: Lines;
  if (generator === 'slime') lines = slimeMold(d, s, n.proximity, n.attractors, n.topology, idx ? { idx, strength: use!.prior } : undefined);
  else {
    grid ??= regionGrid(d, s);
    let mu0: Float64Array | undefined;
    if (idx) ({ grid, mu0 } = priorGrid(grid, idx, use!.prior));
    // A repaired city's lines follow its existing arterials and collectors (issue #51): the
    // grid's corridors are laid onto the street network. Lengths stay the streets' own.
    const road = d.road ?? (d.walk?.cls ? d.walk : undefined);
    const route = s.plan === 'repair' && road ? (l: Lines): Lines => ({ ...l, ...followThoroughfares(road, l.segs, l.load) }) : undefined;
    if (generator === 'fourstep') {
      const hub = hubCenter(d, s);
      // The budget counts the lines as laid on the streets, so the selection routes as it goes.
      lines = fourStep(grid, n.decay, n.budgetKm, n.topology, hub ? nearestNode(grid, hub.x, hub.y) : -1, route);
    } else {
      lines = optimalTransport(d, s, grid, n.beta, n.od, n.topology, mu0);
      if (route) lines = route(lines);
    }
  }
  // Keep today's frequent network: the generated lines stay, and the frequent lines they do not follow join them.
  const generated = lines.segs.length / 4;
  if (use?.keep && band) { const k = keepFrequent(d, use.src, band, lines); lines = { ...lines, segs: k.segs, load: k.load }; }
  const net = { ...evaluate(d, s, p, generator, lines, t0), settings: settingsKey(generator, n, p.scaffold) };
  return use && band ? { ...net, scaffold: scaffoldNetwork(d, use.src, band, net.segs, generated) } : net;
}

/** All three generators for a plan, the active one first. For tests and analysis: the app designs the chosen one alone. */
export function planTransport(d: CellData, s: PlanSnapshot, p: Params): TransitPlans {
  const grid = regionGrid(d, s);
  const active = p.network.generator;
  const networks: TransitPlans['networks'] = {};
  for (const gen of [active, ...GENERATORS.filter((x) => x !== active)]) networks[gen] = planNetwork(d, s, p, gen, grid);
  return { active, networks };
}
