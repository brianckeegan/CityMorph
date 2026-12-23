/**
 * Street patterns beyond the square grid (issue #49), as pure geometry in local meters.
 *
 * A pattern is a tessellation of the plane into blocks: rotated squares, hexagons,
 * equilateral triangles, or Voronoi cells around jittered points. Streets run on the block
 * edges (the street graph's edges), and every block is a face of that graph. Blocks are
 * clipped to a rectangle at the built-area edge and dropped when less than 30% is left, so they
 * never overlap but leave slivers there (they cover 91% to 98% of the built cells in the prebuilt cities). Figures per area count the built cells. Each pattern is also measured on a sample patch: its
 * street length per hectare (so each cell's street share) and its walking detour (network
 * distance over straight-line distance); the city's own graph is measured too.
 *
 * Two more patterns need more than a lattice. Terrain-following warps a square lattice so its
 * streets run along contours and fall lines, with shorter blocks down steep slopes.
 * Superblock turns the square lattice into arterials every 400-800 m with local streets
 * inside, whose interiors are closed to through traffic.
 */

import type { StreetNetwork, StreetPattern, StreetStats } from '../types';
import { Heap } from './network';

/** Block sizes: about one hectare each, like the 100 m square. */
export const SQUARE_BLOCK = 100;
export const HEX_SIDE = 62;
export const TRIANGLE_SIDE = 150;
export const VORONOI_SPACING = 100;

export interface Bounds { x0: number; y0: number; x1: number; y1: number }

const SQRT3 = Math.sqrt(3);

function hash01(i: number, j: number, k: number): number {
  let h = Math.imul(i, 374761393) ^ Math.imul(j, 668265263) ^ Math.imul(k + 1, 2246822519);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}

type Poly = number[]; // open ring [x0, y0, x1, y1, ...]

function reverse(p: Poly): Poly {
  const m = p.length / 2, r: Poly = new Array(p.length);
  for (let i = 0; i < m; i++) { r[i * 2] = p[(m - 1 - i) * 2]; r[i * 2 + 1] = p[(m - 1 - i) * 2 + 1]; }
  return r;
}

/** Clip any ring to an axis-aligned rectangle (Sutherland-Hodgman). */
export function clipRect(p: Poly, x0: number, y0: number, x1: number, y1: number): Poly {
  let q = clipHalf(p, x0, y0, -1, 0);
  q = q.length ? clipHalf(q, x1, y0, 1, 0) : q;
  q = q.length ? clipHalf(q, x0, y0, 0, -1) : q;
  q = q.length ? clipHalf(q, x0, y1, 0, 1) : q;
  return q;
}

function areaCentroid(p: Poly): { a: number; cx: number; cy: number } {
  const m = p.length / 2;
  let a = 0, cx = 0, cy = 0;
  for (let i = 0; i < m; i++) {
    const j = (i + 1) % m;
    const c = p[i * 2] * p[j * 2 + 1] - p[j * 2] * p[i * 2 + 1];
    a += c;
    cx += (p[i * 2] + p[j * 2]) * c;
    cy += (p[i * 2 + 1] + p[j * 2 + 1]) * c;
  }
  if (Math.abs(a) < 1e-9) return { a: 0, cx: p[0], cy: p[1] };
  return { a: a / 2, cx: cx / (3 * a), cy: cy / (3 * a) };
}

/** Clip a convex polygon to the half-plane (x - mx, y - my) . (nx, ny) <= 0. */
function clipHalf(p: Poly, mx: number, my: number, nx: number, ny: number): Poly {
  const out: Poly = [];
  const m = p.length / 2;
  for (let i = 0; i < m; i++) {
    const j = (i + 1) % m;
    const ax = p[i * 2], ay = p[i * 2 + 1], bx = p[j * 2], by = p[j * 2 + 1];
    const da = (ax - mx) * nx + (ay - my) * ny, db = (bx - mx) * nx + (by - my) * ny;
    if (da <= 0) out.push(ax, ay);
    if ((da < 0 && db > 0) || (da > 0 && db < 0)) {
      const t = da / (da - db);
      out.push(ax + (bx - ax) * t, ay + (by - ay) * t);
    }
  }
  return out;
}

/** Slope and aspect of the ground, smoothed, on the model's cell grid. */
export interface TerrainField {
  nx: number; ny: number; cell: number;
  /** Rise over run toward +x and +y. */
  gx: Float32Array; gy: Float32Array;
  /** Contour direction (unit vector) and slope per cell. */
  tx: Float32Array; ty: Float32Array; sl: Float32Array;
}

/** Smooth an elevation grid (box blur, `passes` times) and take its gradient. */
export function terrainField(elev: ArrayLike<number>, nx: number, ny: number, cell: number, radius = 2, passes = 2): TerrainField {
  let a = Float32Array.from(elev as ArrayLike<number>);
  let b = new Float32Array(a.length);
  for (let pass = 0; pass < passes; pass++) {
    for (let r = 0; r < ny; r++) { // along x
      let sum = 0, cnt = 0;
      for (let c = -radius; c <= radius; c++) if (c >= 0 && c < nx) { sum += a[r * nx + c]; cnt++; }
      for (let c = 0; c < nx; c++) {
        b[r * nx + c] = sum / cnt;
        const add = c + radius + 1, sub = c - radius;
        if (add < nx) { sum += a[r * nx + add]; cnt++; }
        if (sub >= 0) { sum -= a[r * nx + sub]; cnt--; }
      }
    }
    for (let c = 0; c < nx; c++) { // along y
      let sum = 0, cnt = 0;
      for (let r = -radius; r <= radius; r++) if (r >= 0 && r < ny) { sum += b[r * nx + c]; cnt++; }
      for (let r = 0; r < ny; r++) {
        a[r * nx + c] = sum / cnt;
        const add = r + radius + 1, sub = r - radius;
        if (add < ny) { sum += b[add * nx + c]; cnt++; }
        if (sub >= 0) { sum -= b[sub * nx + c]; cnt--; }
      }
    }
  }
  const gx = new Float32Array(a.length), gy = new Float32Array(a.length);
  for (let r = 0; r < ny; r++)
    for (let c = 0; c < nx; c++) {
      const i = r * nx + c;
      const c0 = Math.max(0, c - 1), c1 = Math.min(nx - 1, c + 1), r0 = Math.max(0, r - 1), r1 = Math.min(ny - 1, r + 1);
      gx[i] = (a[r * nx + c1] - a[r * nx + c0]) / ((c1 - c0) * cell);
      gy[i] = (a[r1 * nx + c] - a[r0 * nx + c]) / ((r1 - r0) * cell);
    }
  const tx = new Float32Array(a.length), ty = new Float32Array(a.length), sl = new Float32Array(a.length);
  for (let i = 0; i < a.length; i++) {
    const m = Math.hypot(gx[i], gy[i]);
    sl[i] = m;
    tx[i] = m < 1e-6 ? 1 : -gy[i] / m;
    ty[i] = m < 1e-6 ? 0 : gx[i] / m;
  }
  return { nx, ny, cell, gx, gy, tx, ty, sl };
}

