/**
 * Overlay: clustering (issue #163). One setting, `pull`, sets how new, denser development sits relative to itself, from
 * dispersed (-1: new density pushed apart as gentle infill across many places) through today (0: off) to clustered (+1: pulled
 * together into a few intense nodes). The choice is among the oldest in regional planning: the gentle density and "missing
 * middle" of infill against nodal transit-oriented development (Calthorpe, The Next American Metropolis, 1993; Cervero and
 * Kockelman 1997, on the density, diversity and design that make travel shorter). `transit` anchors the pull on transit: at 0
 * new density gathers or spreads by itself, at 1 it gathers along routes and around stops (or spreads across the transit
 * network, never into car-only land). `reach` (m, along the network) is how far one site's pull or push carries.
 *
 * Sprawl repair. Step 5c places new floor greedily by a per-cell suitability that ignores where other new floor has gone. With a
 * pull, allocation runs in `ROUNDS` batches and each batch sees the last:
 *   - pull > 0: a cell gains suitability in proportion to the new floor already within `reach`. With `transit` above 0 the
 *     crowd is measured on the route network (nodes along today's frequent lines, or every stop's neighbors where the bundle has
 *     no frequent data; see transitAnchor.ts) rather than a plain radius, so a node raises the cells further along its line and
 *     around the next stops: beads on a string. A static anchor (closeness to a stop or a line) adds to it.
 *   - pull < 0: a cell loses suitability near new floor, strongest at a soft minimum spacing (0.4 reach), and a cell takes at
 *     most a part of its capacity per batch so the floor spreads thin; whatever is left over after the last batch fills in
 *     anywhere. With `transit` above 0 the anchor still counts, and a cell off the network is as crowded as its surroundings, so
 *     dispersal spreads across the network and not into car-only land.
 *   - pull = 0: the single pass that was always there, untouched.
 * Clean slate and growth have no greedy pass to iterate; the same anchor reshapes what they build. Clean slate: the planned
 * density of each block is tilted toward the corridor stops (or flattened toward the mean when dispersed). Growth: the lattice
 * sites grow toward the corridors between the seeds, or evenly between them, and the blocks of the grown city are then tilted the
 * same way. In both, the blocks together house as many residents as before. If a grown city then has too little room for jobs, it grows on (#205).
 *
 * Stats (nodes, share near transit, Gini of the new floor) are reported with the overlay off too, so the slider has a "today".
 *
 * What it does not model: demand. Clustering only moves where the plan puts the new floor it already houses; it does not ask
 * whether a node would sell, or what the displacement pressure on its neighbors would be.
 */

import type { CellData, ClusterParams, ClusterStats, Params } from '../../types';
import { FREQUENT_REACH } from '../frequent';
import { type TransitSource, routeKernel, routeNet, stopDistance, todaySource, transitAnchor } from '../transitAnchor';
import { isCityCell } from '../today';
import { gini } from '../math';

/** Batches the repair allocation runs in when there is a pull. */
export const ROUNDS = 12;
/** Suitability gained (clustered) or lost (dispersed) at full crowding, and for a full anchor, at full pull. */
export const CROWD_WEIGHT = 1.0;
export const ANCHOR_WEIGHT = 0.5;
/** Soft minimum spacing between intense sites when dispersing, as a share of `reach`, and its weight beside the crowd. */
export const SPACING_SHARE = 0.4;
/** Share of a cell's capacity a dispersed batch may use at pull -1 (the rest waits for the final fill). */
export const DISPERSE_SHARE = 0.35;
/** New floor per cell, as FAR, that counts a cell toward a node. */
export const NODE_FAR = 0.3;
/** Side of the neighborhood blocks the Gini index is taken over (m). */
const BLOCK_M = 500;
/** Floor (FAR) at which a cell counts as fully built for the crowd. */
const FULL_FAR = 0.5;
/** Reach of a cell to its route (m), for how much of its floor loads the route. */
const ATTACH_SCALE = 300;

/** Whether the overlay changes anything. */
export const clusterOn = (p: Pick<Params, 'cluster'>): boolean => !!p.cluster && p.cluster.pull !== 0;

/** The weight of a cell's anchor: the part of the pull that follows transit, its sign following the pull. */
function anchorWeight(cl: ClusterParams): number { return Math.abs(cl.pull) * cl.transit * ANCHOR_WEIGHT; }

