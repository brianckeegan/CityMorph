/**
 * Routing on today's thoroughfares (issue #51). A repaired city's transit lines run over the
 * walking network, but a bus or train does not cut through cul-de-sacs or along footpaths: it
 * follows the arterials and collectors, and uses local streets only for the last stretch to a
 * center. The pipeline tags every arc of the walk graph with a class (`WalkGraph.cls`: 0 path,
 * 1 local, 2 collector, 3 arterial); here each class gets a routing cost multiplier. The cost
 * only chooses the path: lengths, travel times and metrics keep the true meters.
 *
 * Bundles built before the classes existed have no `cls`, and routing keeps plain lengths.
 */

import type { WalkGraph } from '../types';
import { Heap } from './network';

/** Cost per meter by class [path, local, collector, arterial]; paths are closed to vehicle lines. */
export const CLASS_COST: readonly number[] = [Infinity, 4, 1.2, 1];

/** Thoroughfares: collectors and arterials. */
export const isThoroughfare = (cls: number) => cls >= 2;

const costCache = new WeakMap<WalkGraph, Float32Array>();
/** Routing cost of every arc: its length times the multiplier of its class (infinite for paths). */
export function routingCosts(w: WalkGraph): Float32Array {
  const hit = costCache.get(w);
  if (hit) return hit;
  const cls = w.cls!;
  const out = new Float32Array(w.lengths.length);
  for (let k = 0; k < out.length; k++) out[k] = w.lengths[k] * CLASS_COST[cls[k]];
  costCache.set(w, out);
  return out;
}

/** The arc costs to route a repaired city's lines on, or the true lengths without classes. */
export function arcCosts(w: WalkGraph): Float32Array {
  return w.cls ? routingCosts(w) : w.lengths;
}

interface NodeIndex {
  cell: number;
  buckets: Map<number, number[]>;
  /** Best class on any arc at each node (0 when it has only paths). */
  best: Uint8Array;
}

const indexCache = new WeakMap<WalkGraph, NodeIndex>();
const CELL = 250;
const bucketKey = (cx: number, cy: number) => cx * 100_000 + cy;

function nodeIndex(w: WalkGraph): NodeIndex {
  const hit = indexCache.get(w);
  if (hit) return hit;
  const n = w.offsets.length - 1;
  const best = new Uint8Array(n);
  for (let v = 0; v < n; v++) for (let k = w.offsets[v]; k < w.offsets[v + 1]; k++) best[v] = Math.max(best[v], w.cls![k]);
  const buckets = new Map<number, number[]>();
  for (let v = 0; v < n; v++) {
    if (best[v] === 0) continue; // a node of paths only is no place for a vehicle line
    const key = bucketKey(Math.floor(w.xy[2 * v] / CELL), Math.floor(w.xy[2 * v + 1] / CELL));
    const list = buckets.get(key);
    if (list) list.push(v); else buckets.set(key, [v]);
  }
  const idx = { cell: CELL, buckets, best };
  indexCache.set(w, idx);
  return idx;
}

/**
 * The node a line should start or end at near (x, y): the closest node on a thoroughfare within
 * `reach` m; failing that, the closest node on a local street (the line then runs on local
 * streets only for the last stretch, where no thoroughfare reaches). -1 when no street node is
 * that close.
 */
export function snapToThoroughfare(w: WalkGraph, x: number, y: number, reach = 400): number {
  const ix = nodeIndex(w);
  const r = Math.ceil(reach / ix.cell);
  const cx = Math.floor(x / ix.cell), cy = Math.floor(y / ix.cell);
  let bestV = -1, bestScore = Infinity;
  for (let dx = -r; dx <= r; dx++)
    for (let dy = -r; dy <= r; dy++)
      for (const v of ix.buckets.get(bucketKey(cx + dx, cy + dy)) ?? []) {
        const d = Math.hypot(w.xy[2 * v] - x, w.xy[2 * v + 1] - y);
        if (d > reach) continue;
        // Any thoroughfare node in reach beats every local one.
        const score = d + (isThoroughfare(ix.best[v]) ? 0 : 2 * reach);
        if (score < bestScore) { bestScore = score; bestV = v; }
      }
  return bestV;
}

