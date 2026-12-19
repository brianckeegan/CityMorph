/**
 * Routing on today's thoroughfares (issues #51 and #85). A repaired city's transit lines follow
 * the arterials and collectors, as a bus does; they do not cut through cul-de-sacs or along
 * footpaths.
 *
 * Since bundle format 2 the lines route on the vehicle layer (`CellData.road`): the thoroughfares
 * (and motorways) of the drive graph, which stays one network where the walk graph, with its
 * motorways, trunks and `foot=no` ways left out, falls into pieces. Each node of it records the
 * walk-graph node it meets (`walkNode`); stops sit only there, so no stop lands on a motorway.
 * Without the layer (older bundles and cities built before it) the lines route on the walk
 * graph's classed arcs (`WalkGraph.cls`: 0 path, 1 local, 2 collector, 3 arterial), and without
 * classes on plain lengths. Either way the class gives a routing cost multiplier that only
 * chooses the path: lengths, travel times and metrics keep the true meters.
 */

import type { WalkGraph } from '../types';
import { Heap } from './network';

/** A network lines can be routed on: the vehicle layer, or the walk graph (with or without classes). */
export type Routable = Pick<WalkGraph, 'xy' | 'offsets' | 'targets' | 'lengths'> & { cls?: Uint8Array; walkNode?: Int32Array };

/** Cost per meter by class [path, local, collector, arterial, motorway]; paths are closed to vehicle lines. */
export const CLASS_COST: readonly number[] = [Infinity, 4, 1.2, 1, 1];

/** Motorway class code in the vehicle layer. */
export const MOTORWAY = 4;

/** Thoroughfares: collectors and arterials. */
export const isThoroughfare = (cls: number) => cls >= 2;

const costCache = new WeakMap<Routable, Float32Array>();
/** Routing cost of every arc: its length times the multiplier of its class (infinite for paths). */
export function routingCosts(w: Routable): Float32Array {
  const hit = costCache.get(w);
  if (hit) return hit;
  const cls = w.cls!;
  const out = new Float32Array(w.lengths.length);
  for (let k = 0; k < out.length; k++) out[k] = w.lengths[k] * CLASS_COST[cls[k]];
  costCache.set(w, out);
  return out;
}

/** The arc costs to route a repaired city's lines on, or the true lengths without classes. */
export function arcCosts(w: Routable): Float32Array {
  return w.cls ? routingCosts(w) : w.lengths;
}

interface NodeIndex {
  cell: number;
  buckets: Map<number, number[]>;
  /** Best class on any arc at each node (0 when it has only paths). */
  best: Uint8Array;
  /** 1 for the nodes of the largest connected piece of the network, 0 for stubs cut off from it. */
  main: Uint8Array;
}

/** Marks the nodes of the network's largest connected piece (arcs taken as two-way). */
function largestPiece(w: Routable): Uint8Array {
  const n = w.offsets.length - 1;
  const parent = Int32Array.from({ length: n }, (_, i) => i);
  const find = (a: number): number => { while (parent[a] !== a) a = parent[a] = parent[parent[a]]; return a; };
  for (let u = 0; u < n; u++) for (let k = w.offsets[u]; k < w.offsets[u + 1]; k++) parent[find(u)] = find(w.targets[k]);
  const size = new Int32Array(n);
  let top = 0;
  for (let v = 0; v < n; v++) { const r = find(v); if (++size[r] > size[top]) top = r; }
  const out = new Uint8Array(n);
  for (let v = 0; v < n; v++) out[v] = find(v) === find(top) ? 1 : 0;
  return out;
}

const indexCache = new WeakMap<Routable, NodeIndex>();
const CELL = 250;
const bucketKey = (cx: number, cy: number) => cx * 100_000 + cy;

function nodeIndex(w: Routable): NodeIndex {
  const hit = indexCache.get(w);
  if (hit) return hit;
  const n = w.offsets.length - 1;
  const best = new Uint8Array(n);
  // A node only motorways reach counts as having no street (no stop, nowhere to start a line).
  for (let v = 0; v < n; v++)
    for (let k = w.offsets[v]; k < w.offsets[v + 1]; k++) if (w.cls![k] !== MOTORWAY) best[v] = Math.max(best[v], w.cls![k]);
  const buckets = new Map<number, number[]>();
  for (let v = 0; v < n; v++) {
    if (best[v] === 0) continue; // a node of paths only is no place for a vehicle line
    const key = bucketKey(Math.floor(w.xy[2 * v] / CELL), Math.floor(w.xy[2 * v + 1] / CELL));
    const list = buckets.get(key);
    if (list) list.push(v); else buckets.set(key, [v]);
  }
  const idx = { cell: CELL, buckets, best, main: largestPiece(w) };
  indexCache.set(w, idx);
  return idx;
}

/**
 * The node a line should start or end at near (x, y): the closest node on a thoroughfare within
 * `reach` m; failing that, the closest node on a local street (the line then runs on local
 * streets only for the last stretch, where no thoroughfare reaches). A node of the network's
 * largest connected piece beats a closer one on a disconnected stub (a cul-de-sac cut off from
 * the rest would leave the line nowhere to go). -1 when no street node is that close.
 */