// ------------------------------------------------------------------------------------ crowding

/** Sum over a grid of exp(-(|dx| + |dy|) cell / r) x v: a separable exponential kernel (distance along a street grid, about). */
function blur(v: Float32Array, nx: number, ny: number, cellSize: number, r: number, out: Float32Array, tmp: Float32Array): void {
  const a = Math.exp(-cellSize / r);
  for (let y = 0; y < ny; y++) {
    const o = y * nx;
    let f = 0;
    for (let x = 0; x < nx; x++) { f = v[o + x] + a * f; tmp[o + x] = f; }
    let b = 0;
    for (let x = nx - 1; x >= 0; x--) { b = v[o + x] + a * b; tmp[o + x] += b - v[o + x]; }
  }
  for (let x = 0; x < nx; x++) {
    let f = 0;
    for (let y = 0; y < ny; y++) { const i = y * nx + x; f = tmp[i] + a * f; out[i] = f; }
    let b = 0;
    for (let y = ny - 1; y >= 0; y--) { const i = y * nx + x; b = tmp[i] + a * b; out[i] += b - tmp[i]; }
  }
}

/** How crowded each cell is by the new floor so far: 1 - exp(-S) in 0..1, from a plain radius, the route network, or a mix by `transit`. */
class Crowding {
  readonly anchor: Float32Array;
  private readonly src: TransitSource;
  private readonly d: CellData;
  private readonly rad: Float32Array;
  private readonly tmp: Float32Array;
  private readonly close: Float32Array;
  private readonly v: Float32Array;
  constructor(d: CellData, private cl: ClusterParams) {
    this.d = d;
    this.src = todaySource(d);
    this.anchor = transitAnchor(d, cl, this.src);
    this.rad = new Float32Array(d.n);
    this.tmp = new Float32Array(d.n);
    this.close = new Float32Array(d.n);
    this.v = new Float32Array(d.n);
  }

  /** Crowd per cell from the new floor (m2) so far: `into` (and, when dispersing, the closer crowd inside the minimum spacing, added). */
  update(newFloor: Float32Array, into: Float32Array): void {
    const { d, cl, v, rad, tmp } = this;
    const { nx, ny, cellSize } = d.manifest;
    const full = FULL_FAR * cellSize * cellSize;
    for (let i = 0; i < d.n; i++) v[i] = Math.min(1, newFloor[i] / full);
    blur(v, nx, ny, cellSize, cl.reach, rad, tmp);
    let route: Float32Array | null = null;
    if (cl.transit > 0) {
      const net = routeNet(d, this.src);
      if (net.x.length) {
        const k = routeKernel(net, cl.reach);
        const mass = new Float32Array(net.x.length);
        for (let i = 0; i < d.n; i++) if (v[i] > 0 && net.nodeOf[i] >= 0) mass[net.nodeOf[i]] += v[i] * Math.exp(-net.dNode[i] / ATTACH_SCALE);
        const node = new Float32Array(net.x.length);
        for (let s = 0; s < node.length; s++) {
          let sum = 0;
          for (let e = k.off[s]; e < k.off[s + 1]; e++) sum += k.w[e] * mass[k.to[e]];
          node[s] = sum;
        }
        route = new Float32Array(d.n);
        for (let i = 0; i < d.n; i++) if (net.nodeOf[i] >= 0) route[i] = node[net.nodeOf[i]] * Math.exp(-net.dNode[i] / ATTACH_SCALE);
      }
    }
    const t = route ? cl.transit : 0;
    let close: Float32Array | null = null;
    if (cl.pull < 0) { blur(v, nx, ny, cellSize, SPACING_SHARE * cl.reach, this.close, tmp); close = this.close; }
    for (let i = 0; i < d.n; i++) {
      // Spreading out, a cell off the network is as crowded as its surroundings: following transit must not make car-only land look empty.
      const off = cl.pull < 0 && !(route && route[i] > 0);
      let s = off ? rad[i] : (1 - t) * rad[i] + (route ? t * route[i] : 0);
      if (close) s += close[i];
      into[i] = 1 - Math.exp(-s);
    }
  }
}

// ------------------------------------------------------------------------------------ sprawl repair