export interface TessOptions {
  /** Linear scale of every block against the one-hectare default (sqrt of the block size in ha). */
  scale?: number;
  /** Ground for the terrain-following pattern. */
  terrain?: TerrainField;
  /** Terrain pattern: true where the mesh matters (near built land); the rest stays a plain lattice. */
  reach?: (x: number, y: number) => boolean;
  /** Replaces `keep` for the final shape: the part of a block to keep (null drops it). */
  clip?: (ring: Poly) => Poly | null;
}

/** Steepest ground (rise over run) at which blocks are shortened the most, and how short they get. */
const STEEP = 0.12;
const SHORTEST = 0.6;

const cellAt = (g: TerrainField, x: number, y: number): number =>
  Math.max(0, Math.min(g.ny - 1, Math.floor(y / g.cell))) * g.nx + Math.max(0, Math.min(g.nx - 1, Math.floor(x / g.cell)));

/** The bearing (radians, mod 90 degrees) the contours mostly run at over `bounds`, weighted by slope; 0 on flat ground. */
export function contourBearing(g: TerrainField, bounds: Bounds): number {
  let sc = 0, ss = 0, tot = 0;
  const c0 = Math.max(0, Math.floor(bounds.x0 / g.cell)), c1 = Math.min(g.nx - 1, Math.floor(bounds.x1 / g.cell));
  const r0 = Math.max(0, Math.floor(bounds.y0 / g.cell)), r1 = Math.min(g.ny - 1, Math.floor(bounds.y1 / g.cell));
  for (let r = r0; r <= r1; r++)
    for (let c = c0; c <= c1; c++) {
      const gx = g.gx[r * g.nx + c], gy = g.gy[r * g.nx + c], sl = Math.hypot(gx, gy);
      if (sl < 0.02) continue;
      const a = Math.atan2(gx, -gy) * 4; // contour direction
      sc += Math.cos(a) * sl; ss += Math.sin(a) * sl; tot += sl;
    }
  if (tot <= 0 || Math.hypot(sc, ss) / tot < 0.15) return 0;
  return Math.atan2(ss, sc) / 4;
}

/**
 * A square lattice warped to the ground. It starts turned to the dominant contour bearing, with
 * its v axis along the fall line. Down each column the vertices are placed where the integral of
 * "blocks per meter" reaches a whole number, so blocks come out shorter wherever the ground is
 * steep. Then each vertex is pulled toward where its four neighbors want it (along the contour
 * for contour streets, along the fall line for the others). Flat ground stays a plain square
 * grid. The mesh keeps the lattice's topology, so the blocks always tile; faces that would fold
 * are relaxed back toward the lattice. Only the part within `reach` is smoothed.
 */
