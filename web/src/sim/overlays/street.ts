/**
 * Overlay: street space (issue #126), after the superblocks of Barcelona (Rueda 2018) and the low-traffic
 * neighborhoods of London and the Netherlands (Aldred and Goodman 2020). A stackable layer on the seven steps,
 * run before Step 3, that makes the street network structure a plan of its own.
 *
 * On today's street network (the walk graph, with a class per arc: 0 path, 1 local, 2 collector, 3 arterial):
 *
 *   1. The collectors and arterials are the perimeter. The local streets between them fall into connected
 *      pieces: the candidate calm cells. A piece joins no other through a perimeter intersection.
 *   2. A piece qualifies when it is about `cellSize` across (half to one and a half times it, or twice in
 *      superblock mode, which also cuts larger pieces along a lattice of designated through streets) and has
 *      at least one gate, a perimeter intersection that a local street of the piece leaves by.
 *   3. Modal filters remove the through routes. Every interior node belongs to its nearest gate (a multi-source
 *      shortest-path search); a local arc between two different gates' territories is closed to cars with a
 *      bollard or planter. Every node keeps an open route to its own gate, so residents, deliveries and
 *      emergency vehicles reach every address, and pedestrians and cyclists pass every filter, so each cell is
 *      walkable end to end. No two gates stay connected through the interior.
 *   4. The interior street area is reclaimed as green space or plaza, and the plan reports what it costs: the
 *      detour a through trip makes by the perimeter and the trips that move onto the perimeter roads.
 *
 * Pure functions over the walk graph and the cell fields, so they run in a Web Worker and in tests. A graph
 * without street classes (older bundles) has nothing to analyze, and the overlay then does nothing.
 *
 * What it does not model: traffic volumes, street widths (the road share of each cell and a width per class
 * stand in), parking, or evaporation of traffic. The displaced-trip figures are an indicator that scales with the
 * residents of the cells, not a forecast.
 */

import type { CellData, LandCover, Metrics, Params, SimResult, StreetMode, StreetOverlay, StreetSpaceStats, WalkGraph } from '../../types';
import { Heap } from '../network';
import { GREEN_TO_WALK_TO, nearParks } from '../metrics';
import { ratio } from '../ratio';
import { STREET_WIDTH } from '../standards';
import { isCityCell } from '../today';

/** Arc kinds in `StreetPlan.arcKind`. */
export const ARC_OTHER = 0; // a path, or a street outside every calm cell
export const ARC_PERIMETER = 1; // a collector or an arterial
export const ARC_OPEN = 2; // an interior street open to local traffic (including the way in from each gate)
export const ARC_FILTER = 3; // an interior street with a modal filter: closed to cars, open to walking and cycling
export const ARC_RING = 4; // superblock mode: a local street designated as a through street between calm cells

/** Cell qualifies when its extent (longest side of its bounding box) is at most this multiple of `cellSize`, by mode. */
export const MAX_EXTENT: Record<StreetMode, number> = { filters: 1.5, superblocks: 2 };
/** ... and when the square root of its bounding-box area is at least this multiple of `cellSize`. */
export const MIN_SIZE = 0.5;
/** Fewest street intersections in a calm cell. */
export const MIN_NODES = 6;
/** Share of the interior street area reclaimed at reclaim = 1: pocket plazas at the filters, or the whole interior street. */
export const RECLAIM_REACH: Record<StreetMode, number> = { filters: 0.2, superblocks: 1 };
/** Of the reclaimed street, the share that becomes buildable frontage (the rest is green space or plaza). */
export const RECLAIM_FRONTAGE = 0.25;
/** Suitability bonus for a cell inside a calm cell: access to a quiet street. */
export const QUIET_BONUS = 0.04;
/** Street width (m) by arc class [path, local, collector, arterial], to split a cell's road area. Paths are not in it. */
export const ARC_WIDTH: readonly number[] = [0, STREET_WIDTH.local, STREET_WIDTH.collector, STREET_WIDTH.arterial];
/** Gates examined per cell for the through routes and the detour (the nearest to the cell's middle if it has more). */
const GATE_CAP = 10;
/** Vehicle trips per resident per day, and the share of a local street's trips that pass through (assumptions). */
export const TRIPS_PER_RESIDENT = 3;
export const THROUGH_SHARE = 0.15;

