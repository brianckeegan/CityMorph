/**
 * Outcome measures. "Qualitative" change is the spatial pattern, so every run is compared with a
 * reference run on the same city:
 *   zoneChange   share of cells (in the study domain) whose transect zone differs
 *   footprintJ   Jaccard distance of the developed footprint (zone T3 or above)
 *   denseJ       Jaccard distance of the dense footprint (T4 or above)
 *   popTV        total-variation distance of the resident map on 500 m blocks (share of residents
 *                in a different block), computed on distributions normalized to a total of 1
 *   popW1        sliced Wasserstein-1 (earth mover's) distance of the resident maps, meters
 *   newFloorTV   the same total-variation distance for new floor area ("what gets built, where")
 *   centroid     shift of the population-weighted centroid, meters
 *   centersJ     Jaccard distance of the chosen centers (by id)
 *   street       Jaccard distance of the street layouts on a 50 m raster (clean slate and growth only)
 */
import type { CellData, Metrics, SimResult } from '../../../web/src/types';
import type { TransitNetwork } from '../../../web/src/sim/transport';

export const METRIC_KEYS: (keyof Metrics)[] = [
  'population', 'homes', 'jobs', 'greenPerResident', 'nearGreenShare', 'walkShedShare', 'transitShare',
  'floodResidents', 'fireResidents', 'fireBufferedResidents', 'nuisanceResidents', 'noiseResidents',
  'imperviousShare', 'densityDuAc', 'developedHa', 'greenHa', 'transitSupportiveCenters', 'viewConflicts',
  'hilltopHomes', 'jobsPerHome', 'mitigatedResidents', 'quasiNewHomes', 'schoolHomes',
];

export const DIST_KEYS = ['zoneChange', 'footprintJ', 'denseJ', 'popTV', 'popW1', 'newFloorTV', 'centroid', 'centersJ', 'street'] as const;
export type DistKey = (typeof DIST_KEYS)[number];

const DIRS = [0, 30, 60, 90, 120, 150].map((a) => [Math.cos((a * Math.PI) / 180), Math.sin((a * Math.PI) / 180)]);

export interface Spatial {
  nx: number;
  ny: number;
  cell: number;
  /** Cells in the city proper (city share above one half). */
  inCity: Uint8Array;
}

export function spatialOf(d: CellData): Spatial {
  const { nx, ny, cellSize } = d.manifest;
  const inCity = new Uint8Array(d.n);
  for (let i = 0; i < d.n; i++) inCity[i] = d.fields.city[i] > 0.5 ? 1 : 0;
  return { nx, ny, cell: cellSize, inCity };
}

/** Residents (or floor area) per 500 m block, normalized to sum to 1; null when the total is zero. */
function blockDist(sp: Spatial, v: Float32Array): Float64Array | null {
  const b = Math.max(1, Math.round(500 / sp.cell));
  const bx = Math.ceil(sp.nx / b), by = Math.ceil(sp.ny / b);
  const out = new Float64Array(bx * by);
  let tot = 0;
  for (let i = 0; i < v.length; i++) {
    const x = i % sp.nx, y = (i / sp.nx) | 0;
    out[((y / b) | 0) * bx + ((x / b) | 0)] += v[i];
    tot += v[i];
  }
  if (!(tot > 0)) return null;
  for (let i = 0; i < out.length; i++) out[i] /= tot;
  return out;
}

function tv(a: Float64Array | null, b: Float64Array | null): number {
  if (!a || !b) return a || b ? 1 : 0;
  let s = 0;
  for (let i = 0; i < a.length; i++) s += Math.abs(a[i] - b[i]);
  return 0.5 * s;
}

/** Sliced Wasserstein-1 between two cell-level mass maps (each normalized), in meters. */
function slicedW1(sp: Spatial, a: Float32Array, b: Float32Array): number {
  let ta = 0, tb = 0;
  for (let i = 0; i < a.length; i++) { ta += a[i]; tb += b[i]; }
  if (!(ta > 0) || !(tb > 0)) return ta > 0 || tb > 0 ? NaN : 0;
  const diag = Math.ceil(Math.hypot(sp.nx, sp.ny)) + 2;
  let sum = 0;
  for (const [cx, cy] of DIRS) {
    const ha = new Float64Array(2 * diag), hb = new Float64Array(2 * diag);
    for (let i = 0; i < a.length; i++) {
      if (a[i] === 0 && b[i] === 0) continue;
      const x = i % sp.nx, y = (i / sp.nx) | 0;
      const k = Math.floor(x * cx + y * cy) + diag;
      ha[k] += a[i] / ta;
      hb[k] += b[i] / tb;
    }
    let ca = 0, cb = 0, w = 0;
    for (let k = 0; k < ha.length; k++) { ca += ha[k]; cb += hb[k]; w += Math.abs(ca - cb); }
    sum += w * sp.cell;
  }
  return sum / DIRS.length;
}