export interface ClusterAllocation {
  d: CellData;
  cl: ClusterParams;
  /** Candidate cells (capacity and suitability above the floors), and the base suitability and capacity per cell. */
  order: number[];
  suitability: Float32Array;
  capacity: Float32Array;
  /** New floor per cell so far; the allocation adds to it in place. */
  newFloor: Float32Array;
  /** Share of a cell's new floor that is homes. */
  resShare: (i: number) => number;
  perResident: number;
  /** Residents placed so far, and the number to reach. */
  placed: number;
  target: number;
}

/**
 * Step 5c with a pull: the residents still to place go in `ROUNDS` batches, each ranked by the suitability plus what the new floor
 * so far adds or takes away (see the file header). Returns the residents placed in all.
 */
export function clusterAllocate(a: ClusterAllocation): number {
  const { d, cl, order, suitability, capacity, newFloor, resShare, perResident, target } = a;
  let placed = a.placed;
  const start = placed;
  const field = new Crowding(d, cl);
  const crowd = new Float32Array(d.n);
  const sp = new Float32Array(d.n);
  const anchorW = anchorWeight(cl);
  const share = cl.pull < 0 ? 1 - (1 - DISPERSE_SHARE) * -cl.pull : 1;
  const place = (goal: number, ranked: number[], limit: number) => {
    for (const i of ranked) {
      if (placed >= goal) break;
      const room = ((capacity[i] * limit - newFloor[i]) * resShare(i)) / perResident;
      if (!(room > 0)) continue;
      const take = Math.min(room, goal - placed);
      newFloor[i] += (take * perResident) / resShare(i);
      placed += take;
    }
  };
  const rank = () => {
    field.update(newFloor, crowd);
    for (const i of order) sp[i] = suitability[i] + cl.pull * CROWD_WEIGHT * crowd[i] + anchorW * field.anchor[i];
    return order.slice().sort((x, y) => sp[y] - sp[x] || x - y);
  };
  for (let r = 0; r < ROUNDS && placed < target; r++) place(start + ((target - start) * (r + 1)) / ROUNDS, rank(), share);
  // A dispersed plan holds each batch back; what the caps left over goes wherever the last ranking puts it.
  if (placed < target - 1e-6) place(target, rank(), 1);
  return placed;
}

// ------------------------------------------------------------------------------------ clean slate and growth

/**
 * How the pull tilts a planned block's density, 1 for no change. Clustered: e^(2.2 pull (a - a0)), where `a` is the cell's anchor
 * (0 to 1) and `a0` its average over the plan, so blocks at the stops build denser and the rest lighter (`reshapePlanned` then keeps the plan's
 * room for residents the same). Dispersed: the density moves toward `ref` (the
 * plan's typical density) by 0.7 of the push, so the gradient flattens, and an anchor still counts a little (the stops keep the
 * denser blocks).
 */
export function densityTilt(cl: ClusterParams, a: number, a0: number): number {
  const pull = cl.pull;
  return pull > 0 ? Math.exp(2.2 * pull * (a - a0)) : Math.exp(-0.8 * pull * cl.transit * (a - a0));
}
/** The flattening of a dispersed plan: the density `v` moved toward `ref` (geometric mean, so it stays positive). */
export function flatten(cl: ClusterParams, v: number, ref: number): number {
  if (!(cl.pull < 0) || !(v > 0) || !(ref > 0)) return v;
  const w = 0.7 * -cl.pull;
  return v ** (1 - w) * ref ** w;
}

/**
 * Clean slate and growth: reshape the planned floor of the blocks in `cells`. `anchor` is the transit anchor of the plan's corridors and
 * stops, `access` the cell's closeness to its center (0 to 1); `transit` mixes them. Planned floor never exceeds `cap`, and the blocks
 * together house as many residents as before (`resShare` is the share of a block that is homes): what a cap holds back goes to the others.
 */