export interface CalmCell {
  /** Intersections inside the cell, and the perimeter intersections it opens onto (its gates). */
  nodes: number;
  gates: number;
  /** Territories after filtering (gates that own an interior intersection). */
  regions: number;
  /** Modal filters (closed interior arcs, counted once). */
  filters: number;
  /** Interior street length (km), counted once. */
  localKm: number;
  /** Through route length removed (km): interior arcs on a shortest path between two gates. */
  throughKm: number;
  /** Bounding box (m): x0, y0, x1, y1. */
  box: [number, number, number, number];
  /** Gate pairs that had an interior route, the share of them the perimeter now serves, and detour sums (m). */
  pairs: number;
  displaced: number;
  /** Sum over displaced pairs of the added distance by the perimeter, and of the perimeter distance itself (m). */
  added: number;
  perimeter: number;
  unrouted: number;
  /** Perimeter road length (km) bounding the cell. */
  perimeterKm: number;
  /** The same roads as arcs of the walk graph, so a road two cells share is counted once in the totals. */
  perimeterArcs: number[];
}

export interface StreetPlan {
  mode: StreetMode;
  cellSize: number;
  cells: CalmCell[];
  /** Calm cell of each walk-graph node, or -1. */
  cellOfNode: Int32Array;
  /** Kind of each walk-graph arc (ARC_*). */
  arcKind: Uint8Array;
  /** Per grid cell: the calm cell it lies in (index into `cells`), or -1. */
  cellOf: Int32Array;
  /** Per grid cell: share of its street area (width-weighted) that is interior street. */
  interiorShare: Float32Array;
  /** Per grid cell: share of the cell's area reclaimed from interior street (at most its road share times interiorShare). */
  reclaim: Float32Array;
  /** Flat [x, y, ...] midpoints of the modal filters, local meters. */
  filterPoints: number[];
  /** Hectares of interior street (all grid cells), and of it reclaimed. */
  interiorHa: number;
  reclaimedHa: number;
  filters: number;
  throughKm: number;
}

/** Whether the overlay can run on this city: it needs the classed walk graph. */
export const hasStreetClasses = (d: CellData): boolean => !!d.walk?.cls;

/** Reusable single-source shortest-path scratch over one graph. */
class Search {
  readonly dist: Float64Array;
  readonly pred: Int32Array;
  private touched: number[] = [];
  constructor(n: number) {
    this.dist = new Float64Array(n).fill(Infinity);
    this.pred = new Int32Array(n).fill(-1);
  }
  reset(): void {
    for (const t of this.touched) { this.dist[t] = Infinity; this.pred[t] = -1; }
    this.touched.length = 0;
  }
  /** Shortest distances from `src`; `arcOk(k, u, v)` says whether arc k (u to v) may be used, and `expand(u)` whether to leave u. */
  run(g: WalkGraph, src: number, limit: number, arcOk: (k: number, u: number, v: number) => boolean, expand: (u: number) => boolean = () => true): void {
    this.reset();
    const { dist, pred, touched } = this;
    dist[src] = 0;
    touched.push(src);
    const heap = new Heap();
    heap.push(src, 0);
    while (heap.size) {
      const [u, du] = heap.pop();
      if (du > dist[u] || du > limit) continue;
      if (u !== src && !expand(u)) continue;
      for (let k = g.offsets[u]; k < g.offsets[u + 1]; k++) {
        const v = g.targets[k];
        const nd = du + g.lengths[k];
        if (nd < dist[v] && nd <= limit && arcOk(k, u, v)) {
          if (dist[v] === Infinity) touched.push(v);
          dist[v] = nd;
          pred[v] = k;
          heap.push(v, nd);
        }
      }
    }
  }
}

/** The arc that runs the other way (v to u) next to arc k (u to v), or -1; of parallel arcs, the one of the same length. */
function reverseArc(g: WalkGraph, k: number, u: number): number {
  const v = g.targets[k];
  let best = -1;
  for (let r = g.offsets[v]; r < g.offsets[v + 1]; r++) {
    if (g.targets[r] !== u) continue;
    if (g.lengths[r] === g.lengths[k]) return r;
    best = r;
  }
  return best;
}

