/**
 * Street patterns beyond the square grid (issue #49), as pure geometry in local meters.
 *
 * A pattern is a tessellation of the plane into blocks: rotated squares, hexagons,
 * equilateral triangles, or Voronoi cells around jittered points. Streets run on the block
 * edges (the street graph's edges), and every block is a face of that graph. Blocks whose
 * center lies in a built model cell are kept, so the blocks tile the built area without
 * gaps or overlaps (a block is never cut by the edge of the built area). Each pattern is
 * also measured once on a sample patch: its street length per hectare (so each cell's
 * street share) and its walking detour (network distance over straight-line distance).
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

/** Block rings of a pattern over `bounds`, kept where `keep(cx, cy)` is true for the block's center. */
export function tessellate(
  pattern: StreetPattern, bounds: Bounds, bearing: number, irregularity: number, keep: (x: number, y: number) => boolean,
): Poly[] {
  const out: Poly[] = [];
  const th = pattern === 'square' || pattern === 'voronoi' ? 0 : bearing;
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
    const ac = areaCentroid(p);
    if (ac.a === 0 || !keep(ac.cx, ac.cy)) return;
    if (ac.a < 0) { // counterclockwise
      const m = p.length / 2;
      const r: Poly = new Array(p.length);
      for (let i = 0; i < m; i++) { r[i * 2] = p[(m - 1 - i) * 2]; r[i * 2 + 1] = p[(m - 1 - i) * 2 + 1]; }
      out.push(r);
    } else out.push(p);
  };

  if (pattern === 'square' || pattern === 'rotated') {
    const B = SQUARE_BLOCK;
    for (let j = Math.floor(v0 / B) - 1; j <= Math.ceil(v1 / B); j++)
      for (let i = Math.floor(u0 / B) - 1; i <= Math.ceil(u1 / B); i++)
        emit([i * B, j * B, (i + 1) * B, j * B, (i + 1) * B, (j + 1) * B, i * B, (j + 1) * B]);
  } else if (pattern === 'hex') {
    const sd = HEX_SIDE, w = SQRT3 * sd, rowH = 1.5 * sd;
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
    const L = TRIANGLE_SIDE, h = (L * SQRT3) / 2;
    for (let r = Math.floor(v0 / h) - 1; r <= Math.ceil(v1 / h) + 1; r++) {
      const off = (r * L) / 2;
      for (let q = Math.floor((u0 - off) / L) - 1; q <= Math.ceil((u1 - off) / L) + 1; q++) {
        const ax = q * L + off, bx = ax + L, cx = ax + L / 2, dx = ax + 1.5 * L;
        emit([ax, r * h, bx, r * h, cx, (r + 1) * h]);
        emit([bx, r * h, dx, (r + 1) * h, cx, (r + 1) * h]);
      }
    }
  } else {
    const S = VORONOI_SPACING, jit = 0.45 * Math.max(0, Math.min(1, irregularity));
    const siteX = (i: number, j: number) => (i + 0.5 + (hash01(i, j, 1) * 2 - 1) * jit) * S;
    const siteY = (i: number, j: number) => (j + 0.5 + (hash01(i, j, 2) * 2 - 1) * jit) * S;
    const R = 3;
    const nb: { d: number; di: number; dj: number }[] = [];
    for (let dj = -R; dj <= R; dj++) for (let di = -R; di <= R; di++) if (di || dj) nb.push({ d: di * di + dj * dj, di, dj });
    nb.sort((a, b) => a.d - b.d);
    for (let j = Math.floor(v0 / S) - 1; j <= Math.ceil(v1 / S); j++)
      for (let i = Math.floor(u0 / S) - 1; i <= Math.ceil(u1 / S); i++) {
        const px = siteX(i, j), py = siteY(i, j);
        if (!keep(px, py)) continue; // the site stands in for the block's center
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
export function patternProfile(pattern: StreetPattern, irregularity = 0.6): PatternProfile {
  const key = `${pattern}|${pattern === 'voronoi' ? irregularity.toFixed(2) : '0'}`;
  const hit = profiles.get(key);
  if (hit) return hit;
  const rings = tessellate(pattern, { x0: 0, y0: 0, x1: PATCH, y1: PATCH }, 0, irregularity,
    (x, y) => x >= 0 && y >= 0 && x <= PATCH && y <= PATCH);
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

/**
 * The street network for the built cells: blocks (faces of the street graph) whose center lies
 * in a built cell, the streets around them, and how the pattern performs.
 */
export function buildNetwork(
  pattern: StreetPattern, bearing: number, irregularity: number,
  nx: number, ny: number, cellSize: number, built: (cell: number) => boolean,
): { network: StreetNetwork; stats: StreetStats; graph: StreetGraph } {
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
  const rings = x0 > x1 ? [] : tessellate(pattern, { x0, y0, x1, y1 }, bearing, irregularity, (x, y) => {
    const c = cellOf(x, y);
    return c >= 0 && built(c);
  });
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
  const prof = patternProfile(pattern, irregularity);
  return {
    network: { nodes: Float32Array.from(g.xy), edges: Uint32Array.from(g.edges), blocks },
    graph: g,
    stats: {
      pattern,
      intersectionsPerKm2: area ? (nodes / area) * 1e6 : 0,
      threeWay: nodes ? three / nodes : 0, fourWay: nodes ? four / nodes : 0,
      detour: prof.detour, blockHa: blocks.length ? area / blocks.length / 10_000 : 0, streetShare: 0,
    },
  };
}

/** The square pattern's stats, from the per-cell street edge bits (1 south, 2 west, 4 east, 8 north). */
export function squareStats(streets: ArrayLike<number>, nx: number, ny: number, cellSize: number, built: (cell: number) => boolean): StreetStats {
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
  return {
    pattern: 'square',
    intersectionsPerKm2: cells ? nodes / ((cells * cellSize * cellSize) / 1e6) : 0,
    threeWay: nodes ? three / nodes : 0, fourWay: nodes ? four / nodes : 0,
    detour: patternProfile('square').detour,
    blockHa: cells ? (cells * cellSize * cellSize) / (cells - merged) / 10_000 : 0, streetShare: 0,
  };
}