export function snapToThoroughfare(w: Routable, x: number, y: number, reach = 400): number {
  const ix = nodeIndex(w);
  const r = Math.ceil(reach / ix.cell);
  const cx = Math.floor(x / ix.cell), cy = Math.floor(y / ix.cell);
  let bestV = -1, bestScore = Infinity;
  for (let dx = -r; dx <= r; dx++)
    for (let dy = -r; dy <= r; dy++)
      for (const v of ix.buckets.get(bucketKey(cx + dx, cy + dy)) ?? []) {
        const d = Math.hypot(w.xy[2 * v] - x, w.xy[2 * v + 1] - y);
        if (d > reach) continue;
        // Any thoroughfare node in reach beats every local one, and the main network beats a stub.
        const score = d + (isThoroughfare(ix.best[v]) ? 0 : 2 * reach) + (ix.main[v] ? 0 : 4 * reach);
        if (score < bestScore) { bestScore = score; bestV = v; }
      }
  return bestV;
}

/**
 * Snap reach (m) for a grid node with no street within the usual 400 m (open land, a river edge,
 * the far side of a motorway). The node still joins the street network, 400 to 1000 m away, so
 * its corridors are not drawn through open land and the network stays connected.
 */
export const WIDE_REACH = 1000;
/**
 * A segment's route is searched at 3 x its straight length + 1.5 km of cost first; where a river
 * or motorway with no crossing nearby forces a long way round, a second search allows this many
 * times the straight length + 3 km. The detour runs along streets that other segments use too.
 */
export const DETOUR_COST = 12;

/** Reusable state for many short point-to-point searches on one graph. */
export class Router {
  private dist: Float64Array;
  private pred: Int32Array;
  private stamp: Uint32Array;
  private run = 0;
  private readonly cost: Float32Array;

  constructor(private w: Routable) {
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
 * Stop policy (issue #85): a stop sits only on a node that meets the walk graph (`walkNode`), so
 * riders arrive on foot along streets that exist for pedestrians. Motorway-only nodes never meet
 * it, so motorways carry lines (express runs) but get no stops except at an interchange, where a
 * ramp meets a thoroughfare. This lists, as flat [x, y, ...], the given nodes of a vehicle layer
 * that cannot host a stop. A network without `walkNode` (the walk graph) bars none.
 */
export function noStopPoints(w: Routable, nodes: Iterable<number>): number[] {
  const out: number[] = [];
  if (!w.walkNode) return out;
  for (const v of nodes) if (w.walkNode[v] < 0) out.push(w.xy[2 * v], w.xy[2 * v + 1]);
  return out;
}

/** How often a routing fell back to something that is not a street: straight links out of `of` segments. */
export interface Fallbacks {
  links: number;
  of: number;
  /** Of `links`: segments with an end that found no street in reach. */
  unsnapped?: number;
  /** Of `links`: segments whose snapped ends have no street route between them. */
  unrouted?: number;
}

/**
 * Lays a coarse set of line segments (from the regional grid) onto the thoroughfares: each
 * segment's ends snap to a thoroughfare node and the segment becomes the cheapest street path
 * between them. Streets used by several segments appear once, at the load of the busiest.
 * Segments that cannot be matched (no street nearby, or no route) stay straight, joined to the
 * snapped ends of their neighbors; `fallbacks` counts them. `noStop` lists the nodes used that
 * cannot host a stop (see `noStopPoints`).
 */
export function followThoroughfares(w: Routable, segs: number[], load: number[]): { segs: number[]; load: number[]; noStop: number[]; fallbacks: Fallbacks } {
  const router = new Router(w);
  const snapped = new Map<string, number>();
  const snap = (x: number, y: number) => {
    const key = `${Math.round(x)},${Math.round(y)}`;
    let v = snapped.get(key);
    if (v === undefined) {
      v = snapToThoroughfare(w, x, y);
      if (v < 0) v = snapToThoroughfare(w, x, y, WIDE_REACH);
      snapped.set(key, v);
    }
    return v;
  };
  const n = w.offsets.length - 1;
  const used = new Map<number, number>();
  const outSegs: number[] = [], outLoad: number[] = [];
  let straightLinks = 0, unsnapped = 0, unrouted = 0;
  for (let e = 0; e < load.length; e++) {
    const [ax, ay, bx, by] = [segs[4 * e], segs[4 * e + 1], segs[4 * e + 2], segs[4 * e + 3]];
    const a = snap(ax, ay), b = snap(bx, by);
    const straight = Math.hypot(bx - ax, by - ay);
    let path = a >= 0 && b >= 0 ? router.path(a, b, 3 * straight + 1500) : null;
    if (!path && a >= 0 && b >= 0) path = router.path(a, b, DETOUR_COST * straight + 3000);
    if (!path) {
      // No street route: the segment stays straight, but from the snapped nodes where its ends
      // found one, so it still meets the street paths of the segments beside it (a line that
      // ends 300 m short of the next would split the network).
      outSegs.push(a >= 0 ? w.xy[2 * a] : ax, a >= 0 ? w.xy[2 * a + 1] : ay, b >= 0 ? w.xy[2 * b] : bx, b >= 0 ? w.xy[2 * b + 1] : by);
      outLoad.push(load[e]);
      straightLinks++;
      if (a < 0 || b < 0) unsnapped++; else unrouted++;
      continue;
    }
    for (let k = 1; k < path.length; k++) {
      const u = path[k - 1], v = path[k];
      const key = Math.min(u, v) * n + Math.max(u, v);
      used.set(key, Math.max(used.get(key) ?? 0, load[e]));
    }
  }
  const nodes = new Set<number>();
  for (const [key, l] of used) {
    const u = Math.floor(key / n), v = key % n;
    nodes.add(u);
    nodes.add(v);
    outSegs.push(w.xy[2 * u], w.xy[2 * u + 1], w.xy[2 * v], w.xy[2 * v + 1]);
    outLoad.push(l);
  }
  return { segs: outSegs, load: outLoad, noStop: noStopPoints(w, nodes), fallbacks: { links: straightLinks, of: load.length, unsnapped, unrouted } };
}