function components(g: WalkGraph, blocked: Uint8Array): Int32Array {
  const n = g.offsets.length - 1;
  const parent = Int32Array.from({ length: n }, (_, i) => i);
  const find = (a: number): number => { while (parent[a] !== a) a = parent[a] = parent[parent[a]]; return a; };
  const cls = g.cls!;
  for (let u = 0; u < n; u++) {
    if (blocked[u]) continue;
    for (let k = g.offsets[u]; k < g.offsets[u + 1]; k++) {
      const v = g.targets[k];
      if (cls[k] === 1 && !blocked[v]) parent[find(u)] = find(v);
    }
  }
  const root = new Int32Array(n);
  for (let u = 0; u < n; u++) root[u] = blocked[u] ? -1 : find(u);
  return root;
}

/**
 * Step "street cells" (before Step 3): the calm cells of today's street network, their modal filters, and the
 * interior street area each grid cell gives back. Returns null when the walk graph has no street classes.
 */
export function streetCells(d: CellData, s: StreetOverlay): StreetPlan | null {
  const g = d.walk;
  if (!g?.cls) return null;
  const cls = g.cls;
  const { nx, ny, cellSize: m } = d.manifest;
  const nGrid = d.n;
  const N = g.offsets.length - 1;
  const A = g.targets.length;
  const mode = s.mode;
  const cellSize = s.cellSize;

  // 1. Perimeter nodes: any collector or arterial arc meets them.
  const perim = new Uint8Array(N);
  for (let u = 0; u < N; u++) for (let k = g.offsets[u]; k < g.offsets[u + 1]; k++) if (cls[k] >= 2) { perim[u] = 1; break; }
  const blocked = Uint8Array.from(perim);

  // 2. Pieces of the local network. Superblock mode cuts pieces much larger than a cell along a lattice of
  // `cellSize`: between neighboring lattice points of a piece, the shortest local route becomes a designated
  // through street (a ring), and the pieces form again between the rings.
  let root = components(g, blocked);
  const ring = new Uint8Array(N);
  const ringArc = new Uint8Array(A);
  if (mode === 'superblocks') {
    const lists = new Map<number, number[]>();
    for (let u = 0; u < N; u++) {
      const r = root[u];
      if (r < 0) continue;
      const list = lists.get(r);
      if (list) list.push(u); else lists.set(r, [u]);
    }
    const search = new Search(N);
    for (const [r, list] of lists) {
      let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
      for (const u of list) {
        const x = g.xy[2 * u], y = g.xy[2 * u + 1];
        if (x < x0) x0 = x; if (y < y0) y0 = y; if (x > x1) x1 = x; if (y > y1) y1 = y;
      }
      if (Math.max(x1 - x0, y1 - y0) <= MAX_EXTENT.superblocks * cellSize) continue;
      // The piece's intersection nearest each lattice point (within a third of a cell), keyed by lattice position.
      const anchor = new Map<number, number>();
      const best = new Map<number, number>();
      for (const u of list) {
        const i = Math.round(g.xy[2 * u] / cellSize), j = Math.round(g.xy[2 * u + 1] / cellSize);
        const dd = Math.hypot(g.xy[2 * u] - i * cellSize, g.xy[2 * u + 1] - j * cellSize);
        if (dd > cellSize / 3) continue;
        const key = i * 100003 + j;
        if (dd < (best.get(key) ?? Infinity)) { best.set(key, dd); anchor.set(key, u); }
      }
      const link = (a: number, b: number) => {
        search.run(g, a, 2.2 * cellSize, (k, _u, v) => cls[k] === 1 && root[v] === r);
        if (!Number.isFinite(search.dist[b])) return;
        for (let v = b; v !== a;) {
          const k = search.pred[v];
          if (k < 0) break;
          const u = prevNode(g, k);
          const q = reverseArc(g, k, u);
          ringArc[k] = 1;
          if (q >= 0) ringArc[q] = 1;
          ring[u] = 1; ring[v] = 1;
          v = u;
        }
      };
      for (const [key, a] of anchor) {
        const i = Math.round(key / 100003), j = key - i * 100003;
        const right = anchor.get((i + 1) * 100003 + j), up = anchor.get(i * 100003 + j + 1);
        if (right !== undefined) link(a, right);
        if (up !== undefined) link(a, up);
      }
    }
    for (let u = 0; u < N; u++) if (ring[u]) blocked[u] = 1;
    root = components(g, blocked);
  }

  // 3. Which pieces are calm cells: size, enough intersections, and at least one gate.
  const byRoot = new Map<number, number[]>();
  for (let u = 0; u < N; u++) {
    const r = root[u];
    if (r < 0) continue;
    const list = byRoot.get(r);
    if (list) list.push(u); else byRoot.set(r, [u]);
  }
  const cells: CalmCell[] = [];
  const nodesOf: number[][] = [];
  const gatesOf: number[][] = [];
  const cellOfNode = new Int32Array(N).fill(-1);
  const maxExtent = MAX_EXTENT[mode] * cellSize;
  const inCity = (x: number, y: number) => {
    const gx = Math.floor(x / m), gy = Math.floor(y / m);
    return gx >= 0 && gy >= 0 && gx < nx && gy < ny && isCityCell(d.fields.city[gy * nx + gx]);
  };
  for (const list of byRoot.values()) {
    if (list.length < MIN_NODES) continue;
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const u of list) {
      const x = g.xy[2 * u], y = g.xy[2 * u + 1];
      if (x < x0) x0 = x; if (y < y0) y0 = y; if (x > x1) x1 = x; if (y > y1) y1 = y;
    }
    const w = x1 - x0, h = y1 - y0;
    if (Math.max(w, h) > maxExtent || Math.sqrt(Math.max(w, 1) * Math.max(h, 1)) < MIN_SIZE * cellSize) continue;
    const gates = new Set<number>();
    for (const u of list)
      for (let k = g.offsets[u]; k < g.offsets[u + 1]; k++) if (cls[k] === 1 && blocked[g.targets[k]]) gates.add(g.targets[k]);
    if (gates.size === 0) continue;
    // The map reaches past the city: a calm cell counts when most of its intersections are in it.
    if (2 * list.filter((u) => inCity(g.xy[2 * u], g.xy[2 * u + 1])).length <= list.length) continue;
    const id = cells.length;
    for (const u of list) cellOfNode[u] = id;
    nodesOf.push(list);
    gatesOf.push([...gates]);
    cells.push({
      nodes: list.length, gates: gates.size, regions: 0, filters: 0, localKm: 0, throughKm: 0, box: [x0, y0, x1, y1],
      pairs: 0, displaced: 0, added: 0, perimeter: 0, unrouted: 0, perimeterKm: 0, perimeterArcs: [],
    });
  }

  // 4. Modal filters: each interior node belongs to its nearest gate; an arc between two territories is closed.
  const arcKind = new Uint8Array(A);
  for (let u = 0; u < N; u++)
    for (let k = g.offsets[u]; k < g.offsets[u + 1]; k++) {
      if (cls[k] >= 2) arcKind[k] = ARC_PERIMETER;
      else if (ringArc[k]) arcKind[k] = ARC_RING;
    }
  const label = new Int32Array(N).fill(-1);
  const near = new Float64Array(N).fill(Infinity);
  const filterPoints: number[] = [];
  let filters = 0;
  for (let c = 0; c < cells.length; c++) {
    const list = nodesOf[c];
    const heap = new Heap();
    for (const u of list)
      for (let k = g.offsets[u]; k < g.offsets[u + 1]; k++) {
        const v = g.targets[k];
        if (cls[k] !== 1 || !blocked[v]) continue;
        if (g.lengths[k] < near[u]) { near[u] = g.lengths[k]; label[u] = v; heap.push(u, g.lengths[k]); }
      }
    while (heap.size) {
      const [u, du] = heap.pop();
      if (du > near[u]) continue;
      for (let k = g.offsets[u]; k < g.offsets[u + 1]; k++) {
        const v = g.targets[k];
        if (cls[k] !== 1 || cellOfNode[v] !== c) continue;
        const nd = du + g.lengths[k];
        if (nd < near[v]) { near[v] = nd; label[v] = label[u]; heap.push(v, nd); }
      }
    }
    const owners = new Set<number>();
    let localM = 0, closed = 0;
    for (const u of list) {
      owners.add(label[u]);
      for (let k = g.offsets[u]; k < g.offsets[u + 1]; k++) {
        const v = g.targets[k];
        if (cls[k] !== 1) continue;
        const inside = cellOfNode[v] === c;
        if (!inside && !blocked[v]) continue; // a local street into another cell's node: cannot happen (they would be one piece)
        // An arc between two territories is closed. At a gate that is the way in from a gate that is not this
        // intersection's nearest: a street meeting two main roads is open to only one of them.
        const closes = inside ? label[u] !== label[v] : label[u] !== v;
        if (closes) {
          arcKind[k] = ARC_FILTER;
          if (!inside || u < v) {
            closed++;
            filterPoints.push((g.xy[2 * u] + g.xy[2 * v]) / 2, (g.xy[2 * u + 1] + g.xy[2 * v + 1]) / 2);
          }
        } else arcKind[k] = ARC_OPEN;
        const r = reverseArc(g, k, u);
        if (r >= 0) arcKind[r] = arcKind[k];
        if (!inside || u < v) localM += g.lengths[k];
      }
    }
    cells[c].regions = owners.size;
    cells[c].filters = closed;
    cells[c].localKm = localM / 1000;
    filters += closed;
  }

  // 5. Through routes and the detour. Between each pair of gates the interior route (before filtering) is
  // compared with the shortest route along the perimeter; the pairs the perimeter now serves are the displaced trips.
  const interior = new Search(N), around = new Search(N), outside = new Search(N);
  const stamp = new Int32Array(N).fill(-1);
  const bucket = perimeterIndex(g, arcKind, nx, ny, m);
  let throughKm = 0;
  const mark = new Uint8Array(A);
  for (let c = 0; c < cells.length; c++) {
    const cell = cells[c];
    let gates = gatesOf[c];
    if (gates.length < 2) continue;
    const mx = (cell.box[0] + cell.box[2]) / 2, my = (cell.box[1] + cell.box[3]) / 2;
    if (gates.length > GATE_CAP)
      gates = [...gates].sort((a, b) => Math.hypot(g.xy[2 * a] - mx, g.xy[2 * a + 1] - my) - Math.hypot(g.xy[2 * b] - mx, g.xy[2 * b + 1] - my)).slice(0, GATE_CAP);
    for (const P of gates) stamp[P] = c;
    const reach = (Math.max(cell.box[2] - cell.box[0], cell.box[3] - cell.box[1]) + 200) * 2;
    const arcOk = (k: number, u: number, v: number) => cls[k] === 1 && (cellOfNode[v] === c || (stamp[v] === c && cellOfNode[u] === c));
    const marked: number[] = [];
    for (let a = 0; a < gates.length; a++) {
      const P = gates[a];
      interior.run(g, P, reach, arcOk, (u) => cellOfNode[u] === c);
      const limit = Math.min(8000, reach * 2 + 1000);
      around.run(g, P, limit, (k) => arcKind[k] === ARC_PERIMETER || arcKind[k] === ARC_RING);
      let fell = false;
      for (let b = a + 1; b < gates.length; b++) {
        const Q = gates[b];
        const din = interior.dist[Q];
        if (!Number.isFinite(din)) continue;
        cell.pairs++;
        // The interior route's arcs are the through route this pair used (each street counted once).
        for (let v = Q; v !== P;) {
          const k = interior.pred[v];
          if (k < 0) break;
          const u = prevNode(g, k);
          const r = reverseArc(g, k, u);
          const key = r >= 0 ? Math.min(k, r) : k;
          if (!mark[key]) { mark[key] = 1; marked.push(key); }
          v = u;
        }
        let dper = around.dist[Q];
        if (!Number.isFinite(dper)) {
          // No perimeter route within reach: the displaced trip takes the nearest streets outside every calm cell.
          if (!fell) {
            fell = true;
            outside.run(g, P, limit, (k) => arcKind[k] === ARC_PERIMETER || arcKind[k] === ARC_RING || (cls[k] === 1 && arcKind[k] === ARC_OTHER));
          }
          dper = outside.dist[Q];
        }
        if (!Number.isFinite(dper)) { cell.unrouted++; continue; }
        if (dper > din) { cell.displaced++; cell.added += dper - din; cell.perimeter += dper; }
      }
    }
    let km = 0;
    for (const k of marked) km += g.lengths[k] / 1000;
    cell.throughKm = km;
    throughKm += km;
    // The perimeter roads around the cell: those with a midpoint within 60 m of its bounding box.
    cell.perimeterArcs = perimeterNear(bucket, cell.box, nx, ny, m);
    for (const k of cell.perimeterArcs) cell.perimeterKm += g.lengths[k] / 1000;
  }

  // 6. Per grid cell: calm or not (the nearest street intersection within reach is inside a calm cell), how much
  // of its street is interior, and the area reclaimed.
  const cellOf = nearestCell(g, d, cellOfNode);
  const interiorW = new Float32Array(nGrid), totalW = new Float32Array(nGrid);
  for (let u = 0; u < N; u++)
    for (let k = g.offsets[u]; k < g.offsets[u + 1]; k++) {
      const v = g.targets[k];
      if (u > v) continue;
      const gx = Math.floor((g.xy[2 * u] + g.xy[2 * v]) / 2 / m), gy = Math.floor((g.xy[2 * u + 1] + g.xy[2 * v + 1]) / 2 / m);
      if (gx < 0 || gy < 0 || gx >= nx || gy >= ny) continue;
      const i = gy * nx + gx;
      const w = g.lengths[k] * ARC_WIDTH[cls[k]];
      totalW[i] += w;
      if (arcKind[k] === ARC_OPEN || arcKind[k] === ARC_FILTER) interiorW[i] += w;
    }
  const interiorShare = new Float32Array(nGrid);
  const reclaim = new Float32Array(nGrid);
  const reach = RECLAIM_REACH[mode] * s.reclaim;
  const f = d.fields;
  const cellArea = m * m;
  let interiorHa = 0, reclaimedHa = 0;
  for (let i = 0; i < nGrid; i++) {
    if (totalW[i] > 0) interiorShare[i] = interiorW[i] / totalW[i];
    const road = f.road[i] * f.city[i];
    interiorHa += (interiorShare[i] * road * cellArea) / 10_000;
    if (cellOf[i] >= 0) {
      reclaim[i] = interiorShare[i] * road * reach;
      reclaimedHa += (reclaim[i] * cellArea) / 10_000;
    }
  }
  return { mode, cellSize, cells, cellOfNode, arcKind, cellOf, interiorShare, reclaim, filterPoints, interiorHa, reclaimedHa, filters, throughKm };
}

