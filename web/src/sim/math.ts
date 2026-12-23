/** Small functions the whole model uses. */

/** `v` held between 0 and 1. */
export const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v);

/** A smooth step from 0 at `a` to 1 at `b`. */
export const smooth = (a: number, b: number, v: number) => {
  const t = clamp01((v - a) / (b - a || 1e-6));
  return t * t * (3 - 2 * t);
};

/** Meters from each cell center to the nearest source cell (two-pass chamfer over the 8-neighbor grid). */
export function nearestDistance(source: Uint8Array, nx: number, ny: number, size: number): Float32Array {
  const dist = new Float32Array(nx * ny).fill(1e9);
  for (let i = 0; i < dist.length; i++) if (source[i]) dist[i] = 0;
  const a = size, b = size * Math.SQRT2;
  for (let y = 0; y < ny; y++)
    for (let x = 0; x < nx; x++) {
      const i = y * nx + x;
      let v = dist[i];
      if (x > 0) v = Math.min(v, dist[i - 1] + a);
      if (y > 0) {
        v = Math.min(v, dist[i - nx] + a);
        if (x > 0) v = Math.min(v, dist[i - nx - 1] + b);
        if (x < nx - 1) v = Math.min(v, dist[i - nx + 1] + b);
      }
      dist[i] = v;
    }
  for (let y = ny - 1; y >= 0; y--)
    for (let x = nx - 1; x >= 0; x--) {
      const i = y * nx + x;
      let v = dist[i];
      if (x < nx - 1) v = Math.min(v, dist[i + 1] + a);
      if (y < ny - 1) {
        v = Math.min(v, dist[i + nx] + a);
        if (x < nx - 1) v = Math.min(v, dist[i + nx + 1] + b);
        if (x > 0) v = Math.min(v, dist[i + nx - 1] + b);
      }
      dist[i] = v;
    }
  return dist;
}

/** Gini coefficient: 0 when every value is the same, toward 1 when one holds everything. Zeros count: a place with nothing is part of the spread. */
export function gini(values: ArrayLike<number>): number {
  const v = Float64Array.from(values).sort(), n = v.length;
  let ranked = 0, sum = 0;
  for (let i = 0; i < n; i++) { ranked += (i + 1) * v[i]; sum += v[i]; }
  return n > 1 && sum > 0 ? Math.max(0, (2 * ranked) / (n * sum) - (n + 1) / n) : 0;
}
