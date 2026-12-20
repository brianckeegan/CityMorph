/**
 * The transit anchor (issue #163): where new development anchors to transit, as a score per cell, and the route network that
 * carries a pull along the lines. Shared by the clustering overlay (sim/overlays/cluster.ts) and by anything else that needs
 * "near transit, along a route" as a field, such as the transit grid as a scaffold for growth seeds (#160).
 *
 * A *source* is a set of route polylines and stops in local meters:
 *   - today's frequent transit (`frequent.json`, #159), with the bundle's `d_freq` walking distance to its stops;
 *   - today's stops of every kind, read from `d_bus` (a bundle without frequent data), which has no lines; or
 *   - a plan's own corridors and stops (the clean slate and growth plans: `corridorStops`, `transitNetwork`).
 *
 * `transitAnchor` scores each cell 0 to 1 by its walk to a stop and its distance to a line. `routeNet` turns the source into a graph
 * (nodes every ~150 m along the lines, linked at junctions; for stops alone, each stop to its nearest neighbors) and `routeKernel`
 * the weight exp(-d / reach) between nodes by distance along that graph, truncated at 2.5 reach: how a node of new development
 * raises the cells further along the same line and around the next stops, so density forms nodes strung along corridors rather
 * than blobs. Both are built once per source and cached; today's source is cached per city.
 *
 * Pure functions over the cell fields, so they run in a Web Worker and in tests.
 */

import type { CellData, ClusterParams } from '../types';
import { Heap } from './network';

export type AnchorBasis = 'frequent' | 'stops' | 'planned';

export interface TransitSource {
  basis: AnchorBasis;
  /** Route polylines, local meters. Empty for a source of stops alone. */
  lines: [number, number][][];
  /** Stops, flat [x, y, ...] in local meters. */
  stops: number[];
  /** Per cell: walking meters to the nearest stop (the bundle's `d_freq` or `d_bus`, or a plan's `dStop`); values of 65535 or more mean none. */
  dStop?: Float32Array;
}

/** A cell this far from every stop of a source (m) counts as unserved: the bundle's `d_freq` writes 65535 for it. */
const FAR = 65535;
/** Spacing of the route nodes along a line (m), at least; widened so a network never exceeds `MAX_NODES`. */
const NODE_SPACING = 150;
const MAX_NODES = 4000;
/** Reach of a cell to its route node (m): beyond it a cell is off the network. */
const ATTACH = 600;
/** Cost added to a transfer between two lines (m), and the radius within which two lines count as meeting. */
const TRANSFER = 100;
/** Neighbors each stop links to when a source has no lines. */
const STOP_NEIGHBORS = 4;
/** How much a line alone is worth beside a stop, in the anchor score. */
const LINE_WEIGHT = 0.6;

const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v);

const todayCache = new WeakMap<CellData, TransitSource>();

/**
 * Today's transit as an anchor: the frequent routes where the bundle has them (`d_freq`, with `frequent.json`'s lines and stops when
 * it was loaded), else every stop read off `d_bus`: the cells that are a local minimum of the walk to a stop.
 */
export function todaySource(d: CellData): TransitSource {
  const hit = todayCache.get(d);
  if (hit) return hit;
  const { nx, cellSize } = d.manifest;
  const f = d.fields;
  const at = (i: number): [number, number] => [((i % nx) + 0.5) * cellSize, (((i / nx) | 0) + 0.5) * cellSize];
  let src: TransitSource;
  if (f.d_freq) {
    const lines: [number, number][][] = [];
    const stops: number[] = [];
    for (const r of d.frequent?.routes ?? []) {
      for (const l of r.lines) if (l.length > 1) lines.push(l);
      for (const s of r.stops) stops.push(s[1], s[2]);
    }
    // No stop coordinates (a bundle without frequent.json): the cells that hold a frequent stop.
    if (!stops.length && f.freq_stops) for (let i = 0; i < d.n; i++) if (f.freq_stops[i] > 0) stops.push(...at(i));
    src = { basis: 'frequent', lines, stops, dStop: f.d_freq };
  } else {
    src = { basis: 'stops', lines: [], stops: minima(d, f.d_bus, cellSize).flatMap(at), dStop: f.d_bus };
  }
  todayCache.set(d, src);
  return src;
}

/** Cells (city cells) whose walk to a stop is within a cell and no more than any neighbor's: where the stops are. */
function minima(d: CellData, dist: Float32Array, cellSize: number): number[] {
  const { nx, ny } = d.manifest;
  const out: number[] = [];
  for (let i = 0; i < d.n; i++) {
    const v = dist[i];
    if (!(v <= cellSize) || !d.fields.city[i]) continue;
    const c = i % nx, r = (i / nx) | 0;
    let low = true;
    for (let dy = -1; dy <= 1 && low; dy++)
      for (let dx = -1; dx <= 1; dx++) {
        const cc = c + dx, rr = r + dy;
        if ((dx || dy) && cc >= 0 && rr >= 0 && cc < nx && rr < ny && dist[rr * nx + cc] < v) { low = false; break; }
      }
    if (low) out.push(i);
  }
  return out;
}