export function reshapePlanned(
  cl: ClusterParams, planned: Float32Array, cap: Float32Array, cells: number[], anchor: Float32Array, access: Float32Array, resShare: (i: number) => number,
): void {
  if (!clusterOn({ cluster: cl })) return;
  const used = cells.filter((i) => planned[i] > 0);
  if (!used.length) return;
  const blend = (i: number) => (1 - cl.transit) * access[i] + cl.transit * anchor[i];
  let floor = 0, a0 = 0, homes = 0;
  for (const i of used) { floor += planned[i]; a0 += blend(i); homes += Math.min(planned[i], cap[i]) * resShare(i); }
  const ref = floor / used.length;
  a0 /= used.length;
  const tilted = used.map((i) => flatten(cl, planned[i], ref) * densityTilt(cl, blend(i), a0));
  const held = (k: number) => used.reduce((t, i, q) => t + Math.min(cap[i], k * tilted[q]) * resShare(i), 0);
  let k = 1;
  for (let step = 0; step < 30; step++) {
    const now = held(k);
    if (!(now > 0) || Math.abs(now - homes) <= 1e-4 * homes) break;
    k *= homes / now;
  }
  used.forEach((i, q) => { planned[i] = Math.min(cap[i], k * tilted[q]); });
}

// ------------------------------------------------------------------------------------ stats

/** The units of one cell of a plan's result that the stats read. */
export interface ClusterStatsInput {
  d: CellData;
  newFloor: Float32Array;
  /** New residents per cell (their homes). */
  homes: Float32Array;
  /** The transit the share near it is measured against. */
  src: TransitSource;
}

/**
 * Where the new floor went: the nodes (8-connected cells holding at least `NODE_FAR` of new floor), their share and the largest node's share of
 * it, the share of new homes within a 5-minute walk of the source's stops (`FREQUENT_REACH`), and the Gini index of the new floor
 * over the city's neighborhood blocks.
 */
export function clusterStats(a: ClusterStatsInput): ClusterStats {
  const { d, newFloor, homes, src } = a;
  const { nx, ny, cellSize } = d.manifest;
  const city = d.fields.city;
  const cellArea = cellSize * cellSize;
  const dS = stopDistance(d, src);
  let floor = 0, nearHomes = 0, allHomes = 0;
  const node = new Uint8Array(d.n);
  for (let i = 0; i < d.n; i++) {
    if (!isCityCell(city[i])) continue;
    const v = newFloor[i] > 0 ? newFloor[i] : 0;
    floor += v;
    if (homes[i] > 0) { allHomes += homes[i]; if (dS[i] <= FREQUENT_REACH) nearHomes += homes[i]; }
    if (v >= NODE_FAR * cellArea * city[i]) node[i] = 1;
  }
  // Nodes: 8-connected components of the cells at or above the threshold.
  let nodes = 0, largest = 0, inNodes = 0;
  const seen = new Uint8Array(d.n);
  for (let s = 0; s < d.n; s++) {
    if (!node[s] || seen[s]) continue;
    nodes++;
    let sum = 0;
    const stack = [s];
    seen[s] = 1;
    while (stack.length) {
      const i = stack.pop()!;
      sum += newFloor[i];
      const c = i % nx, r = (i / nx) | 0;
      for (let dy = -1; dy <= 1; dy++)
        for (let dx = -1; dx <= 1; dx++) {
          const cc = c + dx, rr = r + dy;
          if (cc < 0 || rr < 0 || cc >= nx || rr >= ny) continue;
          const j = rr * nx + cc;
          if (node[j] && !seen[j]) { seen[j] = 1; stack.push(j); }
        }
    }
    largest = Math.max(largest, sum);
    inNodes += sum;
  }
  // Gini over neighborhood blocks (about 500 m square, those more than half in the city): 0 for the same floor in every block,
  // toward 1 for all of it in one.
  const B = Math.max(1, Math.round(BLOCK_M / cellSize)), bx = Math.ceil(nx / B), by = Math.ceil(ny / B);
  const blockFloor = new Float64Array(bx * by), blockCity = new Uint16Array(bx * by);
  for (let i = 0; i < d.n; i++) {
    if (!isCityCell(city[i])) continue;
    const k = (((i / nx) | 0) / B | 0) * bx + (((i % nx) / B) | 0);
    blockCity[k]++;
    if (newFloor[i] > 0) blockFloor[k] += newFloor[i];
  }
  const vals: number[] = [];
  for (let k = 0; k < blockFloor.length; k++) if (blockCity[k] * 2 >= B * B) vals.push(blockFloor[k]);
  return {
    nodes, nodeShare: floor > 0 ? inNodes / floor : 0, largestShare: floor > 0 ? largest / floor : 0, nearTransit: allHomes > 0 ? nearHomes / allHomes : 0,
    basis: src.basis, gini: gini(vals), floor,
  };
}
