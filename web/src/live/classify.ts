/**
 * Buildings, nuisance land uses and activity centers from OSM features, mirroring
 * pipeline/civicmorph_pipeline/build.py (classify_buildings), nuisance.py and network.py (detect_centers).
 * Positions are local meters.
 */
import { NUISANCES, type Nuisance } from '../types';
import { ringArea, ringBounds, ringCentroid, pointInRing, lineLength, type Ring } from './geo';
import { shortStreet } from './graph';
import type { Feature } from './osm';
import { type Grid, distance } from './raster';

export const FLOOR_HEIGHT = 3.3;
const RESIDENTIAL = new Set(['house', 'detached', 'residential', 'apartments', 'semidetached_house', 'terrace', 'dormitory',
  'bungalow', 'duplex', 'cabin', 'townhouse', 'static_caravan']);
const NON_FLOOR = new Set(['garage', 'garages', 'shed', 'roof', 'carport', 'hut', 'greenhouse', 'ruins', 'construction', 'parking',
  'transformer_tower', 'storage_tank', 'silo', 'kiosk', 'bridge', 'toilets', 'service']);
const DEFAULT_LEVELS: Record<string, number> = {
  house: 1.6, detached: 1.6, residential: 2, apartments: 3, dormitory: 4, terrace: 2, townhouse: 2, commercial: 2, retail: 1.2,
  office: 3, industrial: 1.3, warehouse: 1.2, university: 3, school: 2, hospital: 4, church: 1.5,
};
export const M2_PER_RESIDENT = { detached: 110, attached: 48, dormitory: 28 };
export const M2_PER_JOB_BY_TYPE: Record<string, number> = {
  office: 28, commercial: 45, retail: 55, industrial: 110, warehouse: 140, university: 70, school: 90, hospital: 60, hotel: 110,
  church: 250, public: 80,
};
const M2_PER_JOB = 70;
const ATTACHED = new Set(['apartments', 'terrace', 'townhouse', 'residential', 'semidetached_house', 'duplex']);

const num = (s: string | undefined): number | null => {
  const m = s?.match(/([\d.]+)/);
  const v = m ? parseFloat(m[1]) : NaN;
  return Number.isFinite(v) ? v : null;
};

export interface Building {
  ring: Ring;
  levels: number;
  footprint: number;
  kind: 'res' | 'nonres';
  floor: number;
  residents: number;
  jobs: number;
  x: number;
  y: number;
}

/**
 * Residents and jobs from footprint x levels / floor area per resident or job, as the pipeline does.
 * `inRes(x, y)` and `inWork(x, y)` say whether a point lies in residential or employment land use.
 */
export function classifyBuildings(
  features: Feature[], inRes: (x: number, y: number) => boolean, inWork: (x: number, y: number) => boolean,
): Building[] {
  const out: Building[] = [];
  for (const f of features) {
    const type = f.tags.building;
    if (!type || NON_FLOOR.has(type) || !f.rings.length) continue;
    const ring = f.rings[0];
    const footprint = Math.abs(ringArea(ring));
    if (footprint <= 12) continue;
    const lv = num(f.tags['building:levels']);
    const hh = num(f.tags.height);
    const levels = Math.min(30, Math.max(1, lv ?? (hh !== null ? hh / FLOOR_HEIGHT : null) ?? DEFAULT_LEVELS[type] ?? 1.5));
    const [x, y] = ringCentroid(ring);
    const res = inRes(x, y), work = inWork(x, y);
    let kind: 'res' | 'nonres' = RESIDENTIAL.has(type) ? 'res' : 'nonres';
    if (type === 'yes' && (res || (footprint < 350 && !work))) kind = 'res';
    const floor = footprint * levels;
    const attached = ATTACHED.has(type) || levels >= 3;
    const per = type === 'dormitory' ? M2_PER_RESIDENT.dormitory : attached ? M2_PER_RESIDENT.attached : M2_PER_RESIDENT.detached;
    out.push({
      ring, levels, footprint, kind, floor, x, y,
      residents: kind === 'res' ? floor / per : 0,
      jobs: kind === 'nonres' ? floor / (M2_PER_JOB_BY_TYPE[type] ?? M2_PER_JOB) : 0,
    });
  }
  return out;
}

// ---- nuisances -------------------------------------------------------------------------------