/** A plan's own corridors (flat x1, y1, x2, y2, ...) and stops (flat x, y, ...), with each cell's walk to the nearest stop if known. */
export function plannedSource(corridors: number[], stops: number[], dStop?: Float32Array): TransitSource {
  const lines: [number, number][][] = [];
  for (let s = 0; s + 3 < corridors.length; s += 4) lines.push([[corridors[s], corridors[s + 1]], [corridors[s + 2], corridors[s + 3]]]);
  return { basis: 'planned', lines, stops, dStop };
}

/** Chamfer (3-4) distance transform on the grid: meters from each cell to the nearest seed cell. */
function distanceTransform(nx: number, ny: number, cellSize: number, seeds: Uint8Array): Float32Array {
  const out = new Float32Array(nx * ny);
  const INF = 1e9, A = 3, B = 4;
  for (let i = 0; i < out.length; i++) out[i] = seeds[i] ? 0 : INF;
  for (let r = 0; r < ny; r++)
    for (let c = 0; c < nx; c++) {
      const i = r * nx + c;
      let v = out[i];
      if (c > 0) v = Math.min(v, out[i - 1] + A);
      if (r > 0) {
        v = Math.min(v, out[i - nx] + A);
        if (c > 0) v = Math.min(v, out[i - nx - 1] + B);
        if (c < nx - 1) v = Math.min(v, out[i - nx + 1] + B);
      }
      out[i] = v;
    }
  for (let r = ny - 1; r >= 0; r--)
    for (let c = nx - 1; c >= 0; c--) {
      const i = r * nx + c;
      let v = out[i];
      if (c < nx - 1) v = Math.min(v, out[i + 1] + A);
      if (r < ny - 1) {
        v = Math.min(v, out[i + nx] + A);
        if (c < nx - 1) v = Math.min(v, out[i + nx + 1] + B);
        if (c > 0) v = Math.min(v, out[i + nx - 1] + B);
      }
      out[i] = v;
    }
  const k = cellSize / A;
  for (let i = 0; i < out.length; i++) out[i] = out[i] >= INF ? Infinity : out[i] * k;
  return out;
}

/** Mark the cells a polyline passes through (sampled every half cell). */
function rasterLines(lines: [number, number][][], nx: number, ny: number, cellSize: number, into: Uint8Array): void {
  for (const line of lines)
    for (let k = 1; k < line.length; k++) {
      const [x0, y0] = line[k - 1], [x1, y1] = line[k];
      const steps = Math.max(1, Math.ceil(Math.hypot(x1 - x0, y1 - y0) / (cellSize / 2)));
      for (let s = 0; s <= steps; s++) {
        const c = Math.floor((x0 + ((x1 - x0) * s) / steps) / cellSize), r = Math.floor((y0 + ((y1 - y0) * s) / steps) / cellSize);
        if (c >= 0 && r >= 0 && c < nx && r < ny) into[r * nx + c] = 1;
      }
    }
}

const lineCache = new WeakMap<TransitSource, Float32Array>();
const stopCache = new WeakMap<TransitSource, Float32Array>();

/** Meters from each cell to the nearest line of a source (straight-line, to the cell: Infinity with no lines). */
export function lineDistance(d: CellData, src: TransitSource): Float32Array {
  const hit = lineCache.get(src);
  if (hit) return hit;
  const { nx, ny, cellSize } = d.manifest;
  const seeds = new Uint8Array(d.n);
  rasterLines(src.lines, nx, ny, cellSize, seeds);
  const out = src.lines.length ? distanceTransform(nx, ny, cellSize, seeds) : new Float32Array(d.n).fill(Infinity);
  lineCache.set(src, out);
  return out;
}

/** Meters from each cell to the nearest stop: the bundle's walking distance when the source has one, else a straight line. */
export function stopDistance(d: CellData, src: TransitSource): Float32Array {
  if (src.dStop) return src.dStop;
  const hit = stopCache.get(src);
  if (hit) return hit;
  const { nx, ny, cellSize } = d.manifest;
  const seeds = new Uint8Array(d.n);
  for (let s = 0; s < src.stops.length; s += 2) {
    const c = Math.floor(src.stops[s] / cellSize), r = Math.floor(src.stops[s + 1] / cellSize);
    if (c >= 0 && r >= 0 && c < nx && r < ny) seeds[r * nx + c] = 1;
  }
  const out = src.stops.length ? distanceTransform(nx, ny, cellSize, seeds) : new Float32Array(d.n).fill(Infinity);
  stopCache.set(src, out);
  return out;
}

