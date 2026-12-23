/**
 * Fine-raster helpers (the in-browser twin of pipeline/citymorph_pipeline/raster.py): rasterize
 * polygons and lines, distance transforms, terrain derivatives, and aggregation to the model's
 * coarse cells. Every array is row-major with row 0 at the SOUTH edge, so no flip is needed.
 */
import type { Ring } from './geo';

export class Grid {
  readonly w: number;
  readonly h: number;
  readonly k: number;
  readonly nx: number;
  readonly ny: number;

  constructor(readonly extent: [number, number, number, number], readonly res: number, readonly cell: number) {
    this.w = Math.round((extent[2] - extent[0]) / res);
    this.h = Math.round((extent[3] - extent[1]) / res);
    this.k = Math.round(cell / res);
    this.nx = Math.floor(this.w / this.k);
    this.ny = Math.floor(this.h / this.k);
  }

  get size(): number {
    return this.w * this.h;
  }

  /** Index of the coarse cell holding local point (x, y), or -1 outside the grid. */
  cellOf(x: number, y: number): number {
    const c = Math.floor(x / this.cell), r = Math.floor(y / this.cell);
    return c < 0 || r < 0 || c >= this.nx || r >= this.ny ? -1 : r * this.nx + c;
  }

  /** Centers of the coarse cells in local meters. */
  cellCenter(i: number): [number, number] {
    return [((i % this.nx) + 0.5) * this.cell, (Math.floor(i / this.nx) + 0.5) * this.cell];
  }
}

/** Paint polygons (each an outer ring plus holes, even-odd) into `mask`. Rings are local meters. */
export function fillPolygons(g: Grid, polys: Ring[][], mask: Uint8Array = new Uint8Array(g.size), value = 1): Uint8Array {
  const xs: number[] = [];
  for (const rings of polys) {
    let y0 = Infinity, y1 = -Infinity;
    for (const r of rings) for (let i = 1; i < r.length; i += 2) { y0 = Math.min(y0, r[i]); y1 = Math.max(y1, r[i]); }
    const row0 = Math.max(0, Math.ceil(y0 / g.res - 0.5)), row1 = Math.min(g.h - 1, Math.floor(y1 / g.res - 0.5));
    for (let row = row0; row <= row1; row++) {
      const y = (row + 0.5) * g.res;
      xs.length = 0;
      for (const r of rings) {
        const m = r.length / 2;
        for (let i = 0, j = m - 1; i < m; j = i++) {
          const yi = r[i * 2 + 1], yj = r[j * 2 + 1];
          if (yi > y === yj > y) continue;
          xs.push(r[i * 2] + ((y - yi) / (yj - yi)) * (r[j * 2] - r[i * 2]));
        }
      }
      xs.sort((a, b) => a - b);
      for (let q = 0; q + 1 < xs.length; q += 2) {
        const c0 = Math.max(0, Math.ceil(xs[q] / g.res - 0.5)), c1 = Math.min(g.w - 1, Math.floor(xs[q + 1] / g.res - 0.5));
        for (let c = c0; c <= c1; c++) mask[row * g.w + c] = value;
      }
    }
  }
  return mask;
}

/** Paint every pixel whose center lies within `radius` of a polyline. */
export function strokeLines(g: Grid, lines: Ring[], radius: number, mask: Uint8Array = new Uint8Array(g.size), value = 1): Uint8Array {
  const r2 = radius * radius;
  for (const p of lines) {
    for (let s = 0; s + 3 < p.length; s += 2) {
      const ax = p[s], ay = p[s + 1], bx = p[s + 2], by = p[s + 3];
      const c0 = Math.max(0, Math.floor((Math.min(ax, bx) - radius) / g.res)), c1 = Math.min(g.w - 1, Math.ceil((Math.max(ax, bx) + radius) / g.res));
      const r0 = Math.max(0, Math.floor((Math.min(ay, by) - radius) / g.res)), r1 = Math.min(g.h - 1, Math.ceil((Math.max(ay, by) + radius) / g.res));
      const dx = bx - ax, dy = by - ay, len2 = dx * dx + dy * dy;
      for (let row = r0; row <= r1; row++) {
        const y = (row + 0.5) * g.res;
        for (let c = c0; c <= c1; c++) {
          const x = (c + 0.5) * g.res;
          const t = len2 === 0 ? 0 : Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / len2));
          const ex = x - ax - t * dx, ey = y - ay - t * dy;
          if (ex * ex + ey * ey <= r2) mask[row * g.w + c] = value;
        }
      }
    }
  }
  return mask;
}

