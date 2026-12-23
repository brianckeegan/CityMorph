/**
 * Today's frequent transit as a scaffold for the plan (issue #160), off by default. Siting has a slider (Step 3) and keep a switch (Step 4);
 * the prior is an experiment with no control.
 *
 * Three options, each off at 0 / false, and with all three off every result is as before:
 *   1. `siting`: center siting favors cells near today's frequent stops, more where frequent lines meet. The nearness to
 *      transit is the shared transit anchor (`transitAnchor`, #163); the crossings are the frequent routes within a
 *      5-minute walk of the cell.
 *   2. `prior`: each generator is drawn to today's frequent lines: the four-step model and optimal transport route over a
 *      grid whose links along the lines cost less (and optimal transport starts with more conductivity on them), and the
 *      slime mold's street search finds the lines' streets cheaper.
 *   3. `keep`: the generators only add to today's frequent network: its lines, inside the city's band, join the network.
 *
 * They act only in sprawl repair, on a bundle that has frequent lines. A clean slate and a grown city replace the streets
 * today's lines run on, a live-built city has no schedule data, and a city with no frequent line (Baton Rouge) has nothing
 * to scaffold on: in all of these the options do nothing. Hand-placed centers (#162) keep their priority over the siting
 * term: they are placed first and every computed center keeps its distance from them.
 *
 * Pure functions over the cell fields, so they run in a Web Worker and in tests.
 */

import type { CellData, Params, ScaffoldNetwork } from '../types';
import { FREQUENT_REACH } from './frequent';
import { lineDistance, todaySource, transitAnchor, type TransitSource } from './transitAnchor';

/** Walk to a stop (m) at which the siting anchor falls to 0: a stop is worth the most, and cells a long way off nothing. */
export const SITING_REACH = 600;
/** A link or a street counts as along a frequent line when it is within this many meters of it. */
export const ALONG = 60;
/** The most a link along a frequent line is cheaper, at a prior of 1 (0.6: it costs 40% of its length). */
export const PRIOR_DISCOUNT = 0.6;
/** Optimal transport starts a grid link along the lines with conductivity 1 + this x prior (1 elsewhere). */
export const PRIOR_SEED = 3;
/** The chord length (m) of the frequent network's pieces when it joins a generated network. */
const CHUNK = 120;
/** A frequent piece counts as already in the network when its ends and middle lie this close to it (m). */
const COVERED = 70;
/** A piece added to the network joins a generated line's end (or an earlier piece) this close to it (m). */
const JOIN = 150;

/** The lines of today's frequent transit, when the city has any: the source the options scaffold on, or null (they then do nothing). */
export function scaffoldSource(d: CellData): TransitSource | null {
  if (!d.frequent?.routes.length || !d.fields.d_freq) return null;
  const s = todaySource(d);
  return s.basis === 'frequent' && s.lines.length ? s : null;
}

/** The options that act on this run: none for a plan other than sprawl repair or a city with no frequent lines. */
export interface ScaffoldUse { siting: number; prior: number; keep: boolean; src: TransitSource }

export function scaffoldUse(d: CellData, p: Pick<Params, 'plan' | 'scaffold'>): ScaffoldUse | null {
  const sc = p.scaffold;
  if (!sc || p.plan !== 'repair' || !(sc.siting > 0 || sc.prior > 0 || sc.keep)) return null;
  const src = scaffoldSource(d);
  return src ? { siting: sc.siting, prior: sc.prior, keep: sc.keep, src } : null;
}

// ------------------------------------------------------------------------------------------- 1. siting

const routeSources = new WeakMap<CellData, TransitSource[]>();
const sitingCache = new WeakMap<CellData, Float32Array>();

/**
 * Each cell's score, 0 to 1, as a site for a center on today's frequent network: the transit anchor (1 at a frequent stop, 0 at
 * `SITING_REACH` m of walking, a line alone worth a little) times (1 + crossing) / 2, where crossing is 0 within 400 m, in a straight line, of
 * one route's line and reaches 1 within a walk of three or more (two lines crossing, or several routes sharing a street).
 */