function centroid(sp: Spatial, r: Float32Array): [number, number] | null {
  let s = 0, x = 0, y = 0;
  for (let i = 0; i < r.length; i++) { s += r[i]; x += r[i] * (i % sp.nx); y += r[i] * ((i / sp.nx) | 0); }
  return s > 0 ? [(x / s) * sp.cell, (y / s) * sp.cell] : null;
}

/** Cells (50 m raster) crossed by a clean-slate or grown city's streets; null when the result has none (sprawl repair). */
export function streetCells(sp: Spatial, r: SimResult): Set<number> | null {
  const R = 50, w = Math.ceil((sp.nx * sp.cell) / R) + 1;
  const out = new Set<number>();
  const add = (x: number, y: number) => out.add(Math.floor(y / R) * w + Math.floor(x / R));
  const seg = (x1: number, y1: number, x2: number, y2: number) => {
    const k = Math.max(1, Math.ceil(Math.hypot(x2 - x1, y2 - y1) / 25));
    for (let t = 0; t <= k; t++) add(x1 + ((x2 - x1) * t) / k, y1 + ((y2 - y1) * t) / k);
  };
  if (r.network) {
    const { nodes, edges } = r.network;
    for (let i = 0; i + 1 < edges.length; i += 2) seg(nodes[2 * edges[i]], nodes[2 * edges[i] + 1], nodes[2 * edges[i + 1]], nodes[2 * edges[i + 1] + 1]);
  } else {
    const c = sp.cell;
    for (let i = 0; i < r.streets.length; i++) {
      const f = r.streets[i];
      if (!f) continue;
      const x = (i % sp.nx) * c, y = ((i / sp.nx) | 0) * c;
      if (f & 1) seg(x, y, x + c, y);
      if (f & 2) seg(x, y, x, y + c);
      if (f & 4) seg(x + c, y, x + c, y + c);
      if (f & 8) seg(x, y + c, x + c, y + c);
    }
  }
  return out.size ? out : null;
}

export function distances(sp: Spatial, a: SimResult, b: SimResult): Record<DistKey, number> {
  const n = a.zone.length;
  let dom = 0, diff = 0, fa = 0, fb = 0, fi = 0, da = 0, db = 0, di = 0;
  for (let i = 0; i < n; i++) {
    const za = a.zone[i], zb = b.zone[i];
    if (sp.inCity[i] || za > 0 || zb > 0) { dom++; if (za !== zb) diff++; }
    const ua = za >= 3, ub = zb >= 3;
    if (ua || ub) { fa++; if (ua && ub) fi++; }
    if (ub && !ua) fb++;
    const va = za >= 4, vb = zb >= 4;
    if (va || vb) { da++; if (va && vb) di++; }
    if (vb && !va) db++;
  }
  void fb; void db;
  const c0 = centroid(sp, a.residents), c1 = centroid(sp, b.residents);
  const ida = new Set(a.centers.map((c) => c.id)), idb = new Set(b.centers.map((c) => c.id));
  let inter = 0;
  for (const k of ida) if (idb.has(k)) inter++;
  const union = ida.size + idb.size - inter;
  return {
    zoneChange: dom ? diff / dom : 0,
    footprintJ: fa ? 1 - fi / fa : 0,
    denseJ: da ? 1 - di / da : 0,
    popTV: tv(blockDist(sp, a.residents), blockDist(sp, b.residents)),
    popW1: slicedW1(sp, a.residents, b.residents),
    newFloorTV: tv(blockDist(sp, a.newFloor), blockDist(sp, b.newFloor)),
    centroid: c0 && c1 ? Math.hypot(c0[0] - c1[0], c0[1] - c1[1]) : 0,
    centersJ: union ? 1 - inter / union : 0,
    street: (() => { const sa = streetCells(sp, a), sb = streetCells(sp, b); if (!sa || !sb) return 0; let i = 0; for (const c of sa) if (sb.has(c)) i++; return 1 - i / (sa.size + sb.size - i); })(),
  };
}