/** Mark every square a line passes through (the pipeline's `all_touched`), however thin the line. */
export function touchLines(g: Grid, lines: Ring[], mask: Uint8Array = new Uint8Array(g.size)): Uint8Array {
  const mark = (c: number, r: number) => { if (c >= 0 && r >= 0 && c < g.w && r < g.h) mask[r * g.w + c] = 1; };
  for (const p of lines)
    for (let s = 0; s + 3 < p.length; s += 2) {
      const ax = p[s] / g.res, ay = p[s + 1] / g.res, dx = p[s + 2] / g.res - ax, dy = p[s + 3] / g.res - ay;
      // Where the segment crosses a grid line, in order; each stretch between two crossings lies in one square.
      const at = [0, 1];
      for (const [a, d] of [[ax, dx], [ay, dy]]) {
        if (d === 0) continue;
        for (let k = Math.ceil(Math.min(a, a + d)); k <= Math.max(a, a + d); k++) { const t = (k - a) / d; if (t > 0 && t < 1) at.push(t); }
      }
      at.sort((a, b) => a - b);
      for (let k = 0; k + 1 < at.length; k++) { const t = (at[k] + at[k + 1]) / 2; mark(Math.floor(ax + dx * t), Math.floor(ay + dy * t)); }
    }
  return mask;
}

export function orMasks(a: Uint8Array, b: Uint8Array): Uint8Array {
  const out = new Uint8Array(a.length);
  for (let i = 0; i < a.length; i++) out[i] = a[i] | b[i];
  return out;
}

const INF = 1e20;

/** Squared 1D distance transform (Felzenszwalb & Huttenlocher). */
function edt1d(f: Float64Array, n: number, d: Float64Array, v: Int32Array, z: Float64Array, arg?: Int32Array): void {
  let k = 0;
  v[0] = 0;
  z[0] = -INF;
  z[1] = INF;
  for (let q = 1; q < n; q++) {
    let s = (f[q] + q * q - (f[v[k]] + v[k] * v[k])) / (2 * q - 2 * v[k]);
    while (s <= z[k]) {
      k--;
      s = (f[q] + q * q - (f[v[k]] + v[k] * v[k])) / (2 * q - 2 * v[k]);
    }
    k++;
    v[k] = q;
    z[k] = s;
    z[k + 1] = INF;
  }
  k = 0;
  for (let q = 0; q < n; q++) {
    while (z[k + 1] < q) k++;
    d[q] = (q - v[k]) ** 2 + f[v[k]];
    if (arg) arg[q] = v[k];
  }
}

/** Euclidean distance (m) from each pixel to the nearest set pixel; 1e5 everywhere when none is set. */
export function distance(g: Grid, mask: Uint8Array): Float32Array {
  const out = new Float32Array(g.size);
  let any = false;
  for (let i = 0; i < mask.length && !any; i++) if (mask[i]) any = true;
  if (!any) return out.fill(1e5);
  const { w, h } = g;
  const grid = new Float64Array(w * h);
  for (let i = 0; i < grid.length; i++) grid[i] = mask[i] ? 0 : INF;
  const m = Math.max(w, h);
  const f = new Float64Array(m), d = new Float64Array(m), v = new Int32Array(m), z = new Float64Array(m + 1);
  for (let c = 0; c < w; c++) {
    for (let r = 0; r < h; r++) f[r] = grid[r * w + c];
    edt1d(f, h, d, v, z);
    for (let r = 0; r < h; r++) grid[r * w + c] = d[r];
  }
  for (let r = 0; r < h; r++) {
    for (let c = 0; c < w; c++) f[c] = grid[r * w + c];
    edt1d(f, w, d, v, z);
    for (let c = 0; c < w; c++) out[r * w + c] = Math.sqrt(d[c]) * g.res;
  }
  return out;
}

/**
 * Like `distance`, plus the index (row * w + col) of the nearest set pixel for every pixel, as
 * scipy's `distance_transform_edt(..., return_indices=True)`. Ties may resolve to a different but
 * equally near pixel. Returns null when no pixel is set.
 */
export function nearest(g: Grid, mask: Uint8Array): { dist: Float32Array; idx: Int32Array } | null {
  let any = false;
  for (let i = 0; i < mask.length && !any; i++) if (mask[i]) any = true;
  if (!any) return null;
  const { w, h } = g;
  const grid = new Float64Array(w * h), rowOf = new Int32Array(w * h);
  for (let i = 0; i < grid.length; i++) grid[i] = mask[i] ? 0 : INF;
  const m = Math.max(w, h);
  const f = new Float64Array(m), d = new Float64Array(m), v = new Int32Array(m), z = new Float64Array(m + 1), arg = new Int32Array(m);
  for (let c = 0; c < w; c++) {
    for (let r = 0; r < h; r++) f[r] = grid[r * w + c];
    edt1d(f, h, d, v, z, arg);
    for (let r = 0; r < h; r++) { grid[r * w + c] = d[r]; rowOf[r * w + c] = arg[r]; }
  }
  const dist = new Float32Array(w * h), idx = new Int32Array(w * h);
  for (let r = 0; r < h; r++) {
    for (let c = 0; c < w; c++) f[c] = grid[r * w + c];
    edt1d(f, w, d, v, z, arg);
    for (let c = 0; c < w; c++) {
      dist[r * w + c] = Math.sqrt(d[c]) * g.res;
      idx[r * w + c] = rowOf[r * w + arg[c]] * w + arg[c];
    }
  }
  return { dist, idx };
}

export type Agg = 'mean' | 'min' | 'max' | 'sum' | { q: number; lower?: boolean };