export function frequentSiting(d: CellData, src: TransitSource): Float32Array {
  const hit = sitingCache.get(d);
  if (hit) return hit;
  const anchor = transitAnchor(d, { reach: SITING_REACH }, src);
  let per = routeSources.get(d);
  if (!per) {
    per = (d.frequent?.routes ?? []).filter((r) => r.lines.some((l) => l.length > 1))
      .map((r) => ({ basis: 'frequent' as const, lines: r.lines.filter((l) => l.length > 1), stops: [] }));
    routeSources.set(d, per);
  }
  const routes = new Uint8Array(d.n);
  for (const r of per) {
    const dist = lineDistance(d, r);
    for (let i = 0; i < d.n; i++) if (dist[i] <= FREQUENT_REACH && routes[i] < 255) routes[i]++;
  }
  const out = new Float32Array(d.n);
  for (let i = 0; i < d.n; i++) {
    const cross = Math.min(1, Math.max(0, (routes[i] - 1) / 2));
    out[i] = anchor[i] * (1 + cross) / 2;
  }
  sitingCache.set(d, out);
  return out;
}

/** The factor a siting score is multiplied by: 1 where the frequent score is 1, `1 - weight` where it is 0. */
export function sitingFactor(score: Float32Array, weight: number): (cell: number) => number {
  return (cell) => 1 - weight + weight * score[cell];
}

// ------------------------------------------------------------------------------------ the frequent network

/** A spatial hash of points along lines, for "how far is this from a line" within a few hundred meters. */
export class LineIndex {
  private grid = new Map<number, number[]>();
  private pts: number[] = [];
  constructor(lines: Iterable<ArrayLike<number>[]>, private cell = 120, step = 25) {
    for (const line of lines) {
      for (let k = 0; k < line.length; k++) {
        const [x1, y1] = line[k] as unknown as [number, number];
        this.add(x1, y1);
        if (k === 0) continue;
        const [x0, y0] = line[k - 1] as unknown as [number, number];
        const n = Math.ceil(Math.hypot(x1 - x0, y1 - y0) / step);
        for (let s = 1; s < n; s++) this.add(x0 + ((x1 - x0) * s) / n, y0 + ((y1 - y0) * s) / n);
      }
    }
  }
  private key(cx: number, cy: number) { return cx * 100003 + cy; }
  private add(x: number, y: number): void {
    const k = this.key(Math.floor(x / this.cell), Math.floor(y / this.cell));
    let l = this.grid.get(k);
    if (!l) this.grid.set(k, (l = []));
    l.push(this.pts.length / 2);
    this.pts.push(x, y);
  }
  /** Distance (m) to the nearest point, or Infinity beyond `within` (at most one cell). */
  dist(x: number, y: number, within = this.cell): number {
    const r = Math.ceil(within / this.cell);
    const cx = Math.floor(x / this.cell), cy = Math.floor(y / this.cell);
    let best = Infinity;
    for (let dx = -r; dx <= r; dx++)
      for (let dy = -r; dy <= r; dy++)
        for (const j of this.grid.get(this.key(cx + dx, cy + dy)) ?? []) {
          const dd = Math.hypot(x - this.pts[2 * j], y - this.pts[2 * j + 1]);
          if (dd < best) best = dd;
        }
    return best <= within ? best : Infinity;
  }
  near(x: number, y: number, within: number): boolean { return this.dist(x, y, within) <= within; }
}

const indexCache = new WeakMap<CellData, LineIndex>();

/** An index of today's frequent lines (cached per city). */
export function frequentIndex(d: CellData, src: TransitSource): LineIndex {
  let idx = indexCache.get(d);
  if (!idx) { idx = new LineIndex(src.lines); indexCache.set(d, idx); }
  return idx;
}

/** One piece of today's frequent network: a chord of at least `CHUNK` m along a line. `ok` is false outside the band or where an earlier piece covers it. */
interface Piece { ax: number; ay: number; bx: number; by: number; ok: boolean }

const pieceCache = new WeakMap<CellData, { band: Uint8Array; lines: Piece[][]; km: number }>();