/** The node an arc leaves from, found from the arc's reverse: arcs are stored per source node, so search by offsets. */
function prevNode(g: WalkGraph, k: number): number {
  // Binary search of the CSR offsets for the node that owns arc k.
  let lo = 0, hi = g.offsets.length - 2;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (g.offsets[mid] <= k) lo = mid; else hi = mid - 1;
  }
  return lo;
}

/** Perimeter arcs (collectors, arterials, designated rings), bucketed by the grid cell of their midpoint. */
function perimeterIndex(g: WalkGraph, kind: Uint8Array, nx: number, ny: number, m: number): Map<number, number[]> {
  const out = new Map<number, number[]>();
  const N = g.offsets.length - 1;
  for (let u = 0; u < N; u++)
    for (let k = g.offsets[u]; k < g.offsets[u + 1]; k++) {
      const v = g.targets[k];
      if (u > v || (kind[k] !== ARC_PERIMETER && kind[k] !== ARC_RING)) continue;
      const gx = Math.floor((g.xy[2 * u] + g.xy[2 * v]) / 2 / m), gy = Math.floor((g.xy[2 * u + 1] + g.xy[2 * v + 1]) / 2 / m);
      if (gx < 0 || gy < 0 || gx >= nx || gy >= ny) continue;
      const key = gy * nx + gx;
      const list = out.get(key);
      if (list) list.push(k); else out.set(key, [k]);
    }
  return out;
}

