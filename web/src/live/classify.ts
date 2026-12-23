/**
 * Buildings, nuisance land uses and activity centers from OSM features, mirroring
 * pipeline/citymorph_pipeline/build.py (classify_buildings), nuisance.py and network.py (detect_centers).
 * Positions are local meters.
 */
import { NUISANCES, type Nuisance } from '../types';
import { ringArea, ringBounds, ringCentroid, pointInRing, lineLength, type Ring } from './geo';
import { shortStreet } from './graph';
import { CIVIC_AMENITY, CIVIC_BUILDING, CIVIC_MILITARY, type Feature } from './osm';
import { type Grid, distance } from './raster';

export const FLOOR_HEIGHT = 3.3;
export const RESIDENTIAL = new Set(['house', 'detached', 'residential', 'apartments', 'semidetached_house', 'terrace', 'dormitory',
  'bungalow', 'duplex', 'cabin', 'townhouse', 'static_caravan']);
export const NON_FLOOR = new Set(['garage', 'garages', 'shed', 'roof', 'carport', 'hut', 'greenhouse', 'ruins', 'construction', 'parking',
  'transformer_tower', 'storage_tank', 'silo', 'kiosk', 'bridge', 'toilets', 'service']);
/** Levels where a building has neither a levels nor a height tag. A test checks every table here against build.py. */
export const DEFAULT_LEVELS: Record<string, number> = {
  house: 1.3, detached: 1.3, residential: 2, apartments: 2, dormitory: 4, terrace: 2, townhouse: 2, commercial: 2, retail: 1.2,
  office: 3, industrial: 1.3, warehouse: 1.2, university: 3, school: 2, hospital: 4, church: 1.5,
};
export const M2_PER_RESIDENT = { detached: 110, attached: 48, dormitory: 28 };
export const M2_PER_JOB_BY_TYPE: Record<string, number> = {
  office: 28, commercial: 45, retail: 55, industrial: 110, warehouse: 140, university: 70, school: 90, hospital: 60, hotel: 110,
  church: 250, public: 80,
};
export const M2_PER_JOB = 70;
/** `building=residential` is untyped housing, often house-sized: attached only when it has 3+ levels. */
export const ATTACHED = new Set(['apartments', 'terrace', 'townhouse', 'semidetached_house', 'duplex']);

const num = (s: string | undefined): number | null => {
  const m = s?.match(/([\d.]+)/);
  const v = m ? parseFloat(m[1]) : NaN;
  return Number.isFinite(v) ? v : null;
};

export interface Building {
  /** Outlines and courtyards together (even-odd fill). */
  rings: Ring[];
  levels: number;
  footprint: number;
  kind: 'res' | 'nonres';
  floor: number;
  residents: number;
  jobs: number;
  x: number;
  y: number;
}