export const NUISANCE_LABELS: Record<Nuisance, string> = {
  industry: 'Industrial land', airport: 'Airports', port: 'Seaports and river ports', landfill: 'Landfills',
  wastewater: 'Wastewater plants', power: 'Power plants',
};
const MIN_RUNWAY_M = 600;
const MIN_UNKNOWN_PLANT_M2 = 10_000;
const MIN_WASTEWATER_M2 = 5_000;
const CLEAN_SOURCES = new Set(['solar', 'wind', 'hydro', 'battery']);

export interface NuisanceSite { rings: Ring[]; name?: string }

const polyArea = (f: Feature) => Math.max(0, ...f.rings.map((r) => Math.abs(ringArea(r))));

function runwayLength(f: Feature): number {
  if (f.line) return lineLength(f.line);
  const r = f.rings[0];
  if (!r) return 0;
  let best = 0;
  const m = r.length / 2;
  for (let i = 0; i < m; i++) for (let j = i + 1; j < m; j++) best = Math.max(best, Math.hypot(r[i * 2] - r[j * 2], r[i * 2 + 1] - r[j * 2 + 1]));
  return best;
}

/** Polygons for each nuisance kind from the land-use features. */
export function classifyNuisances(land: Feature[]): Record<Nuisance, NuisanceSite[]> {
  const out = Object.fromEntries(NUISANCES.map((k) => [k, [] as NuisanceSite[]])) as Record<Nuisance, NuisanceSite[]>;
  const site = (f: Feature): NuisanceSite => ({ rings: f.rings, name: f.tags.name });
  const aerodromes = land.filter((f) => f.tags.aeroway === 'aerodrome' && f.rings.length);
  const runways = land.filter((f) => f.tags.aeroway === 'runway');
  for (const a of aerodromes) {
    const [x0, y0, x1, y1] = ringBounds(a.rings[0]);
    let total = 0;
    for (const r of runways) {
      const p: Ring = r.line ?? r.rings[0] ?? [];
      let hit = false;
      for (let i = 0; i + 1 < p.length && !hit; i += 2)
        hit = p[i] >= x0 && p[i] <= x1 && p[i + 1] >= y0 && p[i + 1] <= y1 && a.rings.some((q) => pointInRing(p[i], p[i + 1], q));
      if (hit) total += runwayLength(r);
    }
    if (total >= MIN_RUNWAY_M) out.airport.push(site(a));
  }
  for (const f of land) {
    if (!f.rings.length) continue;
    const t = f.tags;
    if (t.landuse === 'port' || t.industrial === 'port') out.port.push(site(f));
    if (t.landuse === 'landfill') out.landfill.push(site(f));
    if (t.man_made === 'wastewater_plant' && polyArea(f) >= MIN_WASTEWATER_M2) out.wastewater.push(site(f));
    if (t.landuse === 'industrial' || t.man_made === 'works') out.industry.push(site(f));
    if (t.power === 'plant') {
      const source = (t['plant:source'] ?? '').toLowerCase();
      let clean = source !== '' && source.split(';').every((s) => CLEAN_SOURCES.has(s.trim()));
      clean ||= ['photovoltaic', 'wind_turbine'].includes(t['plant:method'] ?? '') || ['roof', 'rooftop'].includes(t.location ?? '');
      if (!clean && !(source === '' && polyArea(f) < MIN_UNKNOWN_PLANT_M2)) out.power.push(site(f));
    }
  }
  return out;
}

// ---- activity centers ----------------------------------------------------------------------

export interface Center { name: string; x: number; y: number; activity: number }

function gaussianKernel(sigma: number): Float64Array {
  const r = Math.floor(4 * sigma + 0.5);
  const k = new Float64Array(2 * r + 1);
  let s = 0;
  for (let i = -r; i <= r; i++) s += k[i + r] = Math.exp((-i * i) / (2 * sigma * sigma));
  for (let i = 0; i < k.length; i++) k[i] /= s;
  return k;
}