function perimeterNear(bucket: Map<number, number[]>, box: [number, number, number, number], nx: number, ny: number, m: number): number[] {
  const pad = 60;
  const gx0 = Math.max(0, Math.floor((box[0] - pad) / m)), gx1 = Math.min(nx - 1, Math.floor((box[2] + pad) / m));
  const gy0 = Math.max(0, Math.floor((box[1] - pad) / m)), gy1 = Math.min(ny - 1, Math.floor((box[3] + pad) / m));
  const out: number[] = [];
  for (let gy = gy0; gy <= gy1; gy++)
    for (let gx = gx0; gx <= gx1; gx++) {
      const list = bucket.get(gy * nx + gx);
      if (list) out.push(...list);
    }
  return out;
}

/** The overlay's results for a run: reads the proposed residents per grid cell. */
export function streetStats(plan: StreetPlan, residents: ArrayLike<number>, lengths: ArrayLike<number>): StreetSpaceStats {
  const borders = new Set<number>();
  const inCell = new Float64Array(plan.cells.length);
  let calm = 0, all = 0;
  for (let i = 0; i < plan.cellOf.length; i++) {
    all += residents[i];
    if (plan.cellOf[i] >= 0) { inCell[plan.cellOf[i]] += residents[i]; calm += residents[i]; }
  }
  let displacedTrips = 0, vkm = 0, perimeterKm = 0, pairs = 0, displaced = 0, added = 0, unrouted = 0, filtered = 0;
  for (let c = 0; c < plan.cells.length; c++) {
    const cell = plan.cells[c];
    if (cell.gates >= 2) filtered++;
    pairs += cell.pairs;
    displaced += cell.displaced;
    added += cell.added;
    unrouted += cell.unrouted;
    if (cell.pairs === 0 || cell.displaced === 0) continue;
    const trips = inCell[c] * TRIPS_PER_RESIDENT * THROUGH_SHARE * (cell.displaced / cell.pairs);
    displacedTrips += trips;
    vkm += (trips * (cell.added / cell.displaced)) / 1000;
    for (const k of cell.perimeterArcs) borders.add(k); // neighbors share the roads between them
  }
  for (const k of borders) perimeterKm += lengths[k] / 1000;
  return {
    cells: plan.cells.length, filteredCells: filtered, filters: plan.filters,
    calmShare: all > 0 ? calm / all : 0,
    interiorHa: plan.interiorHa, reclaimedHa: plan.reclaimedHa, throughKm: plan.throughKm,
    detourM: displaced > 0 ? added / displaced : 0,
    displacedShare: pairs > 0 ? displaced / pairs : 0,
    displacedTrips, addedVehicleKm: vkm, perimeterKm, perimeterTripsPerKm: perimeterKm > 0 ? displacedTrips / perimeterKm : 0,
    unrouted,
  };
}