function terrainMesh(
  bounds: Bounds, B: number, g: TerrainField, reach: (x: number, y: number) => boolean,
): { W: number; H: number; X: Float32Array; Y: Float32Array } {
  let th = contourBearing(g, bounds);
  const cb0 = Math.max(0, Math.floor(bounds.x0 / g.cell)), cb1 = Math.min(g.nx - 1, Math.floor(bounds.x1 / g.cell));
  const rb0 = Math.max(0, Math.floor(bounds.y0 / g.cell)), rb1 = Math.min(g.ny - 1, Math.floor(bounds.y1 / g.cell));
  // Which lattice axis runs more along the fall line? Make it v.
  let su = 0, sv = 0;
  for (let r = rb0; r <= rb1; r++)
    for (let q = cb0; q <= cb1; q++) {
      const i = r * g.nx + q, sl = g.sl[i];
      if (sl < 0.02) continue;
      const fx = g.ty[i], fy = -g.tx[i]; // fall line
      const cu = fx * Math.cos(th) + fy * Math.sin(th), cv = -fx * Math.sin(th) + fy * Math.cos(th);
      su += sl * cu * cu; sv += sl * cv * cv;
    }
  if (su > sv * 1.0001) th += Math.PI / 2;
  const c = Math.cos(th), s = Math.sin(th);
  let u0 = Infinity, u1 = -Infinity, v0 = Infinity, v1 = -Infinity;
  for (const [x, y] of [[bounds.x0, bounds.y0], [bounds.x1, bounds.y0], [bounds.x1, bounds.y1], [bounds.x0, bounds.y1]]) {
    const u = x * c + y * s, v = -x * s + y * c;
    u0 = Math.min(u0, u); u1 = Math.max(u1, u); v0 = Math.min(v0, v); v1 = Math.max(v1, v);
  }
  const i0 = Math.floor(u0 / B) - 1, j0 = Math.floor(v0 / B) - 1;
  const W = Math.ceil(u1 / B) + 2 - i0 + 1;
  const vLo = j0 * B, vHi = (Math.ceil(v1 / B) + 2) * B;
  // Down each column, how long a block is (as a share of B) depends on how steep the ground is along it.
  const step = B / 6;
  const cols: Float32Array[] = [];
  let H = 0;
  for (let i = 0; i < W; i++) {
    const u = (i0 + i) * B;
    const vs: number[] = [vLo];
    let t = 0, v = vLo;
    while (v < vHi) {
      const x = u * c - v * s, y = u * s + v * c, ci = cellAt(g, x, y);
      const sl = g.sl[ci];
      // Alignment of the local fall line with the lattice's v axis.
      const fx = g.ty[ci], fy = -g.tx[ci];
      const al = sl < 1e-6 ? 0 : (-fx * s + fy * c) ** 2;
      const wt = Math.min(1, sl / 0.03);
      const f = 1 - wt * al * (1 - SHORTEST) * Math.min(1, sl / STEEP);
      const dt = (step / B) / f;
      if (t + dt >= vs.length) { // a vertex falls in this step
        vs.push(v + ((vs.length - t) / dt) * step);
      }
      t += dt; v += step;
    }
    cols.push(Float32Array.from(vs));
    H = Math.max(H, vs.length);
  }
  const n = W * H;
  const X0 = new Float32Array(n), Y0 = new Float32Array(n);
  for (let i = 0; i < W; i++) {
    const u = (i0 + i) * B, col = cols[i];
    for (let j = 0; j < H; j++) {
      const v = j < col.length ? col[j] : col[col.length - 1] + (j - col.length + 1) * B;
      X0[j * W + i] = u * c - v * s; Y0[j * W + i] = u * s + v * c;
    }
  }
  const X = Float32Array.from(X0), Y = Float32Array.from(Y0);
  const LX = [c, -c, -s, s], LY = [s, -s, c, -c]; // lattice direction to each neighbor (east, west, north, south)
  const OFF = [1, -1, W, -W];
  const ITER = 6;
  const inv = 1 / g.cell, gnx = g.nx, gny = g.ny;
  for (let it = 0; it < ITER; it++) {
    for (let j = 1; j < H - 1; j++)
      for (let i = 1; i < W - 1; i++) {
        const k = j * W + i;
        const px = X[k], py = Y[k];
        if (!reach(px, py)) continue;
        let sx = 0, sy = 0;
        for (let d = 0; d < 4; d++) {
          const q = k + OFF[d];
          const wx = X[q] - px, wy = Y[q] - py;
          const wl = Math.sqrt(wx * wx + wy * wy) || 1;
          const mx = (X[q] + px) * 0.5, my = (Y[q] + py) * 0.5;
          const cc = Math.max(0, Math.min(gnx - 1, (mx * inv) | 0)), rr = Math.max(0, Math.min(gny - 1, (my * inv) | 0));
          const ci = rr * gnx + cc;
          const sl = g.sl[ci];
          if (sl < 1e-6) { sx += X[q] - LX[d] * B; sy += Y[q] - LY[d] * B; continue; } // level: back to the lattice
          const tx = g.tx[ci], ty = g.ty[ci];
          const wt = sl >= 0.03 ? 1 : sl / 0.03;
          // Snap the current edge to the nearest of +-contour, +-fall line.
          const dc = (wx * tx + wy * ty) / wl, df = (wx * ty - wy * tx) / wl; // the fall line is (ty, -tx)
          let ex: number, ey: number, fall: boolean;
          if (Math.abs(dc) >= Math.abs(df)) { const sg = dc < 0 ? -1 : 1; ex = tx * sg; ey = ty * sg; fall = false; }
          else { const sg = df < 0 ? -1 : 1; ex = ty * sg; ey = -tx * sg; fall = true; }
          let dx = wt * ex + (1 - wt) * LX[d], dy = wt * ey + (1 - wt) * LY[d];
          const dl = Math.sqrt(dx * dx + dy * dy) || 1;
          dx /= dl; dy /= dl;
          const len = B * (fall ? 1 - wt * (1 - SHORTEST) * (sl >= STEEP ? 1 : sl / STEEP) : 1);
          sx += X[q] - dx * len; sy += Y[q] - dy * len;
        }
        X[k] = px + 0.5 * (sx / 4 - px) + 0.02 * (X0[k] - px);
        Y[k] = py + 0.5 * (sy / 4 - py) + 0.02 * (Y0[k] - py);
      }
  }
  // Undo folds: every corner of every face must turn the same way by a real margin.
  const minCross = 0.06 * B * B;
  const corner = (a: number, b: number, c2: number) => (X[b] - X[a]) * (Y[c2] - Y[b]) - (Y[b] - Y[a]) * (X[c2] - X[b]);
  for (let pass = 0; pass < 12; pass++) {
    let bad = 0;
    for (let j = 0; j < H - 1; j++)
      for (let i = 0; i < W - 1; i++) {
        const a = j * W + i, b = a + 1, c2 = a + W + 1, d = a + W;
        if (!reach((X[a] + X[c2]) / 2, (Y[a] + Y[c2]) / 2)) continue;
        if (corner(a, b, c2) > minCross && corner(b, c2, d) > minCross && corner(c2, d, a) > minCross && corner(d, a, b) > minCross) continue;
        bad++;
        for (const k of [a, b, c2, d]) { X[k] += 0.5 * (X0[k] - X[k]); Y[k] += 0.5 * (Y0[k] - Y[k]); }
      }
    if (!bad) break;
  }
  return { W, H, X, Y };
}

