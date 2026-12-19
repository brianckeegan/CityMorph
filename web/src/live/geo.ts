/**
 * Map projection and plane geometry for the in-browser city builder: WGS84 to UTM (Kruger series),
 * and small polygon helpers. Local coordinates are meters east and north of the extent's south-west corner.
 */

const A = 6378137;
const F = 1 / 298.257223563;
const K0 = 0.9996;
const N = F / (2 - F);
const A_HAT = (A / (1 + N)) * (1 + (N * N) / 4 + (N ** 4) / 64);
const ALPHA = [
  N / 2 - (2 / 3) * N * N + (5 / 16) * N ** 3 + (41 / 180) * N ** 4,
  (13 / 48) * N * N - (3 / 5) * N ** 3 + (557 / 1440) * N ** 4,
  (61 / 240) * N ** 3 - (103 / 140) * N ** 4,
  (49561 / 161280) * N ** 4,
];
const BETA = [
  N / 2 - (2 / 3) * N * N + (37 / 96) * N ** 3 - (1 / 360) * N ** 4,
  (1 / 48) * N * N + (1 / 15) * N ** 3 - (437 / 1440) * N ** 4,
  (17 / 480) * N ** 3 - (37 / 840) * N ** 4,
  (4397 / 161280) * N ** 4,
];
const E = Math.sqrt(F * (2 - F));

export interface Utm {
  zone: number;
  north: boolean;
}

export function utmZone(lon: number, lat: number): Utm {
  return { zone: Math.min(60, Math.max(1, Math.floor((lon + 180) / 6) + 1)), north: lat >= 0 };
}

export function epsgOf(u: Utm): string {
  return `EPSG:${(u.north ? 32600 : 32700) + u.zone}`;
}

/** Longitude/latitude (degrees) to UTM easting/northing (m). */
export function toUtm(lon: number, lat: number, u: Utm): [number, number] {
  const lon0 = ((u.zone - 1) * 6 - 180 + 3) * (Math.PI / 180);
  const phi = lat * (Math.PI / 180);
  const dl = lon * (Math.PI / 180) - lon0;
  const t = Math.sinh(Math.atanh(Math.sin(phi)) - E * Math.atanh(E * Math.sin(phi)));
  const xi = Math.atan2(t, Math.cos(dl));
  const eta = Math.atanh(Math.sin(dl) / Math.sqrt(1 + t * t));
  let x = eta, y = xi;
  for (let j = 1; j <= 4; j++) {
    x += ALPHA[j - 1] * Math.cos(2 * j * xi) * Math.sinh(2 * j * eta);
    y += ALPHA[j - 1] * Math.sin(2 * j * xi) * Math.cosh(2 * j * eta);
  }
  return [500000 + K0 * A_HAT * x, (u.north ? 0 : 10000000) + K0 * A_HAT * y];
}

/** UTM easting/northing (m) to longitude/latitude (degrees). */
export function fromUtm(e: number, n: number, u: Utm): [number, number] {
  const lon0 = ((u.zone - 1) * 6 - 180 + 3) * (Math.PI / 180);
  const xi = ((n - (u.north ? 0 : 10000000)) / (K0 * A_HAT));
  const eta = (e - 500000) / (K0 * A_HAT);
  let xp = xi, ep = eta;
  for (let j = 1; j <= 4; j++) {
    xp -= BETA[j - 1] * Math.sin(2 * j * xi) * Math.cosh(2 * j * eta);
    ep -= BETA[j - 1] * Math.cos(2 * j * xi) * Math.sinh(2 * j * eta);
  }
  const chi = Math.asin(Math.sin(xp) / Math.cosh(ep));
  // Conformal latitude to geodetic latitude by fixed-point iteration.
  let phi = chi;
  for (let k = 0; k < 6; k++) {
    phi = Math.asin(Math.tanh(Math.atanh(Math.sin(chi)) + E * Math.atanh(E * Math.sin(phi))));
  }
  const lon = lon0 + Math.atan2(Math.sinh(ep), Math.cos(xp));
  return [lon * (180 / Math.PI), phi * (180 / Math.PI)];
}

/** The study area: a projection plus a rectangle snapped to the model's cell size. */
export interface Frame {
  utm: Utm;
  /** xmin, ymin, xmax, ymax in UTM meters. */
  extent: [number, number, number, number];
  cell: number;
}

export function makeFrame(boundaryLonLat: number[][][][], cell: number, margin: number): Frame {
  let lon = 0, lat = 0, n = 0;
  for (const poly of boundaryLonLat) for (const [x, y] of poly[0]) { lon += x; lat += y; n++; }
  const utm = utmZone(lon / n, lat / n);
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const poly of boundaryLonLat)
    for (const ring of poly)
      for (const [lo, la] of ring) {
        const [e, nn] = toUtm(lo, la, utm);
        x0 = Math.min(x0, e); x1 = Math.max(x1, e); y0 = Math.min(y0, nn); y1 = Math.max(y1, nn);
      }
  return {
    utm, cell,
    extent: [Math.floor((x0 - margin) / cell) * cell, Math.floor((y0 - margin) / cell) * cell,
      Math.ceil((x1 + margin) / cell) * cell, Math.ceil((y1 + margin) / cell) * cell],
  };
}