/** Per grid cell, the calm cell of the street intersection nearest its middle (within 1.5 cells), or -1; a perimeter intersection nearest means -1. */
function nearestCell(g: WalkGraph, d: CellData, cellOfNode: Int32Array): Int32Array {
  const { nx, ny, cellSize: m } = d.manifest;
  const cls = g.cls!;
  const N = g.offsets.length - 1;
  // Street intersections (those a local street, collector or arterial meets), bucketed by grid cell.
  const buckets = new Map<number, number[]>();
  for (let u = 0; u < N; u++) {
    let street = false;
    for (let k = g.offsets[u]; k < g.offsets[u + 1]; k++) if (cls[k] >= 1) { street = true; break; }
    if (!street) continue;
    const gx = Math.floor(g.xy[2 * u] / m), gy = Math.floor(g.xy[2 * u + 1] / m);
    if (gx < 0 || gy < 0 || gx >= nx || gy >= ny) continue;
    const key = gy * nx + gx;
    const list = buckets.get(key);
    if (list) list.push(u); else buckets.set(key, [u]);
  }
  const out = new Int32Array(d.n).fill(-1);
  const reach2 = (1.5 * m) ** 2;
  for (let i = 0; i < d.n; i++) {
    const gx = i % nx, gy = (i / nx) | 0;
    const cx = (gx + 0.5) * m, cy = (gy + 0.5) * m;
    let best = -1, bd = reach2;
    for (let dy = -1; dy <= 1; dy++)
      for (let dx = -1; dx <= 1; dx++) {
        const list = buckets.get((gy + dy) * nx + gx + dx);
        if (!list || gx + dx < 0 || gx + dx >= nx) continue;
        for (const u of list) {
          const dd = (g.xy[2 * u] - cx) ** 2 + (g.xy[2 * u + 1] - cy) ** 2;
          if (dd < bd) { bd = dd; best = u; }
        }
      }
    if (best >= 0) out[i] = cellOfNode[best];
  }
  return out;
}