/**
 * The transit anchor: each cell's score, 0 to 1, for being a place new development anchors to transit. The larger of a cell's
 * closeness to a stop (1 at the stop, 0 at `reach` meters of walking) and `LINE_WEIGHT` times its closeness to a line (0 at 0.6 `reach`
 * from it): a stop is the best anchor, a line between stops a lesser one. Shared with the transit-grid scaffold for seeds (#160).
 */
export function transitAnchor(d: CellData, cluster: Pick<ClusterParams, 'reach'>, src: TransitSource = todaySource(d)): Float32Array {
  const dS = stopDistance(d, src), dL = lineDistance(d, src);
  const reach = Math.max(100, cluster.reach);
  const out = new Float32Array(d.n);
  for (let i = 0; i < d.n; i++) {
    const s = dS[i] >= FAR ? 0 : clamp01(1 - dS[i] / reach);
    const l = LINE_WEIGHT * clamp01(1 - dL[i] / (0.6 * reach));
    out[i] = s > l ? s : l;
  }
  return out;
}

// ------------------------------------------------------------------------------------ the route network

export interface RouteNet {
  /** Node positions, local meters. */
  x: Float32Array;
  y: Float32Array;
  /** CSR adjacency, with the length (m) of each link. */
  off: Uint32Array;
  to: Uint32Array;
  len: Float32Array;
  /** Per cell: the route node it attaches to (-1 for none within `ATTACH`), and its straight-line distance (m) to it. */
  nodeOf: Int32Array;
  dNode: Float32Array;
  /** Kernels by reach, built on first use. */
  kernels: Map<number, RouteKernel>;
}

/** Sparse node-to-node weights exp(-d / reach), in CSR form, over distances along the route graph (truncated at 2.5 reach). */
export interface RouteKernel { off: Uint32Array; to: Uint32Array; w: Float32Array }

const netCache = new WeakMap<TransitSource, RouteNet>();