/** Aggregate a fine array to the coarse grid (row-major, row 0 = south). */
export function agg(g: Grid, a: ArrayLike<number>, how: Agg = 'mean'): Float32Array {
  const out = new Float32Array(g.nx * g.ny);
  const { k, w } = g;
  const buf = new Float32Array(k * k);
  for (let cy = 0; cy < g.ny; cy++) {
    for (let cx = 0; cx < g.nx; cx++) {
      let s = 0, lo = Infinity, hi = -Infinity, p = 0;
      for (let r = 0; r < k; r++) {
        const base = (cy * k + r) * w + cx * k;
        for (let c = 0; c < k; c++) {
          const v = a[base + c];
          s += v;
          if (v < lo) lo = v;
          if (v > hi) hi = v;
          buf[p++] = v;
        }
      }
      let val: number;
      if (how === 'mean') val = s / (k * k);
      else if (how === 'sum') val = s;
      else if (how === 'min') val = lo;
      else if (how === 'max') val = hi;
      else {
        buf.sort();
        const pos = (how.q / 100) * (k * k - 1);
        const i0 = Math.floor(pos);
        val = how.lower ? buf[i0] : buf[i0] + (buf[Math.min(i0 + 1, k * k - 1)] - buf[i0]) * (pos - i0);
      }
      out[cy * g.nx + cx] = val;
    }
  }
  return out;
}

// ---- terrain derivatives ---------------------------------------------------------------

/** Central-difference gradients (m per m) east and north. */
function gradients(dem: Float32Array, w: number, h: number, res: number): [Float32Array, Float32Array] {
  const gx = new Float32Array(w * h), gy = new Float32Array(w * h);
  for (let r = 0; r < h; r++) {
    const rn = Math.min(h - 1, r + 1), rs = Math.max(0, r - 1);
    for (let c = 0; c < w; c++) {
      const ce = Math.min(w - 1, c + 1), cw = Math.max(0, c - 1);
      gx[r * w + c] = (dem[r * w + ce] - dem[r * w + cw]) / ((ce - cw) * res);
      gy[r * w + c] = (dem[rn * w + c] - dem[rs * w + c]) / ((rn - rs) * res);
    }
  }
  return [gx, gy];
}

export function slopeDegrees(dem: Float32Array, w: number, h: number, res: number): Float32Array {
  const [gx, gy] = gradients(dem, w, h, res);
  const out = new Float32Array(w * h);
  for (let i = 0; i < out.length; i++) out[i] = (Math.atan(Math.hypot(gx[i], gy[i])) * 180) / Math.PI;
  return out;
}

/** Box mean over a (2*half+1)-wide window, with edge pixels repeated ('nearest'). */
export function boxMean(a: Float32Array, w: number, h: number, half: number): Float32Array {
  const tmp = new Float64Array(w * h), out = new Float32Array(w * h);
  const size = 2 * half + 1;
  for (let r = 0; r < h; r++) {
    let s = 0;
    for (let c = -half; c <= half; c++) s += a[r * w + Math.min(w - 1, Math.max(0, c))];
    for (let c = 0; c < w; c++) {
      tmp[r * w + c] = s / size;
      s += a[r * w + Math.min(w - 1, c + half + 1)] - a[r * w + Math.max(0, c - half)];
    }
  }
  for (let c = 0; c < w; c++) {
    let s = 0;
    for (let r = -half; r <= half; r++) s += tmp[Math.min(h - 1, Math.max(0, r)) * w + c];
    for (let r = 0; r < h; r++) {
      out[r * w + c] = s / size;
      s += tmp[Math.min(h - 1, r + half + 1) * w + c] - tmp[Math.max(0, r - half) * w + c];
    }
  }
  return out;
}

/** Elevation minus the mean of the surrounding square window (m): knolls positive, draws negative. */
export function topographicPosition(dem: Float32Array, w: number, h: number, res: number, radius: number): Float32Array {
  const half = Math.floor((2 * radius) / res / 2);
  const mean = boxMean(dem, w, h, half);
  const out = new Float32Array(w * h);
  for (let i = 0; i < out.length; i++) out[i] = dem[i] - mean[i];
  return out;
}

/** Shaded relief in 0..1, lit from the north-west by default. */
export function hillshade(dem: Float32Array, w: number, h: number, res: number, az = 315, alt = 45, z = 1.5): Float32Array {
  const [gx, gy] = gradients(dem, w, h, res);
  const out = new Float32Array(w * h);
  const A = (az * Math.PI) / 180, L = (alt * Math.PI) / 180;
  for (let i = 0; i < out.length; i++) {
    const dx = gx[i] * z, dy = gy[i] * z; // dy is d(elevation)/d(north)
    const slope = Math.PI / 2 - Math.atan(Math.hypot(dx, dy));
    const aspect = Math.atan2(-dx, -dy);
    const hs = Math.sin(L) * Math.sin(slope) + Math.cos(L) * Math.cos(slope) * Math.cos(A - aspect);
    out[i] = Math.min(1, Math.max(0, hs));
  }
  return out;
}