/**
 * Today's frequent lines cut into chords of about `CHUNK` m, those inside the city's band kept once (routes that share a street, and the
 * second direction of a street, give one piece). `band` is the routing band (`cityBand`), 1 where a line may run.
 */
export function frequentPieces(d: CellData, src: TransitSource, band: Uint8Array): { lines: Piece[][]; km: number } {
  const hit = pieceCache.get(d);
  if (hit && hit.band === band) return hit;
  const { nx, ny, cellSize } = d.manifest;
  const inBand = (x: number, y: number) => {
    const c = Math.floor(x / cellSize), r = Math.floor(y / cellSize);
    return c >= 0 && r >= 0 && c < nx && r < ny && band[r * nx + c] === 1;
  };
  const seen = new Map<number, number[]>();
  const dupe = (mx: number, my: number) => {
    const cx = Math.floor(mx / 50), cy = Math.floor(my / 50);
    for (let dx = -1; dx <= 1; dx++)
      for (let dy = -1; dy <= 1; dy++)
        for (const j of seen.get((cx + dx) * 100003 + cy + dy) ?? []) if (Math.hypot(mx - mids[2 * j], my - mids[2 * j + 1]) < 45) return true;
    return false;
  };
  const mids: number[] = [];
  const lines: Piece[][] = [];
  let km = 0;
  for (const line of src.lines) {
    const pts: [number, number][] = [line[0]];
    let acc = 0;
    for (let k = 1; k < line.length; k++) {
      acc += Math.hypot(line[k][0] - line[k - 1][0], line[k][1] - line[k - 1][1]);
      if (acc >= CHUNK || k === line.length - 1) { pts.push(line[k]); acc = 0; }
    }
    const row: Piece[] = [];
    for (let k = 1; k < pts.length; k++) {
      const [ax, ay] = pts[k - 1], [bx, by] = pts[k];
      const mx = (ax + bx) / 2, my = (ay + by) / 2;
      let ok = inBand(mx, my) && (ax !== bx || ay !== by);
      if (ok && dupe(mx, my)) ok = false;
      if (ok) {
        const j = mids.length / 2;
        mids.push(mx, my);
        const key = Math.floor(mx / 50) * 100003 + Math.floor(my / 50);
        let l = seen.get(key);
        if (!l) seen.set(key, (l = []));
        l.push(j);
        km += Math.hypot(bx - ax, by - ay) / 1000;
      }
      row.push({ ax, ay, bx, by, ok });
    }
    lines.push(row);
  }
  const out = { band, lines, km };
  pieceCache.set(d, out);
  return out;
}

/** km of `segs` (flat x1, y1, x2, y2, ...) that lie within `ALONG` m of today's frequent lines, sampled about every 40 m. */
export function reusedKm(segs: number[], idx: LineIndex): number {
  let km = 0;
  for (let e = 0; e + 3 < segs.length; e += 4) {
    const len = Math.hypot(segs[e + 2] - segs[e], segs[e + 3] - segs[e + 1]);
    const n = Math.max(1, Math.ceil(len / 40));
    let hit = 0;
    for (let s = 0; s < n; s++) {
      const t = (s + 0.5) / n;
      if (idx.near(segs[e] + (segs[e + 2] - segs[e]) * t, segs[e + 1] + (segs[e + 3] - segs[e + 1]) * t, ALONG)) hit++;
    }
    km += (len / 1000) * (hit / n);
  }
  return km;
}

/** What a network shares with today's frequent lines (km): the length along them, the rest, and the most it could share. The first
 *  `generated` segments are the generator's; any after them are kept lines, checked for a join. */
export function scaffoldNetwork(d: CellData, src: TransitSource, band: Uint8Array, segs: number[], generated = segs.length / 4): ScaffoldNetwork {
  let total = 0;
  for (let e = 0; e + 3 < segs.length; e += 4) total += Math.hypot(segs[e + 2] - segs[e], segs[e + 3] - segs[e + 1]) / 1000;
  const reused = reusedKm(segs, frequentIndex(d, src));
  return { reusedKm: reused, newKm: Math.max(0, total - reused), frequentKm: frequentPieces(d, src, band).km, looseKm: looseKm(segs, generated) };
}

