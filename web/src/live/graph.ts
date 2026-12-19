/**
 * Street graph from OSM ways: a compact undirected walking network (CSR, like walkgraph.bin),
 * snapping of grid cells to it, shortest-path distances to centers and bus stops, intersection
 * statistics from the drivable streets, and the nearest street name per cell.
 */
import { Heap, UNREACHABLE, cellDistancesFrom } from '../sim/network';
import type { RoadGraph, WalkGraph } from '../types';
import type { Feature } from './osm';
import type { Grid } from './raster';

export const ROAD_CLASS: Record<string, 'arterial' | 'collector' | 'local'> = {
  motorway: 'arterial', trunk: 'arterial', primary: 'arterial', motorway_link: 'arterial', trunk_link: 'arterial',
  primary_link: 'arterial', secondary: 'collector', tertiary: 'collector', secondary_link: 'collector',
  tertiary_link: 'collector', residential: 'local', unclassified: 'local', living_street: 'local',
};
const PATHS = new Set(['cycleway', 'path', 'bridleway']);
const NOT_WALKABLE = new Set(['motorway', 'motorway_link']);
/** Intermediate vertices are kept at least this often (m), so cells can snap to long straight streets. */
const MAX_EDGE = 100;

/** Walk-graph class codes, as in the pipeline: 0 path (also service roads and the like), 1 local, 2 collector, 3 arterial. */
export const EDGE_CLASS = { path: 0, local: 1, collector: 2, arterial: 3 } as const;

export function edgeClass(f: Feature): number {
  return EDGE_CLASS[ROAD_CLASS[f.tags.highway ?? ''] ?? 'path'];
}

export function roadClass(f: Feature): 'arterial' | 'collector' | 'local' | 'path' | null {
  const hw = f.tags.highway;
  if (!hw) return null;
  return ROAD_CLASS[hw] ?? (PATHS.has(hw) ? 'path' : null);
}

export interface Network {
  xy: Float32Array;
  offsets: Uint32Array;
  targets: Uint32Array;
  lengths: Float32Array;
  /** Street class per arc (see EDGE_CLASS). */
  cls: Uint8Array;
  /** Node index of each OSM node id that became a node (used to join the vehicle layer to this network). */
  index?: Map<number, number>;
}

/**
 * Reduce ways to graph nodes at junctions, ends and every MAX_EDGE meters, with polyline lengths on edges.
 * `keep` chooses the ways that count.
 */
function simplified(ways: Feature[], keep: (f: Feature) => boolean, classOf: (f: Feature) => number = edgeClass) {
  const use = ways.filter((f) => f.line && f.nodes && f.nodes.length === f.line.length / 2 && keep(f));
  const seen = new Map<number, number>();
  for (const f of use) for (const id of f.nodes!) seen.set(id, (seen.get(id) ?? 0) + 1);
  const index = new Map<number, number>();
  const xy: number[] = [];
  const pairs: [number, number, number, number][] = [];
  const node = (id: number, x: number, y: number) => {
    let k = index.get(id);
    if (k === undefined) { k = xy.length / 2; index.set(id, k); xy.push(x, y); }
    return k;
  };
  const degree = new Map<number, number>();
  for (const f of use) {
    const p = f.line!, ids = f.nodes!;
    const cls = classOf(f);
    const m = ids.length;
    let prev = node(ids[0], p[0], p[1]);
    degree.set(prev, (degree.get(prev) ?? 0) + 1);
    let acc = 0;
    for (let i = 1; i < m; i++) {
      acc += Math.hypot(p[i * 2] - p[i * 2 - 2], p[i * 2 + 1] - p[i * 2 - 1]);
      const last = i === m - 1;
      if (last || (seen.get(ids[i]) ?? 0) > 1 || acc >= MAX_EDGE) {
        const k = node(ids[i], p[i * 2], p[i * 2 + 1]);
        if (k !== prev) pairs.push([prev, k, acc, cls]);
        // A way passing through counts twice at a junction; an end counts once.
        if ((seen.get(ids[i]) ?? 0) > 1 || last) degree.set(k, (degree.get(k) ?? 0) + (last ? 1 : 2));
        prev = k;
        acc = 0;
      }
    }
  }
  return { xy, pairs, degree, count: xy.length / 2, index };
}