/** Block rings of a pattern over `bounds`, kept where `keep(cx, cy)` is true for the block's center (or shaped by `opts.clip`). */
export function tessellate(
  pattern: StreetPattern, bounds: Bounds, bearing: number, irregularity: number, keep: (x: number, y: number) => boolean,
  opts: TessOptions = {},
): Poly[] {
  const out: Poly[] = [];
  const sc = opts.scale ?? 1;
  const th = pattern === 'square' || pattern === 'voronoi' || pattern === 'terrain' ? 0 : bearing;
  const c = Math.cos(th), s = Math.sin(th);
  // The bounds in the lattice frame (u along the rotated x axis, v along the rotated y axis).
  let u0 = Infinity, u1 = -Infinity, v0 = Infinity, v1 = -Infinity;
  for (const [x, y] of [[bounds.x0, bounds.y0], [bounds.x1, bounds.y0], [bounds.x1, bounds.y1], [bounds.x0, bounds.y1]]) {
    const u = x * c + y * s, v = -x * s + y * c;
    u0 = Math.min(u0, u); u1 = Math.max(u1, u); v0 = Math.min(v0, v); v1 = Math.max(v1, v);
  }
  const emit = (uv: Poly) => {
    const p: Poly = new Array(uv.length);
    for (let i = 0; i < uv.length; i += 2) {
      p[i] = uv[i] * c - uv[i + 1] * s;
      p[i + 1] = uv[i] * s + uv[i + 1] * c;
    }
    emitWorld(p);
  };
  const emitWorld = (p: Poly) => {
    let ac = areaCentroid(p);
    if (ac.a === 0) return;
    if (opts.clip) {
      const q = opts.clip(ac.a < 0 ? reverse(p) : p);
      if (!q) return;
      out.push(q);
      return;
    }
    if (!keep(ac.cx, ac.cy)) return;
    out.push(ac.a < 0 ? reverse(p) : p); // counterclockwise
  };

  if (pattern === 'terrain' && opts.terrain) {
    const B = SQUARE_BLOCK * sc;
    const reach = opts.reach ?? (() => true);
    const { W, X, Y } = terrainMesh(bounds, B, opts.terrain, reach);
    for (let j = 0; j < (Y.length / W) - 1; j++)
      for (let i = 0; i < W - 1; i++) {
        const a = j * W + i;
        if (!reach((X[a] + X[a + W + 1]) / 2, (Y[a] + Y[a + W + 1]) / 2)) continue;
        emitWorld([X[a], Y[a], X[a + 1], Y[a + 1], X[a + W + 1], Y[a + W + 1], X[a + W], Y[a + W]]);
      }
  } else if (pattern === 'square' || pattern === 'rotated' || pattern === 'superblock' || pattern === 'terrain') {
    const B = SQUARE_BLOCK * sc;
    for (let j = Math.floor(v0 / B) - 1; j <= Math.ceil(v1 / B); j++)
      for (let i = Math.floor(u0 / B) - 1; i <= Math.ceil(u1 / B); i++)
        emit([i * B, j * B, (i + 1) * B, j * B, (i + 1) * B, (j + 1) * B, i * B, (j + 1) * B]);
  } else if (pattern === 'hex') {
    const sd = HEX_SIDE * sc, w = SQRT3 * sd, rowH = 1.5 * sd;
    for (let r = Math.floor(v0 / rowH) - 1; r <= Math.ceil(v1 / rowH) + 1; r++)
      for (let q = Math.floor(u0 / w) - 1; q <= Math.ceil(u1 / w) + 1; q++) {
        const cu = q * w + (r & 1) * (w / 2), cv = r * rowH;
        const p: Poly = [];
        for (let k = 0; k < 6; k++) {
          const a = (Math.PI / 180) * (30 + 60 * k);
          p.push(cu + sd * Math.cos(a), cv + sd * Math.sin(a));
        }
        emit(p);
      }
  } else if (pattern === 'triangular') {
    const L = TRIANGLE_SIDE * sc, h = (L * SQRT3) / 2;
    for (let r = Math.floor(v0 / h) - 1; r <= Math.ceil(v1 / h) + 1; r++) {
      const off = (r * L) / 2;
      for (let q = Math.floor((u0 - off) / L) - 1; q <= Math.ceil((u1 - off) / L) + 1; q++) {
        const ax = q * L + off, bx = ax + L, cx = ax + L / 2, dx = ax + 1.5 * L;
        emit([ax, r * h, bx, r * h, cx, (r + 1) * h]);
        emit([bx, r * h, dx, (r + 1) * h, cx, (r + 1) * h]);
      }
    }
  } else {
    const S = VORONOI_SPACING * sc, jit = 0.45 * Math.max(0, Math.min(1, irregularity));
    const siteX = (i: number, j: number) => (i + 0.5 + (hash01(i, j, 1) * 2 - 1) * jit) * S;
    const siteY = (i: number, j: number) => (j + 0.5 + (hash01(i, j, 2) * 2 - 1) * jit) * S;
    const R = 3;
    const nb: { d: number; di: number; dj: number }[] = [];
    for (let dj = -R; dj <= R; dj++) for (let di = -R; di <= R; di++) if (di || dj) nb.push({ d: di * di + dj * dj, di, dj });
    nb.sort((a, b) => a.d - b.d);
    for (let j = Math.floor(v0 / S) - 1; j <= Math.ceil(v1 / S); j++)
      for (let i = Math.floor(u0 / S) - 1; i <= Math.ceil(u1 / S); i++) {
        const px = siteX(i, j), py = siteY(i, j);
        if (!keep(px, py)) continue; // the site stands in for the block's center (a cheap pre-filter when clipping)
        let poly: Poly = [px - 3 * S, py - 3 * S, px + 3 * S, py - 3 * S, px + 3 * S, py + 3 * S, px - 3 * S, py + 3 * S];
        let reach = 3 * S * Math.SQRT2;
        for (const { di, dj } of nb) {
          const qx = siteX(i + di, j + dj), qy = siteY(i + di, j + dj);
          const dx = qx - px, dy = qy - py;
          if (Math.hypot(dx, dy) / 2 > reach) continue;
          poly = clipHalf(poly, (px + qx) / 2, (py + qy) / 2, dx, dy);
          reach = 0;
          for (let k = 0; k < poly.length; k += 2) reach = Math.max(reach, Math.hypot(poly[k] - px, poly[k + 1] - py));
        }
        // Drop repeated corners (four sites on one circle).
        const clean: Poly = [];
        for (let k = 0; k < poly.length; k += 2) {
          const n = clean.length;
          if (n && Math.hypot(poly[k] - clean[n - 2], poly[k + 1] - clean[n - 1]) < 0.05) continue;
          clean.push(poly[k], poly[k + 1]);
        }
        if (clean.length >= 6) emit(clean);
      }
  }
  return out;
}