/** Reusable state for many short point-to-point searches on one graph. */
export class Router {
  private dist: Float64Array;
  private pred: Int32Array;
  private stamp: Uint32Array;
  private run = 0;
  private readonly cost: Float32Array;

  constructor(private w: WalkGraph) {
    const n = w.offsets.length - 1;
    this.dist = new Float64Array(n);
    this.pred = new Int32Array(n);
    this.stamp = new Uint32Array(n);
    this.cost = arcCosts(w);
  }

  /** Cheapest path src -> dst as the list of nodes (both ends included), searching up to `limit` cost; null if none. */
  path(src: number, dst: number, limit: number): number[] | null {
    if (src === dst) return [src];
    const { w, dist, pred, stamp, cost } = this;
    const run = ++this.run;
    const heap = new Heap();
    dist[src] = 0; pred[src] = -1; stamp[src] = run;
    heap.push(src, 0);
    while (heap.size) {
      const [u, du] = heap.pop();
      if (du > dist[u]) continue;
      if (u === dst) break;
      for (let k = w.offsets[u]; k < w.offsets[u + 1]; k++) {
        const nd = du + cost[k];
        if (!(nd <= limit)) continue;
        const v = w.targets[k];
        if (stamp[v] !== run || nd < dist[v]) { stamp[v] = run; dist[v] = nd; pred[v] = u; heap.push(v, nd); }
      }
    }
    if (stamp[dst] !== run) return null;
    const out = [dst];
    for (let v = dst; v !== src; ) { v = pred[v]; out.push(v); }
    return out.reverse();
  }
}

/**
 * Lays a coarse set of line segments (from the regional grid) onto the thoroughfares: each
 * segment's ends snap to a thoroughfare node and the segment becomes the cheapest street path
 * between them. Streets used by several segments appear once, at the load of the busiest.
 * Segments that cannot be matched (no street nearby, or no route) stay straight, joined to the
 * snapped ends of their neighbors.
 */
export function followThoroughfares(w: WalkGraph, segs: number[], load: number[]): { segs: number[]; load: number[] } {
  const router = new Router(w);
  const snapped = new Map<string, number>();
  const snap = (x: number, y: number) => {
    const key = `${Math.round(x)},${Math.round(y)}`;
    let v = snapped.get(key);
    if (v === undefined) { v = snapToThoroughfare(w, x, y); snapped.set(key, v); }
    return v;
  };
  const n = w.offsets.length - 1;
  const used = new Map<number, number>();
  const outSegs: number[] = [], outLoad: number[] = [];
  for (let e = 0; e < load.length; e++) {
    const [ax, ay, bx, by] = [segs[4 * e], segs[4 * e + 1], segs[4 * e + 2], segs[4 * e + 3]];
    const a = snap(ax, ay), b = snap(bx, by);
    const straight = Math.hypot(bx - ax, by - ay);
    const path = a >= 0 && b >= 0 ? router.path(a, b, 3 * straight + 1500) : null;
    if (!path) {
      // No street route: the segment stays straight, but from the snapped nodes where its ends
      // found one, so it still meets the street paths of the segments beside it (a line that
      // ends 300 m short of the next would split the network).
      outSegs.push(a >= 0 ? w.xy[2 * a] : ax, a >= 0 ? w.xy[2 * a + 1] : ay, b >= 0 ? w.xy[2 * b] : bx, b >= 0 ? w.xy[2 * b + 1] : by);
      outLoad.push(load[e]);
      continue;
    }
    for (let k = 1; k < path.length; k++) {
      const u = path[k - 1], v = path[k];
      const key = Math.min(u, v) * n + Math.max(u, v);
      used.set(key, Math.max(used.get(key) ?? 0, load[e]));
    }
  }
  for (const [key, l] of used) {
    const u = Math.floor(key / n), v = key % n;
    outSegs.push(w.xy[2 * u], w.xy[2 * u + 1], w.xy[2 * v], w.xy[2 * v + 1]);
    outLoad.push(l);
  }
  return { segs: outSegs, load: outLoad };
}