/** The undirected walking network (parallel edges keep the shortest) in CSR form. */
export function buildNetwork(roads: Feature[]): Network {
  const walk = simplified(roads, (f) => !!f.tags.highway && !NOT_WALKABLE.has(f.tags.highway) && f.tags.foot !== 'no');
  const best = new Map<number, [number, number]>();
  for (const [a, b, len, cls] of walk.pairs) {
    const lo = Math.min(a, b), hi = Math.max(a, b);
    const key = lo * walk.count + hi;
    const old = best.get(key);
    if (old === undefined || len < old[0]) best.set(key, [len, cls]); // the shortest parallel edge, and its class
  }
  const n = walk.count;
  const counts = new Uint32Array(n + 1);
  const list: [number, number, number, number][] = [];
  for (const [key, [len, cls]] of best) {
    const lo = Math.floor(key / n), hi = key - lo * n;
    list.push([lo, hi, len, cls]);
    counts[lo + 1]++;
    counts[hi + 1]++;
  }
  const offsets = new Uint32Array(n + 1);
  for (let i = 0; i < n; i++) offsets[i + 1] = offsets[i] + counts[i + 1];
  const fill = offsets.slice(0, n);
  const targets = new Uint32Array(offsets[n]);
  const lengths = new Float32Array(offsets[n]);
  const cls = new Uint8Array(offsets[n]);
  for (const [a, b, len, c] of list) {
    targets[fill[a]] = b; cls[fill[a]] = c; lengths[fill[a]++] = len;
    targets[fill[b]] = a; cls[fill[b]] = c; lengths[fill[b]++] = len;
  }
  return { xy: Float32Array.from(walk.xy), offsets, targets, lengths, cls, index: walk.index };
}

/** Vehicle-layer class codes: 2 collector, 3 arterial, 4 motorway (the walk graph's 2 and 3, plus 4). */
export const MOTORWAY_CLASS = 4;
const VEHICLE_CLASS: Record<string, number> = {
  secondary: 2, tertiary: 2, secondary_link: 2, tertiary_link: 2,
  primary: 3, trunk: 3, primary_link: 3, trunk_link: 3,
  motorway: 4, motorway_link: 4,
};
/** A road node this close (m) to a walk-graph node is joined to it. */
const ROAD_JOIN = 15;

/**
 * The vehicle layer (issue #85), as the pipeline builds it from the drive graph: every arterial,
 * collector and motorway way, `foot=no` and private ones included, as its own network. Each node
 * records the walk-graph node it meets (`walkNode`: by shared OSM id, else within ROAD_JOIN m;
 * -1 for none). Nodes that only motorways reach never join, so they get no stops.
 */
export function buildRoadNetwork(roads: Feature[], walk: Network): RoadGraph {
  const road = simplified(roads, (f) => VEHICLE_CLASS[f.tags.highway ?? ''] !== undefined, (f) => VEHICLE_CLASS[f.tags.highway ?? '']);
  const best = new Map<number, [number, number]>();
  for (const [a, b, len, cls] of road.pairs) {
    const lo = Math.min(a, b), hi = Math.max(a, b);
    const key = lo * road.count + hi;
    const old = best.get(key);
    if (old === undefined || len < old[0]) best.set(key, [len, cls]);
  }
  const n = road.count;
  const counts = new Uint32Array(n + 1);
  const list: [number, number, number, number][] = [];
  for (const [key, [len, cls]] of best) {
    const lo = Math.floor(key / n), hi = key - lo * n;
    list.push([lo, hi, len, cls]);
    counts[lo + 1]++;
    counts[hi + 1]++;
  }
  const offsets = new Uint32Array(n + 1);
  for (let i = 0; i < n; i++) offsets[i + 1] = offsets[i] + counts[i + 1];
  const fill = offsets.slice(0, n);
  const targets = new Uint32Array(offsets[n]);
  const lengths = new Float32Array(offsets[n]);
  const cls = new Uint8Array(offsets[n]);
  const open = new Uint8Array(n); // a node some non-motorway road reaches
  for (const [a, b, len, c] of list) {
    targets[fill[a]] = b; cls[fill[a]] = c; lengths[fill[a]++] = len;
    targets[fill[b]] = a; cls[fill[b]] = c; lengths[fill[b]++] = len;
    if (c !== MOTORWAY_CLASS) { open[a] = 1; open[b] = 1; }
  }
  const ofId = new Map<number, number>();
  for (const [id, k] of road.index) ofId.set(k, id);
  const xy = Float32Array.from(road.xy);
  const walkNode = new Int32Array(n).fill(-1);
  const pts: [number, number][] = [];
  const unjoined: number[] = [];
  for (let k = 0; k < n; k++) {
    if (!open[k]) continue;
    const j = walk.index?.get(ofId.get(k) ?? -1);
    if (j !== undefined) walkNode[k] = j;
    else { unjoined.push(k); pts.push([xy[2 * k], xy[2 * k + 1]]); }
  }
  snapPoints(walk.xy, pts, ROAD_JOIN).forEach((s, i) => { if (s.node >= 0) walkNode[unjoined[i]] = s.node; });
  return { xy, offsets, targets, lengths, cls, walkNode };
}