// -------------------------------------------------------------------------- the graph

export interface StreetGraph {
  /** Flat [x, y, ...]. */
  xy: number[];
  /** Flat node pairs, one per street. */
  edges: number[];
  /** Per block: ring of node ids (open). */
  faces: number[][];
  degree: Uint8Array;
}

/** Weld the vertices of block rings into one street graph (edges shared by two blocks count once). */
export function graphFromBlocks(rings: Poly[]): StreetGraph {
  const xy: number[] = [];
  const ids = new Map<number, number>();
  const node = (x: number, y: number): number => {
    const key = (Math.round(x * 50) + 4_000_000) * 8_388_608 + (Math.round(y * 50) + 4_000_000);
    let id = ids.get(key);
    if (id === undefined) { id = xy.length / 2; ids.set(key, id); xy.push(x, y); }
    return id;
  };
  const seen = new Set<number>();
  const edges: number[] = [];
  const faces: number[][] = [];
  for (const p of rings) {
    const f: number[] = [];
    for (let k = 0; k < p.length; k += 2) {
      const id = node(p[k], p[k + 1]);
      if (f.length === 0 || f[f.length - 1] !== id) f.push(id);
    }
    while (f.length > 1 && f[0] === f[f.length - 1]) f.pop();
    if (f.length < 3) continue;
    faces.push(f);
    for (let k = 0; k < f.length; k++) {
      const a = f[k], b = f[(k + 1) % f.length];
      const lo = Math.min(a, b), hi = Math.max(a, b);
      const key = lo * 67_108_864 + hi;
      if (seen.has(key)) continue;
      seen.add(key);
      edges.push(lo, hi);
    }
  }
  const degree = new Uint8Array(xy.length / 2);
  for (let e = 0; e < edges.length; e++) degree[edges[e]]++;
  return { xy, edges, faces, degree };
}

interface Csr { offsets: Uint32Array; targets: Uint32Array; lengths: Float32Array }

function csr(g: StreetGraph): Csr {
  const n = g.xy.length / 2;
  const offsets = new Uint32Array(n + 1);
  for (let e = 0; e < g.edges.length; e++) offsets[g.edges[e] + 1]++;
  for (let i = 0; i < n; i++) offsets[i + 1] += offsets[i];
  const fill = offsets.slice(0, n);
  const targets = new Uint32Array(g.edges.length), lengths = new Float32Array(g.edges.length);
  for (let e = 0; e < g.edges.length; e += 2) {
    const a = g.edges[e], b = g.edges[e + 1];
    const l = Math.hypot(g.xy[a * 2] - g.xy[b * 2], g.xy[a * 2 + 1] - g.xy[b * 2 + 1]);
    targets[fill[a]] = b; lengths[fill[a]++] = l;
    targets[fill[b]] = a; lengths[fill[b]++] = l;
  }
  return { offsets, targets, lengths };
}

/** Number of separate street networks (connected components). */
export function components(g: StreetGraph): number {
  const n = g.xy.length / 2;
  const { offsets, targets } = csr(g);
  const seen = new Uint8Array(n);
  let count = 0;
  const stack: number[] = [];
  for (let s = 0; s < n; s++) {
    if (seen[s]) continue;
    count++;
    seen[s] = 1;
    stack.push(s);
    while (stack.length) {
      const u = stack.pop()!;
      for (let k = offsets[u]; k < offsets[u + 1]; k++) if (!seen[targets[k]]) { seen[targets[k]] = 1; stack.push(targets[k]); }
    }
  }
  return count;
}

/**
 * Mean over the sources of (street distance / straight-line distance) to the intersections
 * between `rMin` and `rMax` meters away: the walking detour of the network.
 */
export function measureDetour(g: StreetGraph, sources: number[], rMin = 300, rMax = 1500): number {
  const n = g.xy.length / 2;
  const { offsets, targets, lengths } = csr(g);
  const dist = new Float32Array(n);
  let sum = 0, count = 0;
  for (const src of sources) {
    dist.fill(Infinity);
    dist[src] = 0;
    const heap = new Heap();
    heap.push(src, 0);
    const sx = g.xy[src * 2], sy = g.xy[src * 2 + 1];
    while (heap.size) {
      const [u, du] = heap.pop();
      if (du > dist[u]) continue;
      if (du > rMax * 2.2) break;
      const e = Math.hypot(g.xy[u * 2] - sx, g.xy[u * 2 + 1] - sy);
      if (e >= rMin && e <= rMax) { sum += du / e; count++; }
      for (let k = offsets[u]; k < offsets[u + 1]; k++) {
        const v = targets[k], dv = Math.fround(du + lengths[k]);
        if (dv < dist[v]) { dist[v] = dv; heap.push(v, dv); }
      }
    }
  }
  return count ? sum / count : 1;
}

// -------------------------------------------------------------------------- sample patch

export interface PatternProfile {
  /** Street length per square meter of block (m/m2): a 100 m square grid is 0.02. */
  density: number;
  /** Walking detour of the pattern. */
  detour: number;
  /** Share of intersections with three streets, and with four. */
  threeWay: number;
  fourWay: number;
  /** Intersections per km2. */
  intersectionsPerKm2: number;
  blockHa: number;
}

