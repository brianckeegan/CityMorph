/**
 * Pure block-scale placement geometry (no WebGL): where illustrative liner buildings and
 * towers go inside a block, set back from the curb, clear of existing buildings and of
 * each other. `Massings` turns the resulting rectangles into instances.
 */

import { BLOCK_FORM, formHeight, linerHeight, nativeForm, type Form, type Use } from './landUse';

export const DEPTH: Record<number, number> = { 3: 10, 4: 12, 5: 14, 6: 16 };
/** Setback from the curb (the transect's front yard / build-to line). */
export const SETBACK: Record<number, number> = { 3: 6, 4: 3, 5: 1.5, 6: 1 };
export const WIDTH: Record<number, number> = { 3: 9, 4: 20, 5: 28, 6: 32 };
export const GAP: Record<number, number> = { 3: 10, 4: 5, 5: 3, 6: 2 };

/** Clearance kept from existing buildings (fire separation). */
export const EXISTING_CLEARANCE = 2;
const LINER_CLEARANCE = 0.5;
const TOWER_CLEARANCE = 3;
const TOWER_SIZE = 22;
const MIN_WIDTH = 8;

/** Half the right-of-way, by road class (build.py draws 22 / 15 / 11 m streets). */
export const HALF_ROW = { arterial: 11, collector: 7.5, local: 5.5 } as const;

export interface BlockInput {
  /** Closed ring [x0, y0, x1, y1, ..., x0, y0] in city meters. */
  ring: number[];
  /** Distance from each ring edge to the curb (ring edges may lie on a street centerline). */
  inset: ArrayLike<number>;
  zone: number;
  stories: number;
  /** Stable index, used for deterministic height variation. */
  id: number;
  /** Land use of the new building (issue #120); residential when omitted. */
  use?: Use;
  /** 'liner' lines the block edges; 'block' puts one or a few large buildings in the block (issue #119). Default: the use's own form (liners for residential and mixed use, large buildings for commercial and industrial). */
  form?: 'liner' | 'block';
  /** Block form only: place over the existing buildings, which the plan removes. */
  replace?: boolean;
  /** Liners: multiplier on the stories (a concentrated block holds more floor). Default 1. */
  storiesScale?: number;
  /** Block form: the floor area (m2) this block should hold; the storeys follow within the use's range. */
  targetFloor?: number;
}

export interface Rect {
  cx: number;
  cy: number;
  /** atan2(uy, ux) of the long axis; `w` runs along it, `d` across it. */
  angle: number;
  w: number;
  d: number;
  h: number;
  tower: boolean;
  block: number;
  use: Use;
  form: Form;
  /** Storeys drawn, and the floor area (m2) they hold: footprint times storeys. */
  stories: number;
  floor: number;
}

/** Existing footprints near a box; `hit` gets a polygon's vertex range in `coords` and returns true to stop. */
export interface Obstacles {
  anyFootprint(x0: number, y0: number, x1: number, y1: number, hit: (coords: ArrayLike<number>, from: number, to: number) => boolean): boolean;
}

export interface Frame { cx: number; cy: number; ux: number; uy: number; hw: number; hd: number }

export function frame(cx: number, cy: number, ux: number, uy: number, w: number, d: number): Frame {
  return { cx, cy, ux, uy, hw: w / 2, hd: d / 2 };
}

function corners(f: Frame, out: number[]): void {
  const { cx, cy, ux, uy, hw, hd } = f;
  const nx = -uy, ny = ux;
  out[0] = cx - ux * hw - nx * hd; out[1] = cy - uy * hw - ny * hd;
  out[2] = cx + ux * hw - nx * hd; out[3] = cy + uy * hw - ny * hd;
  out[4] = cx + ux * hw + nx * hd; out[5] = cy + uy * hw + ny * hd;
  out[6] = cx - ux * hw + nx * hd; out[7] = cy - uy * hw + ny * hd;
}