/** Intersections and dead ends per coarse cell, from drivable streets only (counts, not densities). */
export function driveNodes(roads: Feature[], grid: Grid): { inter: Float32Array; dead: Float32Array } {
  const d = simplified(roads, (f) => {
    const c = roadClass(f);
    return c !== null && c !== 'path';
  });
  const inter = new Float32Array(grid.nx * grid.ny), dead = new Float32Array(grid.nx * grid.ny);
  for (const [k, deg] of d.degree) {
    const i = grid.cellOf(d.xy[k * 2], d.xy[k * 2 + 1]);
    if (i < 0) continue;
    if (deg >= 3) inter[i]++;
    else if (deg === 1) dead[i]++;
  }
  return { inter, dead };
}

/**
 * Nearest network node (within `maxDist`) for each listed cell, and the distance to it.
 * Uses a 100 m hash over the nodes.
 */
export function snapCells(xy: Float32Array, grid: Grid, cells: ArrayLike<number>, maxDist = 250): { node: Int32Array; dist: Float32Array } {
  const n = grid.nx * grid.ny;
  const node = new Int32Array(n).fill(-1);
  const dist = new Float32Array(n).fill(9999);
  const B = 100;
  const bx = Math.ceil((grid.nx * grid.cell) / B) + 1, by = Math.ceil((grid.ny * grid.cell) / B) + 1;
  const buckets = new Map<number, number[]>();
  for (let k = 0; k < xy.length / 2; k++) {
    const c = Math.floor(xy[k * 2] / B), r = Math.floor(xy[k * 2 + 1] / B);
    if (c < 0 || r < 0 || c >= bx || r >= by) continue;
    const key = r * bx + c;
    const b = buckets.get(key);
    if (b) b.push(k); else buckets.set(key, [k]);
  }
  const reach = Math.ceil(maxDist / B);
  for (let q = 0; q < cells.length; q++) {
    const i = cells[q];
    const [x, y] = grid.cellCenter(i);
    const c0 = Math.floor(x / B), r0 = Math.floor(y / B);
    let bestD = maxDist, best = -1;
    for (let r = r0 - reach; r <= r0 + reach; r++)
      for (let c = c0 - reach; c <= c0 + reach; c++) {
        const b = buckets.get(r * bx + c);
        if (!b) continue;
        for (const k of b) {
          const d = Math.hypot(xy[k * 2] - x, xy[k * 2 + 1] - y);
          if (d <= bestD) { bestD = d; best = k; }
        }
      }
    if (best >= 0) { node[i] = best; dist[i] = bestD; }
  }
  return { node, dist };
}

/** Walking meters from the nearest of several sources (node, offset) to every node, to `limit`. */
export function multiSource(g: WalkGraph, sources: { node: number; offset: number }[], limit: number): Float32Array {
  const out = new Float32Array(g.offsets.length - 1).fill(Infinity);
  const heap = new Heap();
  for (const s of sources) {
    if (s.offset < out[s.node] && s.offset <= limit) {
      out[s.node] = s.offset;
      heap.push(s.node, s.offset);
    }
  }
  while (heap.size) {
    const [u, du] = heap.pop();
    if (du > out[u]) continue;
    for (let e = g.offsets[u]; e < g.offsets[u + 1]; e++) {
      const v = g.targets[e];
      const dv = Math.fround(du + g.lengths[e]);
      if (dv < out[v] && dv <= limit) { out[v] = dv; heap.push(v, dv); }
    }
  }
  return out;
}

/**
 * Walking distance (m) from the nearest bus stop to each cell, UNREACHABLE beyond `limit`.
 * Stops snap to the network within 250 m, as cells do.
 */
export function busDistances(g: WalkGraph, stops: [number, number][], grid: Grid, snap: Float32Array, limit = 1600): Float32Array {
  const sn = snapPoints(g.xy, stops, 250);
  const src = sn.filter((s) => s.node >= 0).map((s) => ({ node: s.node, offset: s.dist }));
  const d = multiSource(g, src, limit);
  const out = new Float32Array(grid.nx * grid.ny).fill(UNREACHABLE);
  for (let i = 0; i < out.length; i++) {
    const node = g.cellNode[i];
    if (node < 0) continue;
    const v = d[node] + snap[i];
    if (v <= limit) out[i] = v;
  }
  return out;
}

