/**
 * Pure block-scale placement geometry (no WebGL): where illustrative liner buildings and
 * towers go inside a block, set back from the curb and clear of each other. A new building goes where
 * its form and setback call for it; the existing buildings in its way are replaced (issue #183), the ones
 * that must stay excepted. `Massings` turns the resulting rectangles into instances.
 */

import { STREET_WIDTH } from '../sim/standards';
import { BLOCK_FORM, heightOf, nativeForm, storiesUnder, type Form, type Use } from './landUse';

export const DEPTH: Record<number, number> = { 3: 10, 4: 12, 5: 14, 6: 16 };
/** Setback from the curb (the transect's front yard / build-to line). */
export const SETBACK: Record<number, number> = { 3: 6, 4: 3, 5: 1.5, 6: 1 };
export const WIDTH: Record<number, number> = { 3: 9, 4: 20, 5: 28, 6: 32 };
export const GAP: Record<number, number> = { 3: 10, 4: 5, 5: 3, 6: 2 };

/** Clearance kept from the existing buildings that stay (fire separation); one closer than this is replaced. */
export const EXISTING_CLEARANCE = 2;
/** New buildings replace at most this share of their own floor area, houses included: past that the plan would tear down nearly as much as it adds. */
export const MAX_REPLACED = 0.75;
/** How far (m) a block's simplified outline can be from the road along it. */
export const OUTLINE = 2.5;
const LINER_CLEARANCE = 0.5;
const TOWER_CLEARANCE = 3;
const TOWER_SIZE = 22;
/** A tower's stories over those of the liners around it: liners stand at four fifths of the limit (`typicalStories`), so a tower reaches it. */
const TOWER_RISE = 1.25;
const MIN_WIDTH = 8;

/** Half the right-of-way, by road class. */
export const HALF_ROW = { arterial: STREET_WIDTH.arterial / 2, collector: STREET_WIDTH.collector / 2, local: STREET_WIDTH.local / 2 } as const;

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
  /** Liners: multiplier on the stories (a concentrated block holds more floor). Default 1. */
  storiesScale?: number;
  /**
   * The floor area (m2) the plan adds to this block. Block form: the stories follow it within the use's range. Among
   * existing buildings it is also how much is drawn, over and above the floor area replaced (default: all that fits).
   */
  targetFloor?: number;
  /** Among existing buildings: blocks of one neighborhood, which take each other's floor area where one falls short. Keys are row * 4096 + column, so neighbors can be found. */
  group?: number;
  /** Among existing buildings: false where nothing may be built (protected land the block runs over). */
  buildable?: (x: number, y: number) => boolean;
  /** The most stories the plan allows here (zone and height limit). */
  maxStories?: number;
  /** The tallest a building may stand at a place (m): a view corridor. */
  heightLimit?: (x: number, y: number) => number;
  /** Among existing buildings: every road, so that none is built over (a dead end does not divide a block). */
  roads?: RoadIndex;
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
  /** Stories drawn, the most the plan allows there, and the floor area (m2) they hold: footprint times stories. */
  stories: number;
  top: number;
  floor: number;
  /** How many existing buildings it replaces (0 on clear ground). */
  replaces: number;
}