// ------------------------------------------------------------------------------------------- 2. the prior

/**
 * A routing grid with its links along today's frequent lines made cheaper: a link costs `1 - PRIOR_DISCOUNT x prior x f` of its length
 * (f the share of the link within `max(120 m, 0.3 grid step)` of a line), and `mu0` starts optimal transport with extra conductivity on
 * them. The grid is copied; the original (which the worker shares between generators) is untouched.
 */
export function priorGrid<G extends { g: { ea: Uint32Array; eb: Uint32Array; x: Float32Array; y: Float32Array; len: Float32Array; geo: Float32Array }; step: number }>(
  grid: G, idx: LineIndex, prior: number,
): { grid: G; mu0: Float64Array; along: Float32Array } {
  const { g } = grid;
  const tol = Math.max(120, 0.3 * grid.step);
  const E = g.ea.length;
  const len = Float32Array.from(g.len);
  const mu0 = new Float64Array(E).fill(1);
  const along = new Float32Array(E);
  for (let e = 0; e < E; e++) {
    const a = g.ea[e], b = g.eb[e];
    const n = Math.max(2, Math.ceil(g.geo[e] / 50));
    let hit = 0;
    for (let s = 0; s < n; s++) {
      const t = (s + 0.5) / n;
      if (idx.near(g.x[a] + (g.x[b] - g.x[a]) * t, g.y[a] + (g.y[b] - g.y[a]) * t, tol)) hit++;
    }
    const f = hit / n;
    along[e] = f;
    len[e] = g.len[e] * (1 - PRIOR_DISCOUNT * prior * f);
    mu0[e] = 1 + PRIOR_SEED * prior * f;
  }
  return { grid: { ...grid, g: { ...g, len } }, mu0, along };
}

/** Per street node: whether it lies within `ALONG` m of a frequent line. The slime mold finds an arc between two such nodes cheaper. */
export function nodesAlong(x: Float32Array, y: Float32Array, idx: LineIndex): Uint8Array {
  const out = new Uint8Array(x.length);
  for (let v = 0; v < x.length; v++) if (idx.near(x[v], y[v], ALONG)) out[v] = 1;
  return out;
}

// ------------------------------------------------------------------------------------------- 3. keep

/** A hash of points, for "the nearest generated line end within a radius". */
class PointSet {
  private grid = new Map<number, number[]>();
  readonly xy: number[] = [];
  constructor(private cell: number) {}
  add(x: number, y: number): void {
    const k = Math.floor(x / this.cell) * 100003 + Math.floor(y / this.cell);
    let l = this.grid.get(k);
    if (!l) this.grid.set(k, (l = []));
    l.push(this.xy.length / 2);
    this.xy.push(x, y);
  }
  nearest(x: number, y: number, within: number): [number, number] | null {
    const cx = Math.floor(x / this.cell), cy = Math.floor(y / this.cell);
    let best = within, hit: [number, number] | null = null;
    const r = Math.ceil(within / this.cell);
    for (let dx = -r; dx <= r; dx++)
      for (let dy = -r; dy <= r; dy++)
        for (const j of this.grid.get((cx + dx) * 100003 + cy + dy) ?? []) {
          const dd = Math.hypot(x - this.xy[2 * j], y - this.xy[2 * j + 1]);
          if (dd <= best) { best = dd; hit = [this.xy[2 * j], this.xy[2 * j + 1]]; }
        }
    return hit;
  }
}

/**
 * km of the kept segments (those after the first `generated`) that do not meet the generated network: a run of kept segments meets it
 * when any part of it comes within `JOIN` m, a short walk between stops, of a generated line or of a kept run that meets it.
 */