export function snapPoints(xy: Float32Array, pts: [number, number][], maxDist: number): { node: number; dist: number }[] {
  const B = 100;
  const buckets = new Map<string, number[]>();
  for (let k = 0; k < xy.length / 2; k++) {
    const key = `${Math.floor(xy[k * 2] / B)},${Math.floor(xy[k * 2 + 1] / B)}`;
    const b = buckets.get(key);
    if (b) b.push(k); else buckets.set(key, [k]);
  }
  const reach = Math.ceil(maxDist / B);
  return pts.map(([x, y]) => {
    let bestD = maxDist, best = -1;
    const c0 = Math.floor(x / B), r0 = Math.floor(y / B);
    for (let r = r0 - reach; r <= r0 + reach; r++)
      for (let c = c0 - reach; c <= c0 + reach; c++)
        for (const k of buckets.get(`${c},${r}`) ?? []) {
          const d = Math.hypot(xy[k * 2] - x, xy[k * 2 + 1] - y);
          if (d <= bestD) { bestD = d; best = k; }
        }
    return { node: best, dist: bestD };
  });
}

/** Walking meters from each center to every cell (row per center), 65535 beyond `limit` or off the network. */
export function centerDistances(g: WalkGraph, centerCells: number[], snap: Float32Array, n: number, limit = 2400): Uint16Array {
  const out = new Uint16Array(centerCells.length * n).fill(UNREACHABLE);
  const scratch = new Float32Array(g.offsets.length - 1);
  const row = new Uint16Array(n);
  centerCells.forEach((cell, c) => {
    if (cellDistancesFrom(g, cell, snap, limit, row, scratch)) out.set(row, c * n);
  });
  return out;
}

// ---- street names -------------------------------------------------------------------------

const ABBR: Record<string, string> = {
  Street: 'St', Avenue: 'Ave', Road: 'Rd', Boulevard: 'Blvd', Drive: 'Dr', Parkway: 'Pkwy', Lane: 'Ln', Court: 'Ct', Place: 'Pl', Circle: 'Cir',
};

export function shortStreet(s: string): string {
  const w = s.split(/\s+/);
  if (w.length && ABBR[w[w.length - 1]]) w[w.length - 1] = ABBR[w[w.length - 1]];
  return w.join(' ');
}

/**
 * The nearest named drivable street for each cell in `cells`: the sorted list of short names and,
 * per cell, an index into it (-1 for none within 400 m).
 */
export function nearestStreets(roads: Feature[], grid: Grid, cells: ArrayLike<number>): { names: string[]; ids: Float32Array } {
  const samples: { x: number; y: number; name: string }[] = [];
  for (const f of roads) {
    const c = roadClass(f);
    if (!f.line || !f.tags.name || c === null || c === 'path') continue;
    const name = shortStreet(f.tags.name);
    const p = f.line;
    for (let i = 0; i + 3 < p.length; i += 2) {
      const len = Math.hypot(p[i + 2] - p[i], p[i + 3] - p[i + 1]);
      const steps = Math.max(1, Math.ceil(len / 30));
      for (let s = 0; s <= steps; s++) samples.push({ x: p[i] + ((p[i + 2] - p[i]) * s) / steps, y: p[i + 1] + ((p[i + 3] - p[i + 1]) * s) / steps, name });
    }
  }
  const names = [...new Set(samples.map((s) => s.name))].sort();
  const lookup = new Map(names.map((nm, k) => [nm, k]));
  const B = 100;
  const buckets = new Map<string, number[]>();
  samples.forEach((s, k) => {
    const key = `${Math.floor(s.x / B)},${Math.floor(s.y / B)}`;
    const b = buckets.get(key);
    if (b) b.push(k); else buckets.set(key, [k]);
  });
  const ids = new Float32Array(grid.nx * grid.ny).fill(-1);
  for (let q = 0; q < cells.length; q++) {
    const i = cells[q];
    const [x, y] = grid.cellCenter(i);
    const c0 = Math.floor(x / B), r0 = Math.floor(y / B);
    let best = 400 * 400, name = -1;
    for (let r = r0 - 4; r <= r0 + 4; r++)
      for (let c = c0 - 4; c <= c0 + 4; c++)
        for (const k of buckets.get(`${c},${r}`) ?? []) {
          const d = (samples[k].x - x) ** 2 + (samples[k].y - y) ** 2;
          if (d < best) { best = d; name = lookup.get(samples[k].name)!; }
        }
    ids[i] = name;
  }
  return { names, ids };
}