/** Separating-axis test for two oriented rectangles, with `margin` required between them. */
export function rectsOverlap(a: Frame, b: Frame, margin = 0): boolean {
  const dx = b.cx - a.cx, dy = b.cy - a.cy;
  for (let k = 0; k < 4; k++) {
    const f = k < 2 ? a : b;
    const ax = k % 2 === 0 ? f.ux : -f.uy, ay = k % 2 === 0 ? f.uy : f.ux;
    const ra = a.hw * Math.abs(a.ux * ax + a.uy * ay) + a.hd * Math.abs(-a.uy * ax + a.ux * ay);
    const rb = b.hw * Math.abs(b.ux * ax + b.uy * ay) + b.hd * Math.abs(-b.uy * ax + b.ux * ay);
    if (Math.abs(dx * ax + dy * ay) >= ra + rb + margin) return false;
  }
  return true;
}

function segDist(px: number, py: number, ax: number, ay: number, bx: number, by: number): number {
  const vx = bx - ax, vy = by - ay;
  const l2 = vx * vx + vy * vy;
  const t = l2 > 0 ? Math.max(0, Math.min(1, ((px - ax) * vx + (py - ay) * vy) / l2)) : 0;
  return Math.hypot(px - ax - vx * t, py - ay - vy * t);
}