const profiles = new Map<string, PatternProfile>();
const PATCH = 4000;

/** A pattern measured on a 4 x 4 km sample patch (cached): its street density, detour and intersection mix. */
export function patternProfile(pattern: StreetPattern, irregularity = 0.6, blockHa = 1): PatternProfile {
  // Terrain-following is a warped square lattice, and superblocks are one with closed interiors: both measure as the lattice.
  const base: StreetPattern = pattern === 'terrain' || pattern === 'superblock' ? 'rotated' : pattern;
  const scale = Math.sqrt(Math.max(0.1, blockHa));
  const key = `${base}|${base === 'voronoi' ? irregularity.toFixed(2) : '0'}|${scale.toFixed(3)}`;
  const hit = profiles.get(key);
  if (hit) return hit;
  const rings = tessellate(base, { x0: 0, y0: 0, x1: PATCH, y1: PATCH }, 0, irregularity,
    (x, y) => x >= 0 && y >= 0 && x <= PATCH && y <= PATCH, { scale });
  const g = graphFromBlocks(rings);
  // Density and intersections from the central blocks, where every edge has a block on both sides.
  let per = 0, area = 0, inner = 0;
  const lo = PATCH * 0.25, hi = PATCH * 0.75;
  for (const ring of rings) {
    const ac = areaCentroid(ring);
    if (ac.cx < lo || ac.cx >= hi || ac.cy < lo || ac.cy >= hi) continue;
    for (let k = 0; k < ring.length; k += 2) {
      const j = (k + 2) % ring.length;
      per += Math.hypot(ring[j] - ring[k], ring[j + 1] - ring[k + 1]);
    }
    area += Math.abs(ac.a);
    inner++;
  }
  let nodes = 0, three = 0, four = 0;
  for (let i = 0; i < g.degree.length; i++) {
    const x = g.xy[i * 2], y = g.xy[i * 2 + 1];
    if (x < lo || x >= hi || y < lo || y >= hi || g.degree[i] < 3) continue;
    nodes++;
    if (g.degree[i] === 3) three++; else if (g.degree[i] === 4) four++;
  }
  // Sources near the middle of the patch, spread out.
  const mid: number[] = [];
  for (let i = 0; i < g.degree.length; i++)
    if (Math.hypot(g.xy[i * 2] - PATCH / 2, g.xy[i * 2 + 1] - PATCH / 2) < 250) mid.push(i);
  const sources: number[] = [];
  const stride = Math.max(1, Math.floor(mid.length / 12));
  for (let k = 0; k < mid.length && sources.length < 12; k += stride) sources.push(mid[k]);
  const out: PatternProfile = {
    density: area ? per / 2 / area : 0.02,
    detour: measureDetour(g, sources),
    threeWay: nodes ? three / nodes : 0,
    fourWay: nodes ? four / nodes : 0,
    intersectionsPerKm2: area ? (nodes / area) * 1e6 : 0,
    blockHa: inner ? area / inner / 10_000 : 1,
  };
  profiles.set(key, out);
  return out;
}

// -------------------------------------------------------------------------- the network of a city

/** Mean (4x angle) bearing of a walking graph's segments, in radians (-pi/4, pi/4]: where its grid points. */
export function prevailingBearing(xy: Float32Array, offsets: Uint32Array, targets: Uint32Array): number {
  let sc = 0, ss = 0, total = 0;
  const n = offsets.length - 1;
  for (let u = 0; u < n; u++)
    for (let k = offsets[u]; k < offsets[u + 1]; k++) {
      const v = targets[k];
      if (v <= u) continue;
      const dx = xy[v * 2] - xy[u * 2], dy = xy[v * 2 + 1] - xy[u * 2 + 1];
      const l = Math.hypot(dx, dy);
      if (l < 20) continue; // short links bend; long ones follow the grid
      const a = Math.atan2(dy, dx) * 4;
      sc += Math.cos(a) * l; ss += Math.sin(a) * l; total += l;
    }
  if (total <= 0 || Math.hypot(sc, ss) / total < 0.08) return 0;
  return Math.atan2(ss, sc) / 4;
}

export interface NetworkOptions {
  /** Block size in hectares (default 1). */
  blockHa?: number;
  /** Superblock arterial spacing, meters. */
  arterial?: number;
  /** Elevation field for the terrain-following pattern. */
  terrain?: TerrainField;
}

/** Spread-out source nodes (intersections) for measuring a graph. */
function sampleSources(g: StreetGraph, want = 24): number[] {
  const nodes: number[] = [];
  for (let i = 0; i < g.degree.length; i++) if (g.degree[i] >= 3) nodes.push(i);
  const stride = Math.max(1, Math.floor(nodes.length / want));
  const out: number[] = [];
  for (let k = Math.floor(stride / 2); k < nodes.length && out.length < want; k += stride) out.push(nodes[k]);
  return out;
}

/** A graph without the segments flagged in `drop` (one flag per segment). */
function withoutEdges(g: StreetGraph, drop: Uint8Array): StreetGraph {
  const edges: number[] = [];
  for (let e = 0; e < g.edges.length; e += 2) if (!drop[e / 2]) edges.push(g.edges[e], g.edges[e + 1]);
  const degree = new Uint8Array(g.degree.length);
  for (const v of edges) degree[v]++;
  return { xy: g.xy, edges, faces: [], degree };
}

/**
 * Superblocks: the lattice is cut into groups of m x m blocks. Group borders are arterials and
 * carry the through traffic; every local street inside a group is closed to it (open to residents,
 * walking and biking). Streets cut along the built-area edge count as perimeter roads (arterials).
 */
