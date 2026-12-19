/**
 * In-browser walking distances on the street network shipped by the pipeline
 * (walkgraph.bin). Used for centers sited anywhere (terrain siting), where the
 * precomputed city2graph matrix only covers the OSM activity clusters.
 */

import type { WalkGraph } from '../types';

export const UNREACHABLE = 65535;

/** Min-heap of (node, distance) pairs keyed on distance. */
export class Heap {
  private nodes: number[] = [];
  private keys: number[] = [];

  get size(): number {
    return this.nodes.length;
  }

  push(node: number, key: number): void {
    const { nodes, keys } = this;
    let i = nodes.length;
    nodes.push(node);
    keys.push(key);
    while (i > 0) {
      const parent = (i - 1) >> 1;
      if (keys[parent] <= key) break;
      nodes[i] = nodes[parent];
      keys[i] = keys[parent];
      i = parent;
    }
    nodes[i] = node;
    keys[i] = key;
  }

  pop(): [number, number] {
    const { nodes, keys } = this;
    const top: [number, number] = [nodes[0], keys[0]];
    const lastN = nodes.pop()!, lastK = keys.pop()!;
    const n = nodes.length;
    if (n > 0) {
      let i = 0;
      for (;;) {
        let c = 2 * i + 1;
        if (c >= n) break;
        if (c + 1 < n && keys[c + 1] < keys[c]) c++;
        if (keys[c] >= lastK) break;
        nodes[i] = nodes[c];
        keys[i] = keys[c];
        i = c;
      }
      nodes[i] = lastN;
      keys[i] = lastK;
    }
    return top;
  }
}

/** Shortest walking distance (m) from `source` to every node, stopping at `limit`. */
export function dijkstra(g: WalkGraph, source: number, limit: number, out: Float32Array): void {
  out.fill(Infinity);
  out[source] = 0;
  const heap = new Heap();
  heap.push(source, 0);
  while (heap.size) {
    const [u, du] = heap.pop();
    if (du > out[u] || du > limit) continue;
    for (let e = g.offsets[u]; e < g.offsets[u + 1]; e++) {
      const v = g.targets[e];
      // Work in float32, like `out`: a float64 key that rounds on storage would look
      // stale when popped (du > out[u]) and the node would never be settled.
      const dv = Math.fround(du + g.lengths[e]);
      if (dv < out[v] && dv <= limit) {
        out[v] = dv;
        heap.push(v, dv);
      }
    }
  }
}

/**
 * Walking meters from the network node nearest `cell` to every grid cell, written into
 * `row` (UNREACHABLE where farther than `limit` or off-network). Cells add their own
 * snap distance to the network; the center's snap is ignored (it is a point on it).
 */
export function cellDistancesFrom(
  g: WalkGraph, cell: number, snap: Float32Array, limit: number, row: Uint16Array, scratch: Float32Array,
): boolean {
  row.fill(UNREACHABLE);
  const src = g.cellNode[cell];
  if (src < 0) return false;
  dijkstra(g, src, limit, scratch);
  for (let i = 0; i < row.length; i++) {
    const node = g.cellNode[i];
    if (node < 0) continue;
    const dd = scratch[node] + snap[i];
    if (dd <= limit) row[i] = Math.round(dd);
  }
  row[cell] = 0;
  return true;
}
