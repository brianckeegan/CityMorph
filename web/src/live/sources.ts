/**
 * The non-OSM sources a live build reads, all with CORS headers: Nominatim (place search and city
 * boundary), AWS terrain tiles (terrarium) and the FEMA National Flood Hazard Layer.
 */
import { type Frame, type Ring, fromUtm, toLocal } from './geo';

export const NOMINATIM = 'https://nominatim.openstreetmap.org/search';
export const TERRARIUM = 'https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png';
export const NFHL = 'https://hazards.fema.gov/arcgis/rest/services/public/NFHL/MapServer/28/query';

// ---- Nominatim -----------------------------------------------------------------------------

export interface PlaceHit {
  osmType: string;
  osmId: number;
  name: string;
  state: string;
  displayName: string;
  lat: number;
  lon: number;
  /** Outer and inner rings per polygon, [lon, lat]. */
  boundary: number[][][][];
}

interface NominatimResult {
  osm_type: string;
  osm_id: number;
  name?: string;
  display_name: string;
  lat: string;
  lon: string;
  address?: { state?: string };
  geojson?: { type: string; coordinates: unknown };
}

export function boundaryOf(g: NominatimResult['geojson']): number[][][][] | null {
  if (!g) return null;
  if (g.type === 'Polygon') return [g.coordinates as number[][][]];
  if (g.type === 'MultiPolygon') return g.coordinates as number[][][][];
  return null;
}

export function parsePlaces(rows: NominatimResult[]): PlaceHit[] {
  const out: PlaceHit[] = [];
  for (const r of rows) {
    const boundary = boundaryOf(r.geojson);
    if (!boundary) continue; // a point or a line is not a city
    out.push({
      osmType: r.osm_type, osmId: r.osm_id, name: r.name ?? r.display_name.split(',')[0],
      state: r.address?.state ?? '', displayName: r.display_name, lat: Number(r.lat), lon: Number(r.lon), boundary,
    });
  }
  return out;
}

export async function searchPlaces(query: string, f: typeof fetch = fetch): Promise<PlaceHit[]> {
  const params = new URLSearchParams({
    q: query, format: 'jsonv2', polygon_geojson: '1', polygon_threshold: '0.0003', addressdetails: '1',
    countrycodes: 'us', limit: '8', featuretype: 'settlement',
  });
  const res = await f(`${NOMINATIM}?${params}`);
  if (!res.ok) throw new Error(`Place search failed (HTTP ${res.status})`);
  return parsePlaces((await res.json()) as NominatimResult[]);
}

/** The place with this OpenStreetMap id, with its boundary (to rebuild a city from a shared link, issue #92); null if there is none. */
export async function lookupPlace(osmType: 'relation' | 'way' | 'node', osmId: number, f: typeof fetch = fetch): Promise<PlaceHit | null> {
  const params = new URLSearchParams({
    osm_ids: `${osmType[0].toUpperCase()}${osmId}`, format: 'jsonv2', polygon_geojson: '1', polygon_threshold: '0.0003', addressdetails: '1',
  });
  const res = await f(`${NOMINATIM.replace(/search$/, 'lookup')}?${params}`);
  if (!res.ok) throw new Error(`Place lookup failed (HTTP ${res.status})`);
  return parsePlaces((await res.json()) as NominatimResult[])[0] ?? null;
}

/** Boundary polygons in local meters (outer ring first, then holes). */
export function boundaryLocal(frame: Frame, boundary: number[][][][]): Ring[][] {
  return boundary.map((poly) => poly.map((ring) => ring.flatMap(([lo, la]) => toLocal(frame, lo, la))));
}

// ---- Terrain --------------------------------------------------------------------------------

export function terrariumElevation(r: number, g: number, b: number): number {
  return r * 256 + g + b / 256 - 32768;
}