function cross(ax: number, ay: number, bx: number, by: number, cx: number, cy: number): number {
  return (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
}

function segsCross(ax: number, ay: number, bx: number, by: number, cx: number, cy: number, dx: number, dy: number): boolean {
  const d1 = cross(ax, ay, bx, by, cx, cy), d2 = cross(ax, ay, bx, by, dx, dy);
  const d3 = cross(cx, cy, dx, dy, ax, ay), d4 = cross(cx, cy, dx, dy, bx, by);
  return d1 * d2 < 0 && d3 * d4 < 0;
}

/** Distance from a point to a rectangle (0 inside). */
function pointRectDist(px: number, py: number, f: Frame): number {
  const dx = px - f.cx, dy = py - f.cy;
  const lx = dx * f.ux + dy * f.uy, ly = -dx * f.uy + dy * f.ux;
  return Math.hypot(Math.max(Math.abs(lx) - f.hw, 0), Math.max(Math.abs(ly) - f.hd, 0));
}

export function pointInRing(x: number, y: number, ring: number[]): boolean {
  let inside = false;
  const m = ring.length / 2;
  for (let i = 0, j = m - 1; i < m; j = i++) {
    const xi = ring[i * 2], yi = ring[i * 2 + 1], xj = ring[j * 2], yj = ring[j * 2 + 1];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

const cs: number[] = new Array(8).fill(0);

/**
 * True if the rectangle lies inside the ring and keeps at least `inset[e] + setback`
 * from every ring edge e (so liners sit `setback` behind the curb, and concave corners
 * or short edges cannot push one into the street).
 */
export function fitsInBlock(f: Frame, ring: number[], inset: ArrayLike<number>, setback: number): boolean {
  corners(f, cs);
  for (let c = 0; c < 4; c++) if (!pointInRing(cs[c * 2], cs[c * 2 + 1], ring)) return false;
  const r = Math.hypot(f.hw, f.hd);
  const m = ring.length / 2 - 1;
  for (let e = 0; e < m; e++) {
    const ax = ring[e * 2], ay = ring[e * 2 + 1], bx = ring[e * 2 + 2], by = ring[e * 2 + 3];
    const need = Math.max(inset[e] + setback, 0.01) - 1e-6;
    // Cheap reject: the rectangle's circumcircle is farther from the edge than needed.
    if (segDist(f.cx, f.cy, ax, ay, bx, by) > r + need) continue;
    for (let c = 0; c < 4; c++) if (segDist(cs[c * 2], cs[c * 2 + 1], ax, ay, bx, by) < need) return false;
    if (pointRectDist(ax, ay, f) < need || pointRectDist(bx, by, f) < need) return false;
    for (let c = 0; c < 4; c++) {
      const c2 = (c + 1) & 3;
      if (segsCross(ax, ay, bx, by, cs[c * 2], cs[c * 2 + 1], cs[c2 * 2], cs[c2 * 2 + 1])) return false;
    }
  }
  return true;
}

/** True if segment (ax,ay)-(bx,by) touches the rectangle grown by `c` (Liang-Barsky in its local frame). */
function segmentHitsRect(f: Frame, c: number, ax: number, ay: number, bx: number, by: number): boolean {
  const hw = f.hw + c, hd = f.hd + c;
  const adx = ax - f.cx, ady = ay - f.cy, bdx = bx - f.cx, bdy = by - f.cy;
  const x0 = adx * f.ux + ady * f.uy, y0 = -adx * f.uy + ady * f.ux;
  const x1 = bdx * f.ux + bdy * f.uy, y1 = -bdx * f.uy + bdy * f.ux;
  let t0 = 0, t1 = 1;
  const dx = x1 - x0, dy = y1 - y0;
  for (const [p, q] of [[-dx, x0 + hw], [dx, hw - x0], [-dy, y0 + hd], [dy, hd - y0]]) {
    if (p === 0) { if (q < 0) return false; continue; }
    const t = q / p;
    if (p < 0) { if (t > t1) return false; if (t > t0) t0 = t; }
    else { if (t < t0) return false; if (t < t1) t1 = t; }
  }
  return true;
}

/** True if the rectangle, with `clearance`, touches an existing footprint polygon. */
function hitsExisting(f: Frame, obstacles: Obstacles | null, clearance: number): boolean {
  if (!obstacles) return false;
  const r = Math.hypot(f.hw, f.hd) + clearance;
  return obstacles.anyFootprint(f.cx - r, f.cy - r, f.cx + r, f.cy + r, (co, from, to) => {
    const n = to - from;
    if (n < 3) return false;
    for (let i = 0; i < n; i++) {
      const j = from + i, k = from + ((i + 1) % n);
      if (segmentHitsRect(f, clearance, co[j * 2], co[j * 2 + 1], co[k * 2], co[k * 2 + 1])) return true;
    }
    // The footprint may enclose the rectangle entirely.
    let inside = false;
    for (let i = 0, j = n - 1; i < n; j = i++) {
      const xi = co[(from + i) * 2], yi = co[(from + i) * 2 + 1], xj = co[(from + j) * 2], yj = co[(from + j) * 2 + 1];
      if (yi > f.cy !== yj > f.cy && f.cx < ((xj - xi) * (f.cy - yi)) / (yj - yi) + xi) inside = !inside;
    }
    return inside;
  });
}

/** Place liners along a block's edges, then a tower where one clears them; or, for the block form, large buildings. */
export function placeBlock(b: BlockInput, obstacles: Obstacles | null, out: Rect[]): void {
  if ((b.form ?? nativeForm(b.use ?? 'residential')) === 'block') return placeBlockForm(b, b.replace ? null : obstacles, out);
  const { ring, inset, zone: z, stories } = b;
  const use = b.use ?? 'residential', mult = b.storiesScale ?? 1;
  const m = ring.length / 2 - 1;
  if (m < 3) return;
  let cx = 0, cy = 0, area2 = 0;
  for (let v = 0; v < m; v++) {
    const x0 = ring[v * 2], y0 = ring[v * 2 + 1], x1 = ring[v * 2 + 2], y1 = ring[v * 2 + 3];
    cx += x0; cy += y0; area2 += x0 * y1 - x1 * y0;
  }
  cx /= m; cy /= m;
  const ccw = area2 > 0;
  const depth = DEPTH[z], setback = SETBACK[z], width = WIDTH[z], gap = GAP[z];
  const placed: Frame[] = [];

  // Longest edges first, so they own the block corners; shorter edges fill in around them.
  const order: number[] = [];
  for (let v = 0; v < m; v++) order.push(v);
  const len = (v: number) => Math.hypot(ring[v * 2 + 2] - ring[v * 2], ring[v * 2 + 3] - ring[v * 2 + 1]);
  order.sort((p, q) => len(q) - len(p) || p - q);

  for (const v of order) {
    const ax = ring[v * 2], ay = ring[v * 2 + 1], bx = ring[v * 2 + 2], by = ring[v * 2 + 3];
    const L = Math.hypot(bx - ax, by - ay);
    if (L < width * 0.8) continue;
    const ux = (bx - ax) / L, uy = (by - ay) / L;
    const nxv = ccw ? -uy : uy, nyv = ccw ? ux : -ux; // inward normal
    const n = Math.max(1, Math.floor((L - depth) / (width + gap)));
    const step = (L - depth) / n;
    const off = inset[v] + setback + depth / 2;
    for (let s = 0; s < n; s++) {
      const t = depth / 2 + step * (s + 0.5);
      const px = ax + ux * t + nxv * off, py = ay + uy * t + nyv * off;
      const full = Math.min(step - gap, width);
      // Try the full width, then shorter liners, before giving the slot up.
      for (const scale of [1, 0.75, 0.5]) {
        const w = full * scale;
        if (w < MIN_WIDTH) break;
        const f = frame(px, py, ux, uy, w, depth);
        if (!fitsInBlock(f, ring, inset, setback)) continue;
        if (hitsExisting(f, obstacles, EXISTING_CLEARANCE)) continue;
        if (placed.some((o) => rectsOverlap(f, o, LINER_CLEARANCE))) continue;
        const variation = ((b.id * 31 + v * 7 + s * 13) % 3) - 1; // -1..1 stories, deterministic
        const st = Math.max(2, Math.round((stories + (z >= 4 ? variation : 0)) * mult));
        placed.push(f);
        out.push({ cx: px, cy: py, angle: Math.atan2(uy, ux), w, d: depth, h: linerHeight(use, st), tower: false, block: b.id, use, form: 'liner', stories: st, floor: w * depth * st });
        break;
      }
    }
  }

  // Urban-core blocks get a slender tower over the podium, where it clears the liners.
  if (z === 6 && Math.abs(area2) / 2 > 6000 && (use === 'residential' || use === 'mixed')) {
    for (const [ox, oy] of [[0, 0], [15, 0], [-15, 0], [0, 15], [0, -15], [15, 15], [-15, -15], [15, -15], [-15, 15]]) {
      const f = frame(cx + ox, cy + oy, 1, 0, TOWER_SIZE, TOWER_SIZE);
      if (!fitsInBlock(f, ring, inset, setback)) continue;
      if (hitsExisting(f, obstacles, EXISTING_CLEARANCE)) continue;
      if (placed.some((o) => rectsOverlap(f, o, TOWER_CLEARANCE))) continue;
      const ts = stories * 1.25;
      out.push({ cx: f.cx, cy: f.cy, angle: 0, w: TOWER_SIZE, d: TOWER_SIZE, h: ts * 3.3, tower: true, block: b.id, use, form: 'tower', stories: ts, floor: TOWER_SIZE * TOWER_SIZE * ts });
      break;
    }
  }
}

/** Where the block form may sit, as shares of the room left around it, nearest the block's center first. */
const OFFSETS: [number, number][] = (() => {
  const steps = [0, -1 / 3, 1 / 3, -2 / 3, 2 / 3, -1, 1];
  const list: [number, number][] = [];
  for (const a of steps) for (const b of steps) list.push([a, b]);
  return list.sort((p, q) => Math.abs(p[0]) + Math.abs(p[1]) - Math.abs(q[0]) - Math.abs(q[1]));
})();

/**
 * The block form (issues #119, #120): one large building, or a few in a row with fire gaps, set
 * back from the curb and filling at most the use's share of the block, over the largest clear
 * ground. `obstacles` null places it over whatever stands there (the existing buildings are replaced).
 */
export function placeBlockForm(b: BlockInput, obstacles: Obstacles | null, out: Rect[]): void {
  const { ring, inset, zone: z } = b;
  const use = b.use ?? 'residential';
  const form = BLOCK_FORM[use];
  const m = ring.length / 2 - 1;
  if (m < 3) return;
  let area2 = 0, longest = -1, ux = 1, uy = 0;
  for (let v = 0; v < m; v++) {
    const x0 = ring[v * 2], y0 = ring[v * 2 + 1], x1 = ring[v * 2 + 2], y1 = ring[v * 2 + 3];
    area2 += x0 * y1 - x1 * y0;
    const L = Math.hypot(x1 - x0, y1 - y0);
    if (L > longest + 1e-9) { longest = L; ux = (x1 - x0) / L; uy = (y1 - y0) / L; }
  }
  const area = Math.abs(area2) / 2;
  const extents = () => {
    let u0 = Infinity, u1 = -Infinity, n0 = Infinity, n1 = -Infinity;
    for (let v = 0; v < m; v++) {
      const x = ring[v * 2], y = ring[v * 2 + 1];
      const pu = x * ux + y * uy, pn = -x * uy + y * ux;
      u0 = Math.min(u0, pu); u1 = Math.max(u1, pu); n0 = Math.min(n0, pn); n1 = Math.max(n1, pn);
    }
    return { u0, u1, n0, n1 };
  };
  let e = extents();
  // Long axis first, so the footprint is wide and the split into a few buildings runs along it.
  if (e.n1 - e.n0 > e.u1 - e.u0) { [ux, uy] = [-uy, ux]; e = extents(); }
  const W = e.u1 - e.u0, D = e.n1 - e.n0, cu = (e.u0 + e.u1) / 2, cn = (e.n0 + e.n1) / 2;
  if (W < 20 || D < 20) return;
  const setback = SETBACK[z] + form.extraSetback;
  const s0 = Math.min(1, Math.sqrt((form.coverage * area) / (W * D)));
  let found: Frame | null = null;
  search: for (let k = 0; k < 16; k++) {
    const s = s0 * (1 - 0.05 * k);
    const w = W * s, d = D * s;
    if (Math.min(w, d) < 14) break;
    for (const [du, dn] of OFFSETS) {
      const pu = cu + (du * (W - w)) / 2, pn = cn + (dn * (D - d)) / 2;
      const f = frame(pu * ux - pn * uy, pu * uy + pn * ux, ux, uy, w, d);
      if (!fitsInBlock(f, ring, inset, setback)) continue;
      if (hitsExisting(f, obstacles, EXISTING_CLEARANCE)) continue;
      found = f;
      break search;
    }
  }
  if (!found) return;
  const w = found.hw * 2, d = found.hd * 2;
  const parts = Math.max(1, Math.ceil((w + form.gap) / (form.maxLength + form.gap)));
  const partW = (w - form.gap * (parts - 1)) / parts;
  const footprint = partW * d * parts;
  const wanted = b.targetFloor != null && b.targetFloor > 0 ? b.targetFloor / footprint : b.stories;
  const stories = Math.max(form.minStories, Math.min(form.maxStories, Math.round(wanted)));
  const angle = Math.atan2(uy, ux);
  for (let p = 0; p < parts; p++) {
    const t = -w / 2 + partW / 2 + p * (partW + form.gap);
    out.push({
      cx: found.cx + ux * t, cy: found.cy + uy * t, angle, w: partW, d, h: formHeight(use, stories), tower: false,
      block: b.id, use, form: 'block', stories, floor: partW * d * stories,
    });
  }
}

/** Place massings for many blocks; stops once `cap` rectangles exist. */
export function placeMassings(blocks: BlockInput[], obstacles: Obstacles | null, cap = Infinity): Rect[] {
  const out: Rect[] = [];
  for (const b of blocks) {
    if (out.length >= cap) break;
    placeBlock(b, obstacles, out);
  }
  if (out.length > cap) out.length = cap;
  return out;
}

export function rectFrame(r: Rect): Frame {
  return frame(r.cx, r.cy, Math.cos(r.angle), Math.sin(r.angle), r.w, r.d);
}

export function rectCorners(r: Rect): number[] {
  const out = new Array(8).fill(0);
  corners(rectFrame(r), out);
  return out;
}

// ------------------------------------------------------------------ curb insets

/**
 * Nearest-road lookup on a 100 m hash. Repair blocks are cut from road centerlines, so
 * each block edge gets half the right-of-way of the road class running along it.
 */
export class RoadIndex {
  private cells = new Map<number, number[]>();
  private segs: number[] = []; // ax, ay, bx, by, halfRow
  constructor(roads: Partial<Record<'arterial' | 'collector' | 'local', number[][]>>) {
    for (const cls of ['arterial', 'collector', 'local'] as const) {
      const half = HALF_ROW[cls];
      for (const ln of roads[cls] ?? []) {
        for (let i = 0; i + 3 < ln.length; i += 2) this.add(ln[i], ln[i + 1], ln[i + 2], ln[i + 3], half);
      }
    }
  }
  private add(ax: number, ay: number, bx: number, by: number, half: number): void {
    const id = this.segs.length / 5;
    this.segs.push(ax, ay, bx, by, half);
    const x0 = Math.floor(Math.min(ax, bx) / 100), x1 = Math.floor(Math.max(ax, bx) / 100);
    const y0 = Math.floor(Math.min(ay, by) / 100), y1 = Math.floor(Math.max(ay, by) / 100);
    for (let cx = x0; cx <= x1; cx++)
      for (let cy = y0; cy <= y1; cy++) {
        const k = cx * 100003 + cy;
        const l = this.cells.get(k);
        if (l) l.push(id); else this.cells.set(k, [id]);
      }
  }
  /** Half right-of-way of the road nearest (px, py) within `reach` m, or `fallback`. */
  halfRowAt(px: number, py: number, reach: number, fallback: number): number {
    let best = reach + 1, half = fallback;
    const cx = Math.floor(px / 100), cy = Math.floor(py / 100);
    const span = Math.ceil(reach / 100);
    for (let i = cx - span; i <= cx + span; i++)
      for (let j = cy - span; j <= cy + span; j++) {
        const l = this.cells.get(i * 100003 + j);
        if (!l) continue;
        for (const id of l) {
          const o = id * 5;
          const d = segDist(px, py, this.segs[o], this.segs[o + 1], this.segs[o + 2], this.segs[o + 3]);
          if (d < best - 1) { best = d; half = this.segs[o + 4]; }
          else if (d <= best + 1) { best = Math.min(best, d); half = Math.max(half, this.segs[o + 4]); }
        }
      }
    return half;
  }
}

/** Per-edge inset for a repair block: the widest half right-of-way sampled along the edge. */
export function edgeInsets(ring: number[], roads: RoadIndex): Float32Array {
  const m = ring.length / 2 - 1;
  const out = new Float32Array(Math.max(m, 0));
  for (let e = 0; e < m; e++) {
    const ax = ring[e * 2], ay = ring[e * 2 + 1], bx = ring[e * 2 + 2], by = ring[e * 2 + 3];
    const L = Math.hypot(bx - ax, by - ay);
    const ns = Math.max(1, Math.ceil(L / 40));
    let h = 0;
    for (let s = 0; s < ns; s++) {
      const t = (s + 0.5) / ns;
      h = Math.max(h, roads.halfRowAt(ax + (bx - ax) * t, ay + (by - ay) * t, 12, HALF_ROW.local));
    }
    out[e] = h;
  }
  return out;
}

/** Clean slate: one block per built cell, set back from the streets that bound it. */
export function gridBlockRings(
  newFloor: ArrayLike<number>, streets: ArrayLike<number>, nx: number, cellSize: number,
): { ring: number[]; index: number }[] {
  const out: { ring: number[]; index: number }[] = [];
  const street = 9, party = 2; // half a street right-of-way; a small gap where cells abut
  for (let i = 0; i < newFloor.length; i++) {
    if (newFloor[i] <= 0) continue;
    const e = streets[i];
    const x0 = (i % nx) * cellSize + (e & 2 ? street : party);
    const x1 = (i % nx + 1) * cellSize - (e & 4 ? street : party);
    const y0 = ((i / nx) | 0) * cellSize + (e & 1 ? street : party);
    const y1 = (((i / nx) | 0) + 1) * cellSize - (e & 8 ? street : party);
    out.push({ ring: [x0, y0, x1, y0, x1, y1, x0, y1, x0, y0], index: i });
  }
  return out;
}