/** The existing buildings: their footprints near a box, their floor area, and which must stay. */
export interface Existing {
  /** `hit` gets a polygon's vertex range in `coords` and the building's index, and returns true to stop. */
  anyFootprint(x0: number, y0: number, x1: number, y1: number, hit: (coords: ArrayLike<number>, from: number, to: number, b: number) => boolean): boolean;
  /** Floor area (m2) of a building. */
  floorOf(b: number): number;
  /** True for a building that no new one may replace (civic land, a water corridor). */
  keeps(b: number): boolean;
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

/** The most stories a building of this use and form may have at `f`: the block's limit, and any view corridor over a corner or the middle. */
function topAt(b: BlockInput, use: Use, form: Form, f: Frame): number {
  const most = b.maxStories ?? Infinity;
  if (!b.heightLimit) return most;
  corners(f, cs);
  let limit = b.heightLimit(f.cx, f.cy);
  for (let c = 0; c < 4; c++) limit = Math.min(limit, b.heightLimit(cs[c * 2], cs[c * 2 + 1]));
  return storiesUnder(use, form, most, limit);
}

/** Its height (m): under a view corridor with room for one story, a tall ground floor is cut to fit. */
const drawnHeight = (b: BlockInput, use: Use, form: Form, stories: number, f: Frame): number =>
  stories === 1 && b.heightLimit ? Math.min(heightOf(use, form, 1), Math.max(3, b.heightLimit(f.cx, f.cy))) : heightOf(use, form, stories);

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

/** True if the rectangle, with `clearance`, touches the footprint polygon `co[from..to)`. */
function hitsFootprint(f: Frame, clearance: number, co: ArrayLike<number>, from: number, to: number): boolean {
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
}

/** The existing buildings a new one would replace: those it lands on or crowds. Null if one of them must stay. */
function inTheWay(f: Frame, existing: Existing | null): number[] | null {
  const ids: number[] = [];
  if (!existing) return ids;
  const r = Math.hypot(f.hw, f.hd) + EXISTING_CLEARANCE;
  const blocked = existing.anyFootprint(f.cx - r, f.cy - r, f.cx + r, f.cy + r, (co, from, to, b) => {
    if (!hitsFootprint(f, EXISTING_CLEARANCE, co, from, to)) return false;
    ids.push(b);
    return existing.keeps(b);
  });
  return blocked ? null : ids;
}

/** Floor area lost with the buildings `ids`, those already replaced (`gone`) excepted. */
function floorLost(ids: number[], existing: Existing | null, gone: Set<number>): number {
  let t = 0;
  if (existing) for (const b of ids) if (!gone.has(b)) t += existing.floorOf(b);
  return t;
}

/** Replace `ids`, and return how many of them were still standing. */
function clear(ids: number[], gone: Set<number>): number {
  const before = gone.size;
  for (const b of ids) gone.add(b);
  return gone.size - before;
}

/** Clear ground: a new city, where nothing stands in the way. New buildings still stop at the floor area the plan calls for. */
export const CLEAR: Existing = { anyFootprint: () => false, floorOf: () => 0, keeps: () => false };

/** A place on the block for one new building, before it is known whether it is needed. */
export interface Slot { rect: Rect; ids: number[]; front: string; at: number; court: boolean }

/** How much a slot next to a chosen one on the same street front is preferred, as a share of its floor area. */
const NEIGHBOR_BONUS = 0.1;
/** How much a street front is preferred to a courtyard building behind it, in the same terms. */
const COURT_PENALTY = 0.15;
/** Open space kept between a courtyard building and the ones around it (m). */
const COURT = 10;

/**
 * The slots to build on: those that lose the least of today's floor area first, neighbors on a street front ahead of
 * scattered ones, until they add `target` over and above what they replace. The chosen ones leave `left`; returns the
 * floor area still short (negative: added beyond the target).
 */
function chooseSlots(left: Slot[], target: number, existing: Existing, gone: Set<number>, out: Rect[]): number {
  const chosen: Slot[] = [];
  let need = target;
  while (need > 0 && left.length > 0) {
    let best = -1, bestScore = Infinity, bestLost = 0;
    for (let k = 0; k < left.length; k++) {
      const s = left[k], lost = floorLost(s.ids, existing, gone);
      let floor = s.rect.floor;
      if (lost > MAX_REPLACED * floor) {
        // One new building is no fair trade for a strip mall, but all those its site makes room for may be.
        floor = 0;
        for (const o of left) if (o.ids.every((b) => gone.has(b) || s.ids.includes(b))) floor += o.rect.floor;
        if (lost > MAX_REPLACED * Math.min(floor, need + lost)) continue;
      }
      const beside = chosen.some((c) => c.front === s.front && Math.abs(c.at - s.at) === 1);
      const score = lost / floor - (beside ? NEIGHBOR_BONUS : 0) + (s.court ? COURT_PENALTY : 0);
      if (score < bestScore - 1e-9) { best = k; bestScore = score; bestLost = lost; }
    }
    if (best < 0) break;
    const [s] = left.splice(best, 1);
    s.rect.replaces = clear(s.ids, gone);
    chosen.push(s);
    out.push(s.rect);
    need -= s.rect.floor - bestLost;
  }
  return need;
}

interface Placed { left: () => Slot[]; short: number }
const NONE = (): Slot[] => [];

/**
 * Place liners along a block's edges, then a tower where one clears them; or, for the block form, large buildings.
 * On empty land (`existing` null) every slot is built. Among existing buildings only as many as the block's floor
 * area needs, with courtyard buildings behind the street fronts where those cannot hold it, and the buildings in
 * their way are added to `gone`. Returns the slots left free (found only when asked
 * for) and the floor area the block is short (negative: over).
 */
export function placeBlock(b: BlockInput, existing: Existing | null, out: Rect[], gone: Set<number> = new Set()): Placed {
  const use = b.use ?? 'residential';
  let short = b.targetFloor ?? Infinity;
  if ((b.form ?? nativeForm(use)) === 'block') {
    const from = out.length;
    const lost = placeBlockForm(b, existing, out, gone);
    if (!existing || use === 'industrial') return { left: NONE, short: existing ? short : 0 };
    const built = out.slice(from);
    if (b.targetFloor == null) return { left: NONE, short: 0 };
    short -= built.reduce((t, q) => t + q.floor, 0) - lost;
    // What the large building cannot hold lines the street in front of it, as the manual lines a parking lot.
    const frames = built.map(rectFrame);
    if (short <= 0) return { left: () => linerSlots(b, existing, frames), short };
    const left = linerSlots(b, existing, frames);
    return { short: chooseSlots(left, short, existing, gone, out), left: () => left };
  }
  const left = linerSlots(b, existing, []);
  if (existing) return { short: chooseSlots(left, short, existing, gone, out), left: () => left };
  for (const s of left) out.push(s.rect);
  return { left: NONE, short: 0 };
}

/** Every place on a block for a liner, a tower or (among existing buildings) a courtyard building, clear of `built`. */
function linerSlots(b: BlockInput, existing: Existing | null, built: Frame[]): Slot[] {
  const { ring, inset, zone: z } = b;
  const use = b.use ?? 'residential', mult = b.storiesScale ?? 1;
  const stories = use === 'commercial' ? Math.min(b.stories, BLOCK_FORM[use].maxStories - 1) : b.stories;
  const m = ring.length / 2 - 1;
  const slots: Slot[] = [];
  if (m < 3) return slots;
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

  const line = (v: number, court: boolean) => {
    const ax = ring[v * 2], ay = ring[v * 2 + 1], bx = ring[v * 2 + 2], by = ring[v * 2 + 3];
    const L = Math.hypot(bx - ax, by - ay);
    if (L < width * 0.8) return;
    const ux = (bx - ax) / L, uy = (by - ay) / L;
    const nxv = ccw ? -uy : uy, nyv = ccw ? ux : -ux; // inward normal
    const n = Math.max(1, Math.floor((L - depth) / (width + gap)));
    const step = (L - depth) / n;
    const off = inset[v] + setback + depth / 2 + (court ? depth + COURT : 0);
    for (let s = 0; s < n; s++) {
      const t = depth / 2 + step * (s + 0.5);
      const px = ax + ux * t + nxv * off, py = ay + uy * t + nyv * off;
      const full = Math.min(step - gap, width);
      // Near a corner or a bend, try shorter liners before giving the slot up. Existing buildings never narrow one.
      for (const scale of [1, 0.75, 0.5]) {
        const w = full * scale;
        if (w < MIN_WIDTH) break;
        const f = frame(px, py, ux, uy, w, depth);
        if (!fitsInBlock(f, ring, inset, setback)) continue;
        if (placed.some((o) => rectsOverlap(f, o, court ? COURT - 0.01 : LINER_CLEARANCE)) || (court && courts.some((o) => rectsOverlap(f, o, Math.abs(o.ux * uy - o.uy * ux) < 0.1 && Math.abs((o.cx - px) * nxv + (o.cy - py) * nyv) < 1 ? LINER_CLEARANCE : COURT - 0.01))) || built.some((o) => rectsOverlap(f, o, COURT / 2))) continue;
        if (b.buildable && !b.buildable(px, py)) break;
        if (b.roads && !b.roads.clear(f, setback - OUTLINE)) continue;
        const top = topAt(b, use, 'liner', f);
        if (top < 1) break; // a view corridor with room for nothing
        const ids = inTheWay(f, existing);
        if (!ids) break; // a building that stays: leave the ground to it
        const variation = ((b.id * 31 + v * 7 + s * 13) % 3) - 1; // -1..1 stories, deterministic
        const st = Math.min(top, Math.max(2, Math.round((stories + (z >= 4 ? variation : 0)) * mult)));
        (court ? courts : placed).push(f);
        slots.push({ ids, front: `${b.id}/${v}/${court}`, at: s, court, rect: { cx: px, cy: py, angle: Math.atan2(uy, ux), w, d: depth, h: drawnHeight(b, use, 'liner', st, f), tower: false, block: b.id, use, form: 'liner', stories: st, top, floor: w * depth * st, replaces: 0 } });
        break;
      }
    }
  };
  const courts: Frame[] = [];
  for (const v of order) line(v, false);

  // Urban-core blocks get a slender tower over the podium, up to the height limit, where it clears the liners.
  if (z === 6 && built.length === 0 && Math.abs(area2) / 2 > 6000 && (use === 'residential' || use === 'mixed')) {
    for (const [ox, oy] of [[0, 0], [15, 0], [-15, 0], [0, 15], [0, -15], [15, 15], [-15, -15], [15, -15], [-15, 15]]) {
      const f = frame(cx + ox, cy + oy, 1, 0, TOWER_SIZE, TOWER_SIZE);
      if (!fitsInBlock(f, ring, inset, setback)) continue;
      if (placed.some((o) => rectsOverlap(f, o, TOWER_CLEARANCE))) continue;
      if (b.buildable && !b.buildable(f.cx, f.cy)) continue;
      if (b.roads && !b.roads.clear(f, setback - OUTLINE)) continue;
      const top = topAt(b, use, 'tower', f), ts = Math.min(top, Math.round(stories * TOWER_RISE));
      if (ts <= Math.min(stories, top)) continue; // no taller than the liners: no tower
      const ids = inTheWay(f, existing);
      if (!ids) continue;
      placed.push(f);
      slots.push({ ids, front: `${b.id}/tower`, at: 0, court: false, rect: { cx: f.cx, cy: f.cy, angle: 0, w: TOWER_SIZE, d: TOWER_SIZE, h: heightOf(use, 'tower', ts), tower: true, block: b.id, use, form: 'tower', stories: ts, top, floor: TOWER_SIZE * TOWER_SIZE * ts, replaces: 0 } });
      break;
    }
  }
  // Behind the fronts, a second row around a courtyard: neighbors in a row stand as close as liners do.
  if (existing) for (const v of order) line(v, true);
  return slots;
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
 * back from the curb and filling at most the use's share of the block. On empty land (`existing` null)
 * it takes the largest footprint that fits. Among existing buildings it takes the size and place that
 * add the block's floor area while replacing the least, and what it replaces is added to `gone`. Returns the floor
 * area replaced.
 */
export function placeBlockForm(b: BlockInput, existing: Existing | null, out: Rect[], gone: Set<number> = new Set()): number {
  const { ring, inset, zone: z } = b;
  const use = b.use ?? 'residential';
  const form = BLOCK_FORM[use];
  const m = ring.length / 2 - 1;
  if (m < 3) return 0;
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
  if (W < 20 || D < 20) return 0;
  const setback = SETBACK[z] + form.extraSetback;
  const s0 = Math.min(1, Math.sqrt((form.coverage * area) / (W * D)));
  /** The building or row of buildings a footprint makes, with the stories that hold the floor area asked of it. */
  const massing = (f: Frame, lost: number) => {
    const w = f.hw * 2, d = f.hd * 2;
    const parts = Math.max(1, Math.ceil((w + form.gap) / (form.maxLength + form.gap)));
    const partW = (w - form.gap * (parts - 1)) / parts;
    const footprint = partW * d * parts;
    const wanted = b.targetFloor != null && b.targetFloor > 0 ? (b.targetFloor + lost) / footprint : b.stories;
    const top = topAt(b, use, 'block', f);
    const stories = Math.min(top, Math.max(form.minStories, Math.min(form.maxStories, Math.round(wanted)))); // the limit wins over the form's least
    return { f, w, d, parts, partW, stories, top, floor: footprint * stories, ids: [] as number[] };
  };
  let found: ReturnType<typeof massing> | null = null;
  let bestCost = Infinity;
  // What it tears down, and how far what it adds is from what the plan asks: too little counts four times too much.
  const costOf = (floor: number, lost: number) => {
    const over = floor - lost - (b.targetFloor ?? floor);
    return lost + (over < 0 ? -2 * over : 0.5 * over);
  };
  search: for (let k = 0; k < 16; k += existing ? 3 : 1) {
    const s = s0 * (1 - 0.05 * k);
    const w = W * s, d = D * s;
    if (Math.min(w, d) < 14) break;
    if (existing && costOf(massing(frame(0, 0, ux, uy, w, d), 0).floor, 0) >= bestCost) continue; // no better even on clear ground
    for (const [du, dn] of OFFSETS) {
      const pu = cu + (du * (W - w)) / 2, pn = cn + (dn * (D - d)) / 2;
      const f = frame(pu * ux - pn * uy, pu * uy + pn * ux, ux, uy, w, d);
      if (!fitsInBlock(f, ring, inset, setback)) continue;
      if (!existing) { found = massing(f, 0); break search; }
      if (b.buildable && !b.buildable(f.cx, f.cy)) continue;
      if (b.roads && !b.roads.clear(f, setback - OUTLINE)) continue;
      const ids = inTheWay(f, existing);
      if (!ids) continue;
      const lost = floorLost(ids, existing, gone);
      const c = massing(f, lost);
      if (c.stories < 1) continue;
      if (lost > MAX_REPLACED * c.floor) continue;
      const cost = costOf(c.floor, lost);
      if (cost < bestCost - 1e-6) { bestCost = cost; found = { ...c, ids }; }
      if (lost === 0) break; // clear ground: no other place for this size does better
    }
  }
  if (!found) return 0;
  const { f: at, w, d, parts, partW, stories, top } = found;
  const lost = floorLost(found.ids, existing, gone);
  const replaced = clear(found.ids, gone);
  const angle = Math.atan2(uy, ux);
  for (let p = 0; p < parts; p++) {
    const t = -w / 2 + partW / 2 + p * (partW + form.gap);
    out.push({
      cx: at.cx + ux * t, cy: at.cy + uy * t, angle, w: partW, d, h: drawnHeight(b, use, 'block', stories, at), tower: false,
      block: b.id, use, form: 'block', stories, top, floor: partW * d * stories, replaces: p === 0 ? replaced : 0,
    });
  }
  return lost;
}

/** Add stories to a neighborhood's new liners, the lowest first, up to what the plan allows, until they hold `short` more. */
function raise(rects: Rect[], short: number): number {
  const open = rects.filter((q) => q.form === 'liner' && q.top < Infinity);
  while (short > 0) {
    let low: Rect | null = null;
    for (const q of open) if (q.stories + 1 <= q.top && (!low || q.stories < low.stories)) low = q;
    if (!low) return short;
    low.stories++;
    low.floor += low.w * low.d;
    low.h = heightOf(low.use, 'liner', low.stories);
    short -= low.w * low.d;
  }
  return short;
}

/**
 * Place massings for many blocks; stops once `cap` rectangles exist. The existing buildings they replace are added to
 * `gone`. Among existing buildings, what a block cannot hold goes to the free slots of the others in its `group`, then into
 * more stories, then to the groups around it.
 */
export function placeMassings(
  blocks: BlockInput[], existing: Existing | null, cap = Infinity, gone: Set<number> = new Set(),
): Rect[] {
  const out: Rect[] = [];
  const groups = new Map<number, { open: (() => Slot[])[]; left: Slot[]; short: number; from: [number, number][] }>();
  const free = (g: { open: (() => Slot[])[]; left: Slot[] }) => { for (const f of g.open.splice(0)) g.left.push(...f()); return g.left; };
  for (const b of blocks) {
    if (out.length >= cap) break;
    if (!existing || b.group == null || b.targetFloor == null) { placeBlock(b, existing, out, gone); continue; }
    let g = groups.get(b.group);
    if (!g) groups.set(b.group, g = { open: [], left: [], short: 0, from: [] });
    // A building is never exactly the size asked: what one block has over, the next one needs less.
    const targetFloor = b.targetFloor + Math.min(0, g.short);
    if (targetFloor <= 0) { g.short += b.targetFloor; g.open.push(() => linerSlots(b, existing, [])); continue; }
    const from = out.length;
    const { left, short } = placeBlock({ ...b, targetFloor }, existing, out, gone);
    g.open.push(left);
    g.short = Math.max(0, g.short) + short;
    g.from.push([from, out.length]);
  }
  if (existing) {
    for (const g of groups.values()) {
      if (g.short <= 0 || out.length >= cap) continue;
      const from = out.length;
      g.short = chooseSlots(free(g), g.short, existing, gone, out);
      g.short = raise([...g.from.flatMap(([a, b]) => out.slice(a, b)), ...out.slice(from)], g.short);
    }
    // What a neighborhood still cannot hold goes to the ones around it.
    for (const [k, g] of groups) {
      if (g.short <= 0 || out.length >= cap) continue;
      const near = [-4097, -4096, -4095, -1, 1, 4095, 4096, 4097].flatMap((o) => { const n = groups.get(k + o); return n ? [n] : []; });
      const slots = near.flatMap(free);
      const had = new Set(slots);
      g.short = chooseSlots(slots, g.short, existing, gone, out);
      for (const s of slots) had.delete(s);
      for (const n of near) n.left = n.left.filter((s) => !had.has(s));
    }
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
  /** True if the rectangle keeps `setback` from the curb of every road. */
  clear(f: Frame, setback: number): boolean {
    const r = Math.hypot(f.hw, f.hd) + HALF_ROW.arterial + setback;
    for (let i = Math.floor((f.cx - r) / 100); i <= Math.floor((f.cx + r) / 100); i++)
      for (let j = Math.floor((f.cy - r) / 100); j <= Math.floor((f.cy + r) / 100); j++)
        for (const id of this.cells.get(i * 100003 + j) ?? []) {
          const o = id * 5;
          if (segmentHitsRect(f, this.segs[o + 4] + setback, this.segs[o], this.segs[o + 1], this.segs[o + 2], this.segs[o + 3])) return false;
        }
    return true;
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