export function classifySuperblocks(g: StreetGraph, bearing: number, B: number, m: number): { arterial: Uint8Array; closed: Uint8Array } {
  const ne = g.edges.length / 2;
  const arterial = new Uint8Array(ne), closed = new Uint8Array(ne);
  const c = Math.cos(bearing), s = Math.sin(bearing);
  for (let e = 0; e < ne; e++) {
    const a = g.edges[e * 2], b = g.edges[e * 2 + 1];
    const mx = (g.xy[a * 2] + g.xy[b * 2]) / 2, my = (g.xy[a * 2 + 1] + g.xy[b * 2 + 1]) / 2;
    const dx = g.xy[b * 2] - g.xy[a * 2], dy = g.xy[b * 2 + 1] - g.xy[a * 2 + 1];
    const u = (mx * c + my * s) / B, v = (-mx * s + my * c) / B;
    const vertical = Math.abs(dx * c + dy * s) < Math.abs(-dx * s + dy * c); // along the lattice's v axis, on a line of constant u
    const line = vertical ? u : v;
    const li = Math.round(line);
    if (Math.abs(line - li) > 0.05 || (((li % m) + m) % m) === 0) arterial[e] = 1;
    else closed[e] = 1;
  }
  return { arterial, closed };
}

/**
 * The street network for the built cells: blocks (faces of the street graph) clipped to the
 * built area, the streets around them, and how the pattern performs on the city itself.
 */
export function buildNetwork(
  pattern: StreetPattern, bearing: number, irregularity: number,
  nx: number, ny: number, cellSize: number, built: (cell: number) => boolean, opts: NetworkOptions = {},
): { network: StreetNetwork; stats: StreetStats; graph: StreetGraph; density: number } {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (let i = 0; i < nx * ny; i++) {
    if (!built(i)) continue;
    const x = (i % nx) * cellSize, y = ((i / nx) | 0) * cellSize;
    x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x + cellSize); y1 = Math.max(y1, y + cellSize);
  }
  const cellOf = (x: number, y: number) => {
    const col = Math.floor(x / cellSize), row = Math.floor(y / cellSize);
    return col < 0 || row < 0 || col >= nx || row >= ny ? -1 : row * nx + col;
  };
  const isBuilt = (col: number, row: number) => col >= 0 && row >= 0 && col < nx && row < ny && built(row * nx + col);
  const blockHa = opts.blockHa ?? 1;
  const scale = Math.sqrt(Math.max(0.1, blockHa));
  // Keep the part of a block that lies on built cells: the largest rectangle of built cells over
  // the block's extent, cut out of the block. A block that loses most of its area is dropped.
  const clip = (ring: Poly): Poly | null => {
    let mnx = Infinity, mny = Infinity, mxx = -Infinity, mxy = -Infinity;
    for (let k = 0; k < ring.length; k += 2) {
      mnx = Math.min(mnx, ring[k]); mxx = Math.max(mxx, ring[k]); mny = Math.min(mny, ring[k + 1]); mxy = Math.max(mxy, ring[k + 1]);
    }
    let a = Math.floor(mnx / cellSize), b = Math.floor((mxx - 1e-6) / cellSize), c = Math.floor(mny / cellSize), d = Math.floor((mxy - 1e-6) / cellSize);
    const unbuiltIn = (ca: number, cb: number, ra: number, rb: number) => {
      let n = 0;
      for (let r = ra; r <= rb; r++) for (let q = ca; q <= cb; q++) if (!isBuilt(q, r)) n++;
      return n;
    };
    const total = unbuiltIn(a, b, c, d);
    if (total === (b - a + 1) * (d - c + 1)) return null; // nothing built under it
    if (total === 0) return ring;
    while (a <= b && c <= d && unbuiltIn(a, b, c, d) > 0) {
      // Trim the edge line with the largest share of unbuilt cells.
      const lines = [
        [unbuiltIn(a, a, c, d) / (d - c + 1), 0], [unbuiltIn(b, b, c, d) / (d - c + 1), 1],
        [unbuiltIn(a, b, c, c) / (b - a + 1), 2], [unbuiltIn(a, b, d, d) / (b - a + 1), 3],
      ];
      lines.sort((p, q) => q[0] - p[0]);
      const w = lines[0][1];
      if (w === 0) a++; else if (w === 1) b--; else if (w === 2) c++; else d--;
    }
    if (a > b || c > d) return null;
    const out = clipRect(ring, a * cellSize, c * cellSize, (b + 1) * cellSize, (d + 1) * cellSize);
    if (out.length < 6) return null;
    const keepArea = areaCentroid(out).a, full = areaCentroid(ring).a;
    return full > 0 && keepArea / full >= 0.3 ? out : null;
  };
  // A block is worth computing where a built cell lies within a block's reach of its center.
  const near = (x: number, y: number) => {
    const col = Math.floor(x / cellSize), row = Math.floor(y / cellSize);
    const r = Math.ceil((100 * scale) / cellSize);
    for (let dr = -r; dr <= r; dr++) for (let dc = -r; dc <= r; dc++) if (isBuilt(col + dc, row + dr)) return true;
    return false;
  };
  // The terrain mesh matters within a few blocks of built land.
  const grow = Math.ceil((3 * 100 * scale) / cellSize);
  const mask = new Uint8Array(nx * ny);
  if (pattern === 'terrain' && x0 <= x1)
    for (let i = 0; i < nx * ny; i++) {
      if (!built(i)) continue;
      const col = i % nx, row = (i / nx) | 0;
      for (let r = Math.max(0, row - grow); r <= Math.min(ny - 1, row + grow); r++)
        for (let q = Math.max(0, col - grow); q <= Math.min(nx - 1, col + grow); q++) mask[r * nx + q] = 1;
    }
  const reach = (x: number, y: number) => {
    const col = Math.floor(x / cellSize), row = Math.floor(y / cellSize);
    return col >= 0 && row >= 0 && col < nx && row < ny && mask[row * nx + col] === 1;
  };
  const rings = x0 > x1 ? [] : tessellate(pattern, { x0, y0, x1, y1 }, bearing, irregularity, near, { scale, terrain: opts.terrain, clip, reach });
  const g = graphFromBlocks(rings);
  const blocks: StreetNetwork['blocks'] = [];
  let area = 0;
  g.faces.forEach((f) => {
    const ring: number[] = [];
    for (const id of f) ring.push(g.xy[id * 2], g.xy[id * 2 + 1]);
    ring.push(ring[0], ring[1]);
    const ac = areaCentroid(ring.slice(0, -2));
    area += Math.abs(ac.a);
    blocks.push({ ring, cell: cellOf(ac.cx, ac.cy) });
  });
  let nodes = 0, three = 0, four = 0;
  for (let i = 0; i < g.degree.length; i++) {
    if (g.degree[i] < 3) continue;
    nodes++;
    if (g.degree[i] === 3) three++; else if (g.degree[i] === 4) four++;
  }
  let length = 0;
  for (let e = 0; e < g.edges.length; e += 2)
    length += Math.hypot(g.xy[g.edges[e] * 2] - g.xy[g.edges[e + 1] * 2], g.xy[g.edges[e] * 2 + 1] - g.xy[g.edges[e + 1] * 2 + 1]);
  const prof = patternProfile(pattern, irregularity, blockHa);
  const sources = sampleSources(g);
  const cityDetour = sources.length >= 4 ? measureDetour(g, sources) : prof.detour;
  const network: StreetNetwork = { nodes: Float32Array.from(g.xy), edges: Uint32Array.from(g.edges), blocks };
  let builtArea = 0;
  for (let i = 0; i < nx * ny; i++) if (built(i)) builtArea += cellSize * cellSize;
  const stats: StreetStats = {
    pattern,
    intersectionsPerKm2: builtArea ? (nodes / builtArea) * 1e6 : 0,
    threeWay: nodes ? three / nodes : 0, fourWay: nodes ? four / nodes : 0,
    detour: prof.detour, blockHa: blocks.length ? area / blocks.length / 10_000 : 0, streetShare: 0,
    cityDetour, cityStreetShare: 0,
  };
  if (pattern === 'superblock') {
    const B = SQUARE_BLOCK * scale;
    const m = Math.max(2, Math.round((opts.arterial ?? 600) / B));
    const { arterial, closed } = classifySuperblocks(g, bearing, B, m);
    network.arterial = arterial;
    network.closed = closed;
    let open = 0;
    for (let e = 0; e < closed.length; e++) if (!closed[e]) open++;
    stats.throughShare = closed.length ? open / closed.length : 1;
    // Cars use the arterials only: measured between arterial intersections.
    const carG = withoutEdges(g, closed);
    const carSources = sampleSources(carG);
    stats.carDetour = carSources.length >= 4 ? measureDetour(carG, carSources) : prof.detour;
  }
  return { network, graph: g, stats, density: builtArea ? length / builtArea : 0 };
}