/** The source's routes as a graph (cached per source). */
export function routeNet(d: CellData, src: TransitSource): RouteNet {
  const hit = netCache.get(src);
  if (hit) return hit;
  const { nx, cellSize } = d.manifest;
  const px: number[] = [], py: number[] = [], line: number[] = [];
  const edges: [number, number, number][] = [];
  if (src.lines.length) {
    let total = 0;
    for (const l of src.lines) for (let k = 1; k < l.length; k++) total += Math.hypot(l[k][0] - l[k - 1][0], l[k][1] - l[k - 1][1]);
    const spacing = Math.max(NODE_SPACING, cellSize * 1.5, total / MAX_NODES);
    src.lines.forEach((l, li) => {
      let prev = -1;
      const push = (x: number, y: number) => {
        const id = px.length;
        px.push(x); py.push(y); line.push(li);
        if (prev >= 0) edges.push([prev, id, Math.hypot(x - px[prev], y - py[prev])]);
        prev = id;
      };
      push(l[0][0], l[0][1]);
      let travelled = 0, nextAt = spacing;
      for (let k = 1; k < l.length; k++) {
        const [x0, y0] = l[k - 1], [x1, y1] = l[k];
        const len = Math.hypot(x1 - x0, y1 - y0);
        for (; nextAt <= travelled + len && len > 0; nextAt += spacing) {
          const t = (nextAt - travelled) / len;
          push(x0 + (x1 - x0) * t, y0 + (y1 - y0) * t);
        }
        travelled += len;
      }
      const last = l[l.length - 1];
      if (travelled - (nextAt - spacing) > spacing * 0.3) push(last[0], last[1]);
    });
    // Lines meet where their nodes are close: one transfer apart.
    const g = new Map<number, number[]>();
    const key = (x: number, y: number) => Math.floor(x / spacing) * 100003 + Math.floor(y / spacing);
    px.forEach((x, i) => { const k = key(x, py[i]); (g.get(k) ?? g.set(k, []).get(k)!).push(i); });
    for (let i = 0; i < px.length; i++) {
      const cx = Math.floor(px[i] / spacing), cy = Math.floor(py[i] / spacing);
      for (let dx = -1; dx <= 1; dx++)
        for (let dy = -1; dy <= 1; dy++)
          for (const j of g.get((cx + dx) * 100003 + cy + dy) ?? []) {
            if (j <= i || line[j] === line[i]) continue;
            const dd = Math.hypot(px[i] - px[j], py[i] - py[j]);
            if (dd <= spacing * 0.8) edges.push([i, j, dd + TRANSFER]);
          }
    }
  } else {
    // Stops alone: each links to its nearest few, so a pull spreads from stop to stop.
    for (let s = 0; s < src.stops.length; s += 2) { px.push(src.stops[s]); py.push(src.stops[s + 1]); }
    const m = px.length;
    const cell = 1500;
    const g = new Map<number, number[]>();
    const key = (cx: number, cy: number) => cx * 100003 + cy;
    px.forEach((x, i) => { const k = key(Math.floor(x / cell), Math.floor(py[i] / cell)); (g.get(k) ?? g.set(k, []).get(k)!).push(i); });
    for (let i = 0; i < m; i++) {
      const cx = Math.floor(px[i] / cell), cy = Math.floor(py[i] / cell);
      const near: [number, number][] = [];
      for (let dx = -1; dx <= 1; dx++)
        for (let dy = -1; dy <= 1; dy++)
          for (const j of g.get(key(cx + dx, cy + dy)) ?? []) if (j !== i) near.push([Math.hypot(px[i] - px[j], py[i] - py[j]), j]);
      near.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
      for (const [dd, j] of near.slice(0, STOP_NEIGHBORS)) edges.push([Math.min(i, j), Math.max(i, j), dd * 1.25]);
    }
  }
  const m = px.length;
  const deg = new Uint32Array(m + 1);
  for (const [a, b] of edges) { deg[a + 1]++; deg[b + 1]++; }
  for (let i = 0; i < m; i++) deg[i + 1] += deg[i];
  const fill = deg.slice(0, m);
  const to = new Uint32Array(deg[m]), len = new Float32Array(deg[m]);
  for (const [a, b, w] of edges) { to[fill[a]] = b; len[fill[a]++] = w; to[fill[b]] = a; len[fill[b]++] = w; }
  // Each cell attaches to its nearest node, through a hash grid of the nodes.
  const nodeOf = new Int32Array(d.n).fill(-1);
  const dNode = new Float32Array(d.n).fill(Infinity);
  const cell = ATTACH;
  const grid = new Map<number, number[]>();
  px.forEach((x, i) => { const k = Math.floor(x / cell) * 100003 + Math.floor(py[i] / cell); (grid.get(k) ?? grid.set(k, []).get(k)!).push(i); });
  for (let i = 0; i < d.n; i++) {
    if (!d.fields.city[i]) continue;
    const x = ((i % nx) + 0.5) * cellSize, y = (((i / nx) | 0) + 0.5) * cellSize;
    const cx = Math.floor(x / cell), cy = Math.floor(y / cell);
    let best = ATTACH, bj = -1;
    for (let dx = -1; dx <= 1; dx++)
      for (let dy = -1; dy <= 1; dy++)
        for (const j of grid.get((cx + dx) * 100003 + cy + dy) ?? []) {
          const dd = Math.hypot(x - px[j], y - py[j]);
          if (dd < best) { best = dd; bj = j; }
        }
    if (bj >= 0) { nodeOf[i] = bj; dNode[i] = best; }
  }
  const net: RouteNet = {
    x: Float32Array.from(px), y: Float32Array.from(py), off: deg, to, len, nodeOf, dNode, kernels: new Map(),
  };
  netCache.set(src, net);
  return net;
}

/** The route graph's kernel for one reach (cached on the network): from every node, exp(-d / reach) to each node within 2.5 reach along it. */
export function routeKernel(net: RouteNet, reach: number): RouteKernel {
  const hit = net.kernels.get(reach);
  if (hit) return hit;
  const m = net.x.length;
  const limit = 2.5 * reach;
  const off = new Uint32Array(m + 1);
  const toL: number[] = [], wL: number[] = [];
  const dist = new Float32Array(m).fill(Infinity);
  const touched: number[] = [];
  for (let s = 0; s < m; s++) {
    const heap = new Heap();
    dist[s] = 0; touched.push(s);
    heap.push(s, 0);
    while (heap.size) {
      const [u, du] = heap.pop();
      if (du > dist[u]) continue;
      toL.push(u); wL.push(Math.exp(-du / reach));
      for (let e = net.off[u]; e < net.off[u + 1]; e++) {
        const v = net.to[e], dv = Math.fround(du + net.len[e]);
        if (dv < dist[v] && dv <= limit) { dist[v] = dv; touched.push(v); heap.push(v, dv); }
      }
    }
    for (const t of touched) dist[t] = Infinity;
    touched.length = 0;
    off[s + 1] = toL.length;
  }
  const k: RouteKernel = { off, to: Uint32Array.from(toL), w: Float32Array.from(wL) };
  net.kernels.set(reach, k);
  return k;
}