export function looseKm(segs: number[], generated: number): number {
  const m = segs.length / 4;
  if (generated >= m || generated === 0) return 0; // nothing kept, or nothing generated to join
  const seg = (e: number): [number, number][] => [[segs[4 * e], segs[4 * e + 1]], [segs[4 * e + 2], segs[4 * e + 3]]];
  // Runs: kept segments that share an end.
  const root = Array.from({ length: m - generated }, (_, i) => i);
  const find = (i: number): number => { while (root[i] !== i) i = root[i] = root[root[i]]; return i; };
  const at = new Map<string, number>();
  for (let i = 0; i < root.length; i++)
    for (const [x, y] of seg(generated + i)) {
      const k = `${Math.round(x)},${Math.round(y)}`;
      const j = at.get(k);
      if (j === undefined) at.set(k, i); else root[find(i)] = find(j);
    }
  const runs = new Map<number, number[]>();
  for (let i = 0; i < root.length; i++) { const r = find(i); const l = runs.get(r); if (l) l.push(generated + i); else runs.set(r, [generated + i]); }
  let apart = [...runs.values()];
  let front: [number, number][][] = Array.from({ length: generated }, (_, e) => seg(e));
  while (apart.length && front.length) {
    const idx = new LineIndex(front, JOIN);
    const meets = (e: number) => {
      const [[ax, ay], [bx, by]] = seg(e);
      const n = Math.max(1, Math.ceil(Math.hypot(bx - ax, by - ay) / 40));
      for (let s = 0; s <= n; s++) if (idx.near(ax + ((bx - ax) * s) / n, ay + ((by - ay) * s) / n, JOIN)) return true;
      return false;
    };
    const joined = apart.filter((run) => run.some(meets));
    if (!joined.length) break;
    const hit = new Set(joined);
    apart = apart.filter((run) => !hit.has(run));
    front = joined.flat().map(seg);
  }
  let km = 0;
  for (const e of apart.flat()) km += Math.hypot(segs[4 * e + 2] - segs[4 * e], segs[4 * e + 3] - segs[4 * e + 1]) / 1000;
  return km;
}

/**
 * Today's frequent network added to a generated one: every piece of it (in the band, once) that the generated lines do not already
 * follow joins them, at the lightest load the generated lines carry. Where a run of added pieces meets the generated lines it is
 * pulled to a generated line end within `JOIN` m, so the network stays one piece; a piece the generated lines already cover is not added
 * twice. The generated lines are never removed.
 */
export function keepFrequent(
  d: CellData, src: TransitSource, band: Uint8Array, lines: { segs: number[]; load: number[] },
): { segs: number[]; load: number[]; added: number } {
  const { lines: runs } = frequentPieces(d, src, band);
  const gen: [number, number][][] = [];
  const ends = new PointSet(JOIN);
  for (let e = 0; e + 3 < lines.segs.length; e += 4) {
    gen.push([[lines.segs[e], lines.segs[e + 1]], [lines.segs[e + 2], lines.segs[e + 3]]]);
    ends.add(lines.segs[e], lines.segs[e + 1]);
    ends.add(lines.segs[e + 2], lines.segs[e + 3]);
  }
  const genIdx = new LineIndex(gen);
  let low = Infinity;
  for (const l of lines.load) if (l > 0 && l < low) low = l;
  if (!Number.isFinite(low)) low = 0.2;
  const segs = [...lines.segs], load = [...lines.load];
  const joined = new PointSet(80);
  let added = 0;
  for (const row of runs) {
    const covered = row.map((q) => q.ok && [0, 0.5, 1].every((t) => genIdx.near(q.ax + (q.bx - q.ax) * t, q.ay + (q.by - q.ay) * t, COVERED)));
    const add = row.map((q, i) => q.ok && !covered[i]);
    row.forEach((q, i) => {
      if (!add[i]) return;
      let [ax, ay, bx, by] = [q.ax, q.ay, q.bx, q.by];
      const snap = (x: number, y: number): [number, number] => {
        const g = ends.nearest(x, y, JOIN) ?? joined.nearest(x, y, 80);
        return g ?? [x, y];
      };
      if (!(i > 0 && add[i - 1])) [ax, ay] = snap(ax, ay);
      if (!(i + 1 < row.length && add[i + 1])) [bx, by] = snap(bx, by);
      if (ax === bx && ay === by) return;
      segs.push(ax, ay, bx, by);
      load.push(low);
      joined.add(ax, ay);
      joined.add(bx, by);
      added++;
    });
  }
  return { segs, load, added };
}