/** Separable Gaussian blur with reflected edges (scipy's default mode). */
export function gaussianBlur(a: Float32Array, w: number, h: number, sigma: number): Float32Array {
  const k = gaussianKernel(sigma), r = (k.length - 1) / 2;
  const reflect = (i: number, n: number) => {
    const p = 2 * n;
    i = ((i % p) + p) % p;
    return i < n ? i : p - 1 - i;
  };
  const tmp = new Float32Array(w * h), out = new Float32Array(w * h);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      let s = 0;
      for (let j = -r; j <= r; j++) s += a[y * w + reflect(x + j, w)] * k[j + r];
      tmp[y * w + x] = s;
    }
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      let s = 0;
      for (let j = -r; j <= r; j++) s += tmp[reflect(y + j, h) * w + x] * k[j + r];
      out[y * w + x] = s;
    }
  return out;
}

/** Local maxima of smoothed POI density within 400 m of the city, named after the streets they front. */
export function detectCenters(
  pois: { x: number; y: number; street?: string; name?: string }[], grid: Grid, cityMask: Uint8Array, maxCenters = 32, minPois = 6,
): Center[] {
  const { nx, ny } = grid;
  const counts = new Float32Array(nx * ny);
  for (const p of pois) {
    const i = grid.cellOf(p.x, p.y);
    if (i >= 0) counts[i]++;
  }
  const sigma = 1.5;
  const smooth = gaussianBlur(counts, nx, ny, sigma);
  const scale = 2 * Math.PI * sigma * sigma;
  for (let i = 0; i < smooth.length; i++) smooth[i] *= scale;
  const dCity = distance(grid, cityMask);
  const cand: { i: number; a: number }[] = [];
  const near = (c: number, r: number) => {
    let m = -Infinity;
    for (let dy = -3; dy <= 3; dy++)
      for (let dx = -3; dx <= 3; dx++) {
        const cc = Math.min(nx - 1, Math.max(0, c + dx)), rr = Math.min(ny - 1, Math.max(0, r + dy));
        m = Math.max(m, smooth[rr * nx + cc]);
      }
    return m;
  };
  const cityAt = (i: number) => {
    const [x, y] = grid.cellCenter(i);
    return dCity[Math.min(grid.h - 1, Math.floor(y / grid.res)) * grid.w + Math.min(grid.w - 1, Math.floor(x / grid.res))];
  };
  for (let r = 0; r < ny; r++)
    for (let c = 0; c < nx; c++) {
      const i = r * nx + c, v = smooth[i];
      if (v >= minPois && v === near(c, r) && cityAt(i) <= 400) cand.push({ i, a: v });
    }
  cand.sort((p, q) => q.a - p.a);
  let top = cand.slice(0, maxCenters);
  if (!top.length) { // a town too small for clusters: its busiest spot is the center
    let best = -1, bv = 0;
    for (let i = 0; i < smooth.length; i++) if (cityAt(i) <= 0 && smooth[i] > bv) { bv = smooth[i]; best = i; }
    if (best < 0) for (let i = 0; i < smooth.length; i++) if (cityAt(i) <= 0) { best = i; break; }
    if (best >= 0) top = [{ i: best, a: bv }];
  }
  const names = top.map(({ i }) => {
    const [x, y] = grid.cellCenter(i);
    const nearby = pois.filter((p) => (p.x - x) ** 2 + (p.y - y) ** 2 < 250 * 250);
    const tally = new Map<string, number>();
    for (const p of nearby) if (p.street) tally.set(p.street, (tally.get(p.street) ?? 0) + 1);
    const ranked = [...tally.entries()].sort((p, q) => q[1] - p[1]);
    if (ranked.length >= 2 && ranked[1][1] >= 0.25 * ranked[0][1]) return `${shortStreet(ranked[0][0])} & ${shortStreet(ranked[1][0])}`;
    if (ranked.length) return shortStreet(ranked[0][0]);
    return nearby.find((p) => p.name)?.name ?? 'Activity node';
  });
  const seen = new Map<string, number>();
  return top.map(({ i, a }, k) => {
    const n = (seen.get(names[k]) ?? 0) + 1;
    seen.set(names[k], n);
    const [x, y] = grid.cellCenter(i);
    return { name: n === 1 ? names[k] : `${names[k]} (${n})`, x, y, activity: Math.round(a * 10) / 10 };
  });
}

/** Per-cell sums of a value at points (cell of each point; points outside are skipped). */
export function sumAtPoints(grid: Grid, pts: { x: number; y: number; v: number }[]): Float32Array {
  const out = new Float32Array(grid.nx * grid.ny);
  for (const p of pts) {
    const i = grid.cellOf(p.x, p.y);
    if (i >= 0) out[i] += p.v;
  }
  return out;
}