/** The rings that bound a polygon from outside (those inside an even number of others), the largest first; the rest are holes. */
export function outerRings(rings: Ring[]): Ring[] {
  if (rings.length < 2) return rings;
  return rings.filter((r) => rings.filter((q) => q !== r && pointInRing(r[0], r[1], q)).length % 2 === 0)
    .sort((a, b) => Math.abs(ringArea(b)) - Math.abs(ringArea(a)));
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
    const outlines = outerRings(f.rings), ring = outlines[0];
    const footprint = f.rings.reduce((t, r) => t + (outlines.includes(r) ? 1 : -1) * Math.abs(ringArea(r)), 0);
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
      rings: f.rings, levels, footprint, kind, floor, x, y,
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


// ---- hospitals, emergency stations and schools (nuisance.py classify_quasi, schools.py) ----------

export const QUASI_KINDS = ['hospital', 'fire_station', 'police', 'helipad'] as const;
export type QuasiKind = (typeof QUASI_KINDS)[number];
export const QUASI_LABELS: Record<QuasiKind, string> = {
  hospital: 'Hospitals', fire_station: 'Fire stations', police: 'Police stations', helipad: 'Hospital helipads',
};
const POINT_BUFFER_M = 30;
const HELIPAD_BUFFER_M = 15;
const NOT_HOSPITALS = new Set(['clinic', 'doctors', 'dentist', 'pharmacy']);

/** A regular polygon (16 sides) standing in for a buffered point. */
export function disk(x: number, y: number, r: number): Ring {
  const out: Ring = [];
  for (let k = 0; k <= 16; k++) out.push(x + r * Math.cos((k / 16) * 2 * Math.PI), y + r * Math.sin((k / 16) * 2 * Math.PI));
  return out;
}

/** Polygons as mapped, plus points buffered to `radius` unless a mapped polygon already covers them. */
function footprints(fs: Feature[], radius: (f: Feature) => number): NuisanceSite[] {
  const polys = fs.filter((f) => f.rings.length);
  const out: NuisanceSite[] = polys.map((f) => ({ rings: f.rings, name: f.tags.name }));
  for (const f of fs) {
    if (f.rings.length || !f.point) continue;
    const [x, y] = f.point;
    if (polys.some((p) => p.rings.some((r) => pointInRing(x, y, r)))) continue;
    out.push({ rings: [disk(x, y, radius(f))], name: f.tags.name });
  }
  return out;
}

const within = (x: number, y: number, sites: NuisanceSite[], pad = 0) =>
  sites.some((s) => s.rings.some((r) => pointInRing(x, y, r))
    || (pad > 0 && r_near(x, y, s.rings, pad)));

function r_near(x: number, y: number, rings: Ring[], pad: number): boolean {
  for (const r of rings)
    for (let i = 0; i + 3 < r.length; i += 2) {
      const dx = r[i + 2] - r[i], dy = r[i + 3] - r[i + 1], l2 = dx * dx + dy * dy;
      const t = l2 === 0 ? 0 : Math.max(0, Math.min(1, ((x - r[i]) * dx + (y - r[i + 1]) * dy) / l2));
      if (Math.hypot(x - r[i] - t * dx, y - r[i + 1] - t * dy) <= pad) return true;
    }
  return false;
}

/** Footprints for hospitals, fire and police stations, and helipads on hospital grounds (within 60 m). */
export function classifyQuasi(svc: Feature[]): Record<QuasiKind, NuisanceSite[]> {
  const hospital = svc.filter((f) => f.tags.amenity === 'hospital' || (f.tags.healthcare === 'hospital' && !NOT_HOSPITALS.has(f.tags.amenity ?? '')));
  const out: Record<QuasiKind, NuisanceSite[]> = {
    hospital: footprints(hospital, () => POINT_BUFFER_M),
    fire_station: footprints(svc.filter((f) => f.tags.amenity === 'fire_station'), () => POINT_BUFFER_M),
    police: footprints(svc.filter((f) => f.tags.amenity === 'police'), () => POINT_BUFFER_M),
    helipad: [],
  };
  const pads = svc.filter((f) => f.tags.aeroway === 'helipad');
  if (pads.length && out.hospital.length) {
    const on = pads.filter((f) => {
      const p = f.point ?? (f.rings[0] ? ringCentroid(f.rings[0]) : null);
      return p !== null && within(p[0], p[1], out.hospital, 60);
    });
    out.helipad = footprints(on, () => HELIPAD_BUFFER_M);
  }
  return out;
}

const SITE_HA = { elementary: 2, middle: 5, high: 10, kindergarten: 0.5, other: 3 } as const;
type SiteKind = keyof typeof SITE_HA;
const NAME_KINDS: [SiteKind, string[]][] = [
  ['kindergarten', ['kindergarten', 'preschool', 'pre-school', 'montessori', 'early learning']],
  ['high', ['high school', 'senior high', ' high', 'academy', 'preparatory', 'college prep']],
  ['middle', ['middle school', 'junior high', 'intermediate']],
  ['elementary', ['elementary', 'primary', 'grade school', 'school']],
];

export function siteKind(amenity: string | undefined, name: string | undefined, isced: string | undefined): SiteKind {
  if (amenity === 'kindergarten') return 'kindergarten';
  const levels = (isced ?? '').replace(/,/g, ';').split(';').map((s) => s.trim()).filter((s) => /^\d+$/.test(s)).map(Number);
  if (levels.length) {
    const top = Math.max(...levels);
    return top <= 1 ? 'elementary' : top === 2 ? 'middle' : 'high';
  }
  const nm = ` ${(name ?? '').toLowerCase()}`;
  for (const [kind, words] of NAME_KINDS) if (words.some((w) => nm.includes(w))) return kind;
  return 'other';
}

/** Radius (m) of a disk with the typical site's area. */
export function siteRadius(kind: SiteKind): number {
  return Math.sqrt((SITE_HA[kind] * 10_000) / Math.PI);
}

/**
 * School grounds: mapped school polygons, point schools given a typical site, and `landuse=education`
 * polygons that hold a school. Colleges and education land of a university are left to the campus mask.
 */
export function classifySchools(svc: Feature[], land: Feature[]): { grounds: Ring[][]; schools: NuisanceSite[] } {
  const unis = land.filter((f) => f.rings.length && f.tags.amenity === 'university').map((f) => ({ rings: f.rings }));
  const pos = (f: Feature): [number, number] | null => f.point ?? (f.rings[0] ? ringCentroid(f.rings[0]) : null);
  const pick = svc.filter((f) => ['school', 'kindergarten', 'college'].includes(f.tags.amenity ?? '') && pos(f))
    .filter((f) => { const [x, y] = pos(f)!; return !within(x, y, unis); });
  const polys = pick.filter((f) => f.rings.length);
  const schools: NuisanceSite[] = polys.map((f) => ({ rings: f.rings, name: f.tags.name }));
  for (const f of pick) {
    if (f.rings.length || !f.point) continue;
    if (polys.some((p) => p.rings.some((r) => pointInRing(f.point![0], f.point![1], r)))) continue; // the same school
    const kind = siteKind(f.tags.amenity, f.tags.name, f.tags['isced:level']);
    schools.push({ rings: [disk(f.point[0], f.point[1], siteRadius(kind))], name: f.tags.name });
  }
  const grounds: Ring[][] = schools.map((s) => s.rings);
  for (const e of land) {
    if (!e.rings.length || e.tags.landuse !== 'education') continue;
    const [ex, ey] = ringCentroid(e.rings[0]);
    if (within(ex, ey, unis)) continue;
    const holds = schools.some((s) => { const [sx, sy] = ringCentroid(s.rings[0]); return e.rings.some((r) => pointInRing(sx, sy, r)); });
    if (holds) grounds.push(e.rings);
  }
  return { grounds, schools };
}

// ---- civic and institutional land (civic.py) ---------------------------------------------------

/** Categories of civic land, in the order of their `civic_kind` codes (1 to 4). */
export const CIVIC_CATEGORIES = ['education', 'health', 'civic', 'military'] as const;
export type CivicCategory = (typeof CIVIC_CATEGORIES)[number];
export const CIVIC_LABELS: Record<CivicCategory, string> = {
  education: 'Education', health: 'Health care', civic: 'Civic and municipal', military: 'Military',
};
const CLINIC_SITE_M = 20;
const CIVIC_SITE_M = 25;

/** The civic category of a feature, or null. The first match wins, in the pipeline's order: education, health, military, civic. */
export function civicCategory(tags: Record<string, string>): CivicCategory | null {
  const t = (k: string) => (tags[k] ?? '').toLowerCase(), amenity = t('amenity'), landuse = t('landuse');
  if (CIVIC_AMENITY.education.includes(amenity) || landuse === 'education') return 'education';
  if (CIVIC_AMENITY.health.includes(amenity) || t('healthcare') === 'hospital') return 'health';
  if (landuse === 'military' || CIVIC_MILITARY.includes(t('military'))) return 'military';
  if (CIVIC_AMENITY.civic.includes(amenity) || t('office') === 'government' || CIVIC_BUILDING.includes(t('building')) || landuse === 'institutional') return 'civic';
  return null;
}

/** Every civic site with its category: polygons as mapped, and a typical site for a point unless a mapped site already covers it. */
export function classifyCivic(features: Feature[]): (NuisanceSite & { category: CivicCategory })[] {
  const seen = new Set<string>();
  const found = features.flatMap((f) => {
    const category = seen.has(f.id) ? null : civicCategory(f.tags);
    if (!category) return [];
    seen.add(f.id);
    return [{ f, category }];
  });
  const out = found.filter(({ f }) => f.rings.length).map(({ f, category }) => ({ rings: f.rings, name: f.tags.name, category }));
  const mapped = out.slice();
  for (const { f, category } of found) {
    if (f.rings.length || f.line || !f.point) continue;
    const [x, y] = f.point;
    if (within(x, y, mapped)) continue;
    const { amenity, name } = f.tags;
    const r = category === 'education' ? siteRadius(siteKind(amenity, name, f.tags['isced:level']))
      : category === 'health' ? (amenity === 'clinic' && f.tags.healthcare !== 'hospital' ? CLINIC_SITE_M : POINT_BUFFER_M) : CIVIC_SITE_M;
    out.push({ rings: [disk(x, y, r)], name, category });
  }
  return out;
}