export function toLocal(f: Frame, lon: number, lat: number): [number, number] {
  const [e, n] = toUtm(lon, lat, f.utm);
  return [e - f.extent[0], n - f.extent[1]];
}

/** The frame's extent as a lon/lat box (west, south, east, north), padded for curvature. */
export function lonLatBox(f: Frame): [number, number, number, number] {
  const [x0, y0, x1, y1] = f.extent;
  const pts = [[x0, y0], [x1, y0], [x0, y1], [x1, y1], [(x0 + x1) / 2, y0], [(x0 + x1) / 2, y1]]
    .map(([e, n]) => fromUtm(e, n, f.utm));
  return [Math.min(...pts.map((p) => p[0])), Math.min(...pts.map((p) => p[1])),
    Math.max(...pts.map((p) => p[0])), Math.max(...pts.map((p) => p[1]))];
}

// ---- planar helpers (local meters) --------------------------------------------------------

/** Flat ring [x0, y0, x1, y1, ...]; closed or open. */
export type Ring = number[];

export function ringArea(r: Ring): number {
  let s = 0;
  const m = r.length / 2;
  for (let i = 0; i < m; i++) {
    const j = (i + 1) % m;
    s += r[i * 2] * r[j * 2 + 1] - r[j * 2] * r[i * 2 + 1];
  }
  return s / 2;
}

export function ringCentroid(r: Ring): [number, number] {
  const m = r.length / 2;
  let a = 0, cx = 0, cy = 0;
  for (let i = 0; i < m; i++) {
    const j = (i + 1) % m;
    const c = r[i * 2] * r[j * 2 + 1] - r[j * 2] * r[i * 2 + 1];
    a += c;
    cx += (r[i * 2] + r[j * 2]) * c;
    cy += (r[i * 2 + 1] + r[j * 2 + 1]) * c;
  }
  if (Math.abs(a) < 1e-9) {
    let sx = 0, sy = 0;
    for (let i = 0; i < m; i++) { sx += r[i * 2]; sy += r[i * 2 + 1]; }
    return [sx / m, sy / m];
  }
  return [cx / (3 * a), cy / (3 * a)];
}

export function pointInRing(x: number, y: number, r: Ring): boolean {
  let inside = false;
  const m = r.length / 2;
  for (let i = 0, j = m - 1; i < m; j = i++) {
    const xi = r[i * 2], yi = r[i * 2 + 1], xj = r[j * 2], yj = r[j * 2 + 1];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

export function ringBounds(r: Ring): [number, number, number, number] {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (let i = 0; i < r.length; i += 2) {
    x0 = Math.min(x0, r[i]); x1 = Math.max(x1, r[i]);
    y0 = Math.min(y0, r[i + 1]); y1 = Math.max(y1, r[i + 1]);
  }
  return [x0, y0, x1, y1];
}

/** Douglas-Peucker simplification of an open polyline (flat). */
export function simplifyLine(p: number[], tol: number): number[] {
  const n = p.length / 2;
  if (n <= 2) return p.slice();
  const keep = new Uint8Array(n);
  keep[0] = keep[n - 1] = 1;
  const stack: [number, number][] = [[0, n - 1]];
  while (stack.length) {
    const [a, b] = stack.pop()!;
    let best = -1, bd = tol;
    const ax = p[a * 2], ay = p[a * 2 + 1], bx = p[b * 2], by = p[b * 2 + 1];
    const dx = bx - ax, dy = by - ay, len2 = dx * dx + dy * dy;
    for (let i = a + 1; i < b; i++) {
      const px = p[i * 2], py = p[i * 2 + 1];
      let d: number;
      if (len2 === 0) d = Math.hypot(px - ax, py - ay);
      else {
        const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / len2));
        d = Math.hypot(px - ax - t * dx, py - ay - t * dy);
      }
      if (d > bd) { bd = d; best = i; }
    }
    if (best >= 0) { keep[best] = 1; stack.push([a, best], [best, b]); }
  }
  const out: number[] = [];
  for (let i = 0; i < n; i++) if (keep[i]) out.push(p[i * 2], p[i * 2 + 1]);
  return out;
}

/** Length (m) of a flat polyline. */
export function lineLength(p: number[]): number {
  let s = 0;
  for (let i = 2; i < p.length; i += 2) s += Math.hypot(p[i] - p[i - 2], p[i + 1] - p[i - 1]);
  return s;
}

export const round1 = (v: number) => Math.round(v * 10) / 10;