/** The square pattern's stats, from the per-cell street edge bits (1 south, 2 west, 4 east, 8 north). */
export function squareStats(
  streets: ArrayLike<number>, nx: number, ny: number, cellSize: number, built: (cell: number) => boolean,
): { stats: StreetStats; density: number } {
  const H = new Uint8Array((nx + 1) * (ny + 1)), V = new Uint8Array((nx + 1) * (ny + 1)); // edges leaving each corner: east, north
  let cells = 0, merged = 0;
  for (let i = 0; i < nx * ny; i++) {
    if (!built(i)) continue;
    cells++;
    const col = i % nx, row = (i / nx) | 0, e = streets[i];
    const c = row * (nx + 1) + col;
    if (e & 1) H[c] = 1;
    if (e & 8) H[c + nx + 1] = 1;
    if (e & 2) V[c] = 1;
    if (e & 4) V[c + 1] = 1;
    if (!(e & 2) && col > 0 && built(i - 1)) merged++; // a 200 m block spans two cells
  }
  let nodes = 0, three = 0, four = 0;
  for (let r = 0; r <= ny; r++)
    for (let q = 0; q <= nx; q++) {
      const c = r * (nx + 1) + q;
      const deg = H[c] + V[c] + (q > 0 ? H[c - 1] : 0) + (r > 0 ? V[c - nx - 1] : 0);
      if (deg < 3) continue;
      nodes++;
      if (deg === 3) three++; else if (deg === 4) four++;
    }
  // The street graph itself, for measuring directness on this city.
  const ids = new Map<number, number>();
  const xy: number[] = [], edges: number[] = [];
  const nodeAt = (c: number) => {
    let id = ids.get(c);
    if (id === undefined) { id = xy.length / 2; ids.set(c, id); xy.push((c % (nx + 1)) * cellSize, Math.floor(c / (nx + 1)) * cellSize); }
    return id;
  };
  for (let c = 0; c < H.length; c++) {
    if (H[c]) edges.push(nodeAt(c), nodeAt(c + 1));
    if (V[c]) edges.push(nodeAt(c), nodeAt(c + nx + 1));
  }
  const degree = new Uint8Array(xy.length / 2);
  for (const v of edges) degree[v]++;
  const g: StreetGraph = { xy, edges, faces: [], degree };
  const sources = sampleSources(g);
  const prof = patternProfile('square');
  const area = cells * cellSize * cellSize;
  return {
    density: area ? (edges.length / 2) * cellSize / area : 0,
    stats: {
      pattern: 'square',
      intersectionsPerKm2: cells ? nodes / (area / 1e6) : 0,
      threeWay: nodes ? three / nodes : 0, fourWay: nodes ? four / nodes : 0,
      detour: prof.detour,
      blockHa: cells ? area / (cells - merged) / 10_000 : 0, streetShare: 0,
      cityDetour: sources.length >= 4 ? measureDetour(g, sources) : prof.detour, cityStreetShare: 0,
    },
  };
}