export function tileCoords(lon: number, lat: number, z: number): [number, number] {
  const n = 2 ** z;
  const s = Math.sin((lat * Math.PI) / 180);
  return [((lon + 180) / 360) * n, (0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * n];
}

export interface Mosaic {
  z: number;
  x0: number;
  y0: number;
  /** Width and height in pixels. */
  w: number;
  h: number;
  data: Float32Array;
}

/** The highest zoom (up to 13, about 15 m at mid-latitudes) whose tiles for the box stay within `maxTiles`. */
export function chooseZoom(box: [number, number, number, number], maxTiles = 100): number {
  for (let z = 13; z > 6; z--) {
    const [a, b] = tileCoords(box[0], box[3], z), [c, d] = tileCoords(box[2], box[1], z);
    if ((Math.floor(c) - Math.floor(a) + 1) * (Math.floor(d) - Math.floor(b) + 1) <= maxTiles) return z;
  }
  return 6;
}

export type TileDecoder = (url: string) => Promise<Uint8ClampedArray | null>;

export async function fetchMosaic(
  box: [number, number, number, number], z: number, decode: TileDecoder, onTile: (done: number, total: number) => void,
  concurrency = 6,
): Promise<Mosaic> {
  const [fx0, fy0] = tileCoords(box[0], box[3], z), [fx1, fy1] = tileCoords(box[2], box[1], z);
  const x0 = Math.floor(fx0), y0 = Math.floor(fy0), x1 = Math.floor(fx1), y1 = Math.floor(fy1);
  const tx = x1 - x0 + 1, ty = y1 - y0 + 1;
  const w = tx * 256, h = ty * 256;
  const data = new Float32Array(w * h);
  const jobs: [number, number][] = [];
  for (let j = 0; j < ty; j++) for (let i = 0; i < tx; i++) jobs.push([i, j]);
  let next = 0, done = 0;
  const worker = async () => {
    while (next < jobs.length) {
      const [i, j] = jobs[next++];
      const url = TERRARIUM.replace('{z}', String(z)).replace('{x}', String(x0 + i)).replace('{y}', String(y0 + j));
      let px: Uint8ClampedArray | null = null;
      for (let attempt = 0; attempt < 3 && !px; attempt++) {
        try { px = await decode(url); } catch { /* retry */ }
        if (!px && attempt === 2) throw new Error(`Terrain tile failed: ${url}`);
      }
      if (px) {
        for (let r = 0; r < 256; r++)
          for (let c = 0; c < 256; c++) {
            const p = (r * 256 + c) * 4;
            data[(j * 256 + r) * w + i * 256 + c] = terrariumElevation(px[p], px[p + 1], px[p + 2]);
          }
      }
      onTile(++done, jobs.length);
    }
  };
  await Promise.all(Array.from({ length: Math.min(concurrency, jobs.length) }, worker));
  return { z, x0, y0, w, h, data };
}

/** Bilinear elevation at a lon/lat from the mosaic (edge pixels repeat outside it). */
export function sampleMosaic(m: Mosaic, lon: number, lat: number): number {
  const [fx, fy] = tileCoords(lon, lat, m.z);
  const px = (fx - m.x0) * 256 - 0.5, py = (fy - m.y0) * 256 - 0.5;
  const c0 = Math.floor(px), r0 = Math.floor(py);
  const tx = px - c0, ty = py - r0;
  const at = (r: number, c: number) => m.data[Math.min(m.h - 1, Math.max(0, r)) * m.w + Math.min(m.w - 1, Math.max(0, c))];
  return (at(r0, c0) * (1 - tx) + at(r0, c0 + 1) * tx) * (1 - ty) + (at(r0 + 1, c0) * (1 - tx) + at(r0 + 1, c0 + 1) * tx) * ty;
}

/** Elevation (m) on a grid of `w` x `h` pixels of `res` meters over the frame; row 0 = south. */
export function demOnGrid(frame: Frame, m: Mosaic, res: number, w: number, h: number): Float32Array {
  const out = new Float32Array(w * h);
  for (let r = 0; r < h; r++)
    for (let c = 0; c < w; c++) {
      const [lon, lat] = fromUtm(frame.extent[0] + (c + 0.5) * res, frame.extent[1] + (r + 0.5) * res, frame.utm);
      out[r * w + c] = sampleMosaic(m, lon, lat);
    }
  return out;
}

// ---- FEMA National Flood Hazard Layer --------------------------------------------------------

export interface FloodPolys {
  /** 3 = regulatory floodway, 2 = 100-year (SFHA), 1 = 500-year. Rings in local meters. */
  byClass: Record<1 | 2 | 3, Ring[][]>;
  /** Where FEMA mapped without a hazard: minimal-hazard Zone X, open water (pipeline `flood_class` 0). */
  mapped: Ring[][];
  features: number;
}

interface NfhlFeature {
  properties?: { ZONE_SUBTY?: string | null; SFHA_TF?: string | null };
  geometry?: { type: string; coordinates: unknown } | null;
}

/** The pipeline's `classify_flood` (fetch.py): shallow 1% flooding in Zone X counts as 100-year, land behind a levee as 500-year. */
export function floodClass(p: NonNullable<NfhlFeature['properties']>): 0 | 1 | 2 | 3 {
  const sub = (p.ZONE_SUBTY ?? '').toUpperCase();
  if (sub.includes('FLOODWAY')) return 3;
  if (p.SFHA_TF === 'T' || sub.startsWith('1 PCT')) return 2;
  if (sub.includes('0.2 PCT') || sub.includes('REDUCED FLOOD RISK')) return 1;
  return 0;
}

/** `hazard` features fill the three classes; `coverage` (non-hazard, simplified) only marks where FEMA mapped. */
export function floodFromFeatures(frame: Frame, hazard: NfhlFeature[], coverage: NfhlFeature[] = []): FloodPolys {
  const out: FloodPolys = { byClass: { 1: [], 2: [], 3: [] }, mapped: [], features: 0 };
  for (const f of hazard) {
    const cls = floodClass(f.properties ?? {});
    const polys = boundaryOf(f.geometry ?? undefined);
    if (!polys) continue;
    if (cls) out.features++;
    for (const rings of boundaryLocal(frame, polys)) (cls ? out.byClass[cls] : out.mapped).push(rings);
  }
  for (const f of coverage) {
    const polys = boundaryOf(f.geometry ?? undefined);
    if (polys) for (const rings of boundaryLocal(frame, polys)) out.mapped.push(rings);
  }
  return out;
}

// Mirror fetch.NFHL_COVERAGE_WHERE and NFHL_HAZARD_WHERE in the pipeline (a test compares them): everything FEMA mapped except Zone D
// ("undetermined") and areas not included, which count as unmapped.
export const COVERAGE_WHERE = "FLD_ZONE <> 'D' AND FLD_ZONE <> 'AREA NOT INCLUDED'";
export const HAZARD_WHERE = "SFHA_TF = 'T' OR ZONE_SUBTY LIKE '%0.2 PCT%' OR ZONE_SUBTY LIKE '%FLOODWAY%' "
  + "OR ZONE_SUBTY LIKE '%REDUCED FLOOD RISK%' OR ZONE_SUBTY LIKE '1 PCT%'";

/**
 * Hazard zones and, in a second pass at a coarser simplification (about 30 m, as the pipeline), the
 * polygons FEMA mapped without a hazard, over the frame in tiles of about 4 km; null when the
 * service cannot be reached.
 */
export async function fetchFlood(
  box: [number, number, number, number], frame: Frame, onTile: (done: number, total: number) => void, f: typeof fetch = fetch,
): Promise<FloodPolys | null> {
  const dx = 0.05, dy = 0.04;
  const nx = Math.max(1, Math.ceil((box[2] - box[0]) / dx)), ny = Math.max(1, Math.ceil((box[3] - box[1]) / dy));
  const hazard: NfhlFeature[] = [], coverage: NfhlFeature[] = [];
  let done = 0;
  try {
    for (const [where, offsetDeg, into] of [[HAZARD_WHERE, '0.00005', hazard], [COVERAGE_WHERE, '0.0003', coverage]] as const)
      for (let j = 0; j < ny; j++)
        for (let i = 0; i < nx; i++) {
          const env = [box[0] + ((box[2] - box[0]) * i) / nx, box[1] + ((box[3] - box[1]) * j) / ny,
            box[0] + ((box[2] - box[0]) * (i + 1)) / nx, box[1] + ((box[3] - box[1]) * (j + 1)) / ny];
          for (let offset = 0; ; offset += 500) {
            const params = new URLSearchParams({
              where, geometry: env.join(','), geometryType: 'esriGeometryEnvelope', inSR: '4326', outSR: '4326',
              spatialRel: 'esriSpatialRelIntersects', maxAllowableOffset: offsetDeg, outFields: 'FLD_ZONE,ZONE_SUBTY,SFHA_TF',
              returnGeometry: 'true', f: 'geojson', resultOffset: String(offset), resultRecordCount: '500',
            });
            let page: NfhlFeature[] | null = null;
            for (let attempt = 0; attempt < 3 && !page; attempt++) {
              try {
                const res = await f(`${NFHL}?${params}`, { signal: AbortSignal.timeout(60_000) });
                if (!res.ok) throw new Error(`HTTP ${res.status}`);
                const body = (await res.json()) as { features?: NfhlFeature[]; error?: unknown };
                if (body.error || !body.features) throw new Error('service error');
                page = body.features;
              } catch { /* retry */ }
            }
            if (!page) return null;
            into.push(...page);
            if (page.length < 500) break;
          }
          onTile(++done, nx * ny * 2);
        }
  } catch {
    return null;
  }
  return floodFromFeatures(frame, hazard, coverage);
}