/** Shape of the developed footprint (zone T3 or above): size, radius of gyration, compactness, pieces. */
export function morphology(sp: Spatial, zone: Uint8Array): Record<string, number> {
  const { nx, ny } = sp;
  const n = zone.length;
  let area = 0, per = 0, sx = 0, sy = 0;
  for (let i = 0; i < n; i++) {
    if (zone[i] < 3) continue;
    const x = i % nx, y = (i / nx) | 0;
    area++; sx += x; sy += y;
    if (x === 0 || zone[i - 1] < 3) per++;
    if (x === nx - 1 || zone[i + 1] < 3) per++;
    if (y === 0 || zone[i - nx] < 3) per++;
    if (y === ny - 1 || zone[i + nx] < 3) per++;
  }
  if (!area) return { gyration: 0, compactness: 0, pieces: 0, largestPiece: 0 };
  const cx = sx / area, cy = sy / area;
  let g = 0;
  const seen = new Uint8Array(n);
  let pieces = 0, largest = 0;
  const stack: number[] = [];
  for (let i = 0; i < n; i++) {
    if (zone[i] < 3) continue;
    const x = i % nx, y = (i / nx) | 0;
    g += (x - cx) ** 2 + (y - cy) ** 2;
    if (seen[i]) continue;
    pieces++;
    let size = 0;
    stack.push(i); seen[i] = 1;
    while (stack.length) {
      const c = stack.pop()!;
      size++;
      const cx0 = c % nx, cy0 = (c / nx) | 0;
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        const X = cx0 + dx, Y = cy0 + dy;
        if (X < 0 || Y < 0 || X >= nx || Y >= ny) continue;
        const j = Y * nx + X;
        if (!seen[j] && zone[j] >= 3) { seen[j] = 1; stack.push(j); }
      }
    }
    if (size > largest) largest = size;
  }
  return { gyration: Math.sqrt(g / area) * sp.cell, compactness: (4 * Math.PI * area) / (per * per), pieces, largestPiece: largest / area };
}

/** The scalar outcomes recorded for every run. */
export function scalars(r: SimResult, sp?: Spatial): Record<string, number> {
  const out: Record<string, number> = {};
  for (const k of METRIC_KEYS) out[k] = (r.proposed as unknown as Record<string, number>)[k] ?? NaN;
  out.placed = r.placedResidents;
  out.shortfall = r.shortfall;
  out.retreated = r.retreatedResidents;
  out.openHa = r.retreat.openHa;
  out.nCenters = r.centers.length;
  let dev = 0, dense = 0;
  for (let i = 0; i < r.zone.length; i++) { if (r.zone[i] >= 3) dev++; if (r.zone[i] >= 4) dense++; }
  out.footprintCells = dev;
  out.denseCells = dense;
  if (sp) Object.assign(out, morphology(sp, r.zone));
  if (r.streetStats) {
    const t = r.streetStats;
    Object.assign(out, { ss_intersections: t.intersectionsPerKm2, ss_threeWay: t.threeWay, ss_detour: t.detour, ss_blockHa: t.blockHa, ss_streetShare: t.streetShare, ss_cityDetour: t.cityDetour });
  }
  if (r.growth) { out.fractalDim = r.growth.fractalDim; out.clusters = r.growth.clusters; out.largestShare = r.growth.largestShare; }
  return out;
}

/** Noticeability: 1 means "at the threshold" of 2% of cells changing zone, or 1% of residents moving. */
export const THRESH = { zoneChange: 0.02, popTV: 0.01 };
export const noticeable = (d: Record<DistKey, number>): number => Math.max(d.zoneChange / THRESH.zoneChange, d.popTV / THRESH.popTV);

// --- transit ----------------------------------------------------------------------------------------

export const NET_KEYS = ['km', 'stops', 'coverage', 'travelMin', 'connected', 'vulnerability', 'gini', 'branching', 'crosstownMin', 'throughCore', 'coreVulnerability'] as const;

/** Cells (200 m raster) the network's segments pass through. */
export function lineCells(sp: Spatial, net: TransitNetwork): Set<number> {
  const R = 200;
  const w = Math.ceil((sp.nx * sp.cell) / R) + 1;
  const out = new Set<number>();
  const s = net.segs;
  for (let i = 0; i + 3 < s.length; i += 4) {
    const len = Math.hypot(s[i + 2] - s[i], s[i + 3] - s[i + 1]);
    const k = Math.max(1, Math.ceil(len / 50));
    for (let t = 0; t <= k; t++) {
      const x = s[i] + ((s[i + 2] - s[i]) * t) / k, y = s[i + 1] + ((s[i + 3] - s[i + 1]) * t) / k;
      out.add(Math.floor(y / R) * w + Math.floor(x / R));
    }
  }
  return out;
}

/** 1 minus the mean share of each network's line cells that lie within one raster cell (about 200-400 m) of the other's. */
export function lineDistance(a: Set<number>, b: Set<number>, sp: Spatial, raster = 200): number {
  if (!a.size || !b.size) return a.size || b.size ? 1 : 0;
  const w = Math.ceil((sp.nx * sp.cell) / raster) + 1;
  const near = (set: Set<number>, c: number) => {
    for (const dy of [-1, 0, 1]) for (const dx of [-1, 0, 1]) if (set.has(c + dy * w + dx)) return true;
    return false;
  };
  let ia = 0, ib = 0;
  for (const c of a) if (near(b, c)) ia++;
  for (const c of b) if (near(a, c)) ib++;
  return 1 - (ia / a.size + ib / b.size) / 2;
}