/** Right of way (m) of a local street, for the clean slate and growth, which have no road share per cell to measure. */
export const LOCAL_ROW = 14;

/**
 * Clean slate and growth (issue #126): the plan has no street classes to analyze, so the overlay reads the
 * superblock pattern's own hierarchy (`network.arterial` and `network.closed`). Every closed street is interior to
 * a superblock; the arterials bound it. A plan on another pattern is returned as it was. The layout is
 * already the plan, so Step 5 does not change: the street given back leaves the pavement and becomes green space.
 */
export function streetOnPlan(r: SimResult, d: CellData, p: Params): SimResult {
  const net = r.network;
  if (!p.street?.on || !net?.closed || !net.arterial) return r;
  const { nx, ny, cellSize: m } = d.manifest;
  const nodes = net.nodes, edges = net.edges;
  const ne = edges.length / 2;
  const reach = RECLAIM_REACH[p.street.mode] * p.street.reclaim;
  const calm = new Uint8Array(d.n), interiorLen = new Float32Array(d.n), reclaim = new Float32Array(d.n);
  const onArterial = new Uint8Array(nodes.length / 2);
  let arterialKm = 0, closedKm = 0, filters = 0;
  const filterPoints: number[] = [];
  const parent = Int32Array.from({ length: nodes.length / 2 }, (_, i) => i);
  const find = (a: number): number => { while (parent[a] !== a) a = parent[a] = parent[parent[a]]; return a; };
  for (let e = 0; e < ne; e++) if (net.arterial[e]) { onArterial[edges[2 * e]] = 1; onArterial[edges[2 * e + 1]] = 1; }
  for (let e = 0; e < ne; e++) {
    const a = edges[2 * e], b = edges[2 * e + 1];
    const len = Math.hypot(nodes[2 * a] - nodes[2 * b], nodes[2 * a + 1] - nodes[2 * b + 1]);
    if (net.arterial[e]) { arterialKm += len / 1000; continue; }
    if (!net.closed[e]) continue;
    closedKm += len / 1000;
    parent[find(a)] = find(b);
    if (onArterial[a] !== onArterial[b]) { filters++; filterPoints.push((nodes[2 * a] + nodes[2 * b]) / 2, (nodes[2 * a + 1] + nodes[2 * b + 1]) / 2); }
    const gx = Math.floor((nodes[2 * a] + nodes[2 * b]) / 2 / m), gy = Math.floor((nodes[2 * a + 1] + nodes[2 * b + 1]) / 2 / m);
    if (gx >= 0 && gy >= 0 && gx < nx && gy < ny) { const i = gy * nx + gx; interiorLen[i] += len; calm[i] = 1; }
  }
  let calmRes = 0, allRes = 0;
  const pieces = new Set<number>();
  for (let e = 0; e < ne; e++) if (net.closed[e] && !net.arterial[e]) pieces.add(find(edges[2 * e]));
  for (let i = 0; i < d.n; i++) {
    allRes += r.residents[i];
    if (!calm[i]) continue;
    calmRes += r.residents[i];
    // Reclaimed share of the cell: the interior street length times its right of way, over the cell's area.
    reclaim[i] = Math.min(1, (interiorLen[i] * LOCAL_ROW * reach) / (m * m));
  }
  const cover: LandCover = { ...r.landCover, green: Float64Array.from(r.landCover.green), paved: Float64Array.from(r.landCover.paved), streets: Float64Array.from(r.landCover.streets), parks: Uint8Array.from(r.landCover.parks) };
  let reclaimedHa = 0, cityM2 = 0;
  for (let i = 0; i < d.n; i++) {
    if (!isCityCell(d.fields.city[i])) { reclaim[i] = 0; continue; }
    const share = (reclaim[i] = Math.min(reclaim[i], cover.streets[i], cover.paved[i]));
    cityM2 += m * m * d.fields.city[i];
    if (!(share > 0)) continue;
    reclaimedHa += (share * m * m * d.fields.city[i]) / 10_000;
    cover.paved[i] -= share;
    cover.streets[i] -= share;
    cover.green[i] += share;
    if (cover.green[i] > GREEN_TO_WALK_TO) cover.parks[i] = 1;
  }
  const greenHa = r.proposed.greenHa + reclaimedHa;
  const proposed: Metrics = {
    ...r.proposed, greenHa, greenPerResident: ratio(greenHa * 10_000, r.proposed.population),
    imperviousShare: r.proposed.imperviousShare - ratio(reclaimedHa * 10_000, cityM2),
    nearGreenShare: nearParks(d, cover.parks, (i) => isCityCell(d.fields.city[i]), (i) => r.residents[i]),
  };
  const trips = calmRes * TRIPS_PER_RESIDENT * THROUGH_SHARE;
  const stats: StreetSpaceStats = {
    cells: pieces.size, filteredCells: pieces.size, filters, calmShare: allRes > 0 ? calmRes / allRes : 0,
    interiorHa: (closedKm * 1000 * LOCAL_ROW) / 10_000, reclaimedHa, throughKm: closedKm,
    detourM: 0, displacedShare: 1, displacedTrips: trips, addedVehicleKm: 0, perimeterKm: arterialKm,
    perimeterTripsPerKm: arterialKm > 0 ? trips / arterialKm : 0, unrouted: 0,
    ...(r.streetStats?.carDetour ? { carDetour: r.streetStats.carDetour } : {}),
  };
  return { ...r, proposed, landCover: cover, street: { mode: p.street.mode, calm, reclaim, filters: filterPoints, stats } };
}
