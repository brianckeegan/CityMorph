/**
 * OpenStreetMap through the Overpass API, from the browser: query builders, a request loop that
 * falls back across mirrors, and a parser that turns Overpass JSON into local-meter features
 * (polygons with holes, lines, points). Mirrors are tried in order; the first that answers sticks.
 */
import { type Frame, type Ring, lonLatBox, toLocal } from './geo';

export const OVERPASS_ENDPOINTS = [
  'https://overpass.private.coffee/api/interpreter',
  'https://overpass.kumi.systems/api/interpreter',
  'https://maps.mail.ru/osm/tools/overpass/api/interpreter',
  'https://overpass-api.de/api/interpreter',
];

export interface Feature {
  /** 'w<id>', 'r<id>' or 'n<id>': stable across tiles, for removing duplicates. */
  id: string;
  tags: Record<string, string>;
  /** Polygon rings, outer and inner together (even-odd fill), local meters. */
  rings: Ring[];
  /** Polyline, local meters. */
  line: Ring | null;
  /** Node ids along `line` (for building the street graph). */
  nodes: number[] | null;
  /** A point feature, or the center of a polygon (`out center`). */
  point: [number, number] | null;
}

interface OverpassGeom { lat: number; lon: number }
interface OverpassMember { type: string; ref: number; role: string; geometry?: OverpassGeom[] | null }
export interface OverpassElement {
  type: 'node' | 'way' | 'relation';
  id: number;
  lat?: number;
  lon?: number;
  center?: OverpassGeom;
  tags?: Record<string, string>;
  nodes?: number[];
  geometry?: OverpassGeom[] | null;
  members?: OverpassMember[];
}

/** Tags that make a closed way a line (a roundabout, a looped path) instead of an area. */
const LINEAR_KEYS = ['highway', 'waterway', 'barrier', 'railway'];

/**
 * Join open segments end to end into closed rings (multipolygon members come in pieces).
 * Segments that do not close are dropped.
 */
export function stitchRings(segments: Ring[]): Ring[] {
  const pool = segments.filter((s) => s.length >= 4).map((s) => s.slice());
  const rings: Ring[] = [];
  const same = (a: Ring, i: number, b: Ring, j: number) => a[i] === b[j] && a[i + 1] === b[j + 1];
  while (pool.length) {
    let cur = pool.pop()!;
    let grew = true;
    while (grew && !same(cur, 0, cur, cur.length - 2)) {
      grew = false;
      for (let k = 0; k < pool.length; k++) {
        const s = pool[k];
        const sl = s.length - 2, cl = cur.length - 2;
        if (same(cur, cl, s, 0)) cur = cur.concat(s.slice(2));
        else if (same(cur, cl, s, sl)) cur = cur.concat(reverse(s).slice(2));
        else if (same(cur, 0, s, sl)) cur = s.concat(cur.slice(2));
        else if (same(cur, 0, s, 0)) cur = reverse(s).concat(cur.slice(2));
        else continue;
        pool.splice(k, 1);
        grew = true;
        break;
      }
    }
    if (cur.length >= 8 && same(cur, 0, cur, cur.length - 2)) rings.push(cur);
  }
  return rings;
}

function reverse(r: Ring): Ring {
  const out: Ring = [];
  for (let i = r.length - 2; i >= 0; i -= 2) out.push(r[i], r[i + 1]);
  return out;
}

export function parseElements(elements: OverpassElement[], frame: Frame): Feature[] {
  const out: Feature[] = [];
  const flat = (g: OverpassGeom[]): Ring => {
    const r: Ring = [];
    for (const p of g) {
      const [x, y] = toLocal(frame, p.lon, p.lat);
      r.push(x, y);
    }
    return r;
  };
  for (const e of elements) {
    const tags = e.tags ?? {};
    const centre: [number, number] | null = e.center ? toLocal(frame, e.center.lon, e.center.lat) : null;
    if (e.type === 'node') {
      if (e.lat === undefined || e.lon === undefined) continue;
      out.push({ id: `n${e.id}`, tags, rings: [], line: null, nodes: null, point: toLocal(frame, e.lon, e.lat) });
    } else if (e.type === 'way') {
      const g = e.geometry;
      if (!g || g.length < 2) {
        if (centre) out.push({ id: `w${e.id}`, tags, rings: [], line: null, nodes: null, point: centre });
        continue;
      }
      const pts = flat(g);
      const closed = g.length >= 4 && g[0].lat === g[g.length - 1].lat && g[0].lon === g[g.length - 1].lon;
      const linear = LINEAR_KEYS.some((k) => k in tags) && tags.area !== 'yes';
      if (closed && !linear) out.push({ id: `w${e.id}`, tags, rings: [pts], line: null, nodes: null, point: centre });
      else out.push({ id: `w${e.id}`, tags, rings: [], line: pts, nodes: e.nodes ?? null, point: centre });
    } else if (e.type === 'relation') {
      const segs: Ring[] = [];
      for (const m of e.members ?? []) {
        if (m.type !== 'way' || !m.geometry || (m.role !== 'outer' && m.role !== 'inner' && m.role !== '')) continue;
        segs.push(flat(m.geometry));
      }
      const rings = segs.length ? stitchRings(segs) : [];
      if (rings.length || centre) out.push({ id: `r${e.id}`, tags, rings, line: null, nodes: null, point: centre });
    }
  }
  return out;
}

export function bboxText(b: [number, number, number, number]): string {
  return `${b[1].toFixed(5)},${b[0].toFixed(5)},${b[3].toFixed(5)},${b[2].toFixed(5)}`;
}

const HIGHWAYS = 'motorway|trunk|primary|secondary|tertiary|unclassified|residential|living_street|service|pedestrian|footway|path|cycleway|track|steps|bridleway|motorway_link|trunk_link|primary_link|secondary_link|tertiary_link';
const LANDUSE = 'residential|commercial|retail|industrial|recreation_ground|meadow|grass|forest|farmland|cemetery|religious|education|institutional|railway|reservoir|basin|port|landfill';
const LEISURE = 'park|nature_reserve|golf_course|pitch|playground|garden|common|sports_centre';
const AMENITIES = 'restaurant|cafe|bar|pub|fast_food|bank|pharmacy|library|marketplace|post_office|theatre|cinema|community_centre|townhall|clinic|doctors|ice_cream';

const head = '[out:json][timeout:120];';

export const queries = {
  buildings: (b: [number, number, number, number]) => `${head}way["building"](${bboxText(b)});out tags geom;`,
  roads: (b: [number, number, number, number]) =>
    `${head}way["highway"~"^(${HIGHWAYS})$"]["service"!~"^(driveway|parking_aisle|drive-through|emergency_access)$"](${bboxText(b)});out body geom;`,
  land: (b: [number, number, number, number]) => {
    const bb = bboxText(b);
    return `${head}(` +
      ['way', 'relation'].map((t) =>
        `${t}["landuse"~"^(${LANDUSE})$"](${bb});${t}["amenity"~"^(university|college|school|hospital|parking)$"](${bb});` +
        `${t}["leisure"~"^(${LEISURE})$"](${bb});${t}["boundary"~"^(protected_area|national_park)$"](${bb});` +
        `${t}["natural"~"^(water|wetland)$"](${bb});${t}["water"](${bb});` +
        `${t}["aeroway"~"^(aerodrome|runway)$"](${bb});${t}["industrial"="port"](${bb});` +
        `${t}["man_made"~"^(wastewater_plant|works)$"](${bb});${t}["power"="plant"](${bb});`).join('') +
      `way["waterway"~"^(river|stream|canal|ditch|drain)$"](${bb}););out tags geom;`;
  },
  pois: (b: [number, number, number, number]) => {
    const bb = bboxText(b);
    return `${head}(nwr["shop"](${bb});nwr["office"](${bb});nwr["amenity"~"^(${AMENITIES})$"](${bb}););out tags center;`;
  },
  services: (b: [number, number, number, number]) => {
    const bb = bboxText(b);
    return `${head}(nwr["amenity"~"^(hospital|fire_station|police|school|kindergarten|college)$"](${bb});nwr["healthcare"="hospital"](${bb});nwr["aeroway"="helipad"](${bb}););out tags geom;`;
  },
  bus: (b: [number, number, number, number]) => {
    const bb = bboxText(b);
    return `${head}(node["highway"="bus_stop"](${bb});node["public_transport"="platform"]["bus"="yes"](${bb}););out;`;
  },
};

export interface OverpassOptions {
  endpoints?: string[];
  fetchImpl?: typeof fetch;
  /** Milliseconds before one attempt is abandoned. */
  timeoutMs?: number;
  attempts?: number;
  onRetry?: (endpoint: string, reason: string) => void;
  sleep?: (ms: number) => Promise<void>;
}

/** The mirror that last answered, so later requests start there. */
let preferred = 0;

export async function overpass(query: string, opts: OverpassOptions = {}): Promise<OverpassElement[]> {
  const endpoints = opts.endpoints ?? OVERPASS_ENDPOINTS;
  const f = opts.fetchImpl ?? fetch;
  const attempts = opts.attempts ?? endpoints.length * 3;
  const sleep = opts.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  let last = 'no mirror answered';
  for (let k = 0; k < attempts; k++) {
    const url = endpoints[(preferred + k) % endpoints.length];
    try {
      const res = await f(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: `data=${encodeURIComponent(query)}`,
        signal: AbortSignal.timeout(opts.timeoutMs ?? 150_000),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      // A busy mirror answers 200 or 5xx with an HTML page that names the error.
      const text = await res.text();
      let body: { elements?: OverpassElement[]; remark?: string };
      try {
        body = JSON.parse(text);
      } catch {
        throw new Error(text.match(/Error<\/strong>:\s*([^<]+)/)?.[1]?.trim().slice(0, 120) ?? 'the answer was not JSON');
      }
      // A mirror that ran out of time or memory answers 200 with a remark and partial or no data.
      if (body.remark && /(timed out|out of memory|runtime error)/i.test(body.remark)) throw new Error(body.remark);
      if (!body.elements) throw new Error('no elements in the answer');
      preferred = (preferred + k) % endpoints.length;
      return body.elements;
    } catch (err) {
      last = err instanceof Error ? err.message : String(err);
      opts.onRetry?.(url, last);
      await sleep(Math.min(8000, 1000 * (k + 1)));
    }
  }
  throw new Error(`Overpass: every mirror failed (${last})`);
}

/** Split a lon/lat box into tiles no wider than `maxDeg` on a side. */
export function tileBox(b: [number, number, number, number], maxDeg: number): [number, number, number, number][] {
  const nx = Math.max(1, Math.ceil((b[2] - b[0]) / maxDeg)), ny = Math.max(1, Math.ceil((b[3] - b[1]) / maxDeg));
  const out: [number, number, number, number][] = [];
  for (let j = 0; j < ny; j++)
    for (let i = 0; i < nx; i++)
      out.push([b[0] + ((b[2] - b[0]) * i) / nx, b[1] + ((b[3] - b[1]) * j) / ny,
        b[0] + ((b[2] - b[0]) * (i + 1)) / nx, b[1] + ((b[3] - b[1]) * (j + 1)) / ny]);
  return out;
}

export interface OsmData {
  buildings: Feature[];
  roads: Feature[];
  land: Feature[];
  pois: Feature[];
  bus: Feature[];
  /** Hospitals, fire and police stations, helipads, schools and colleges. */
  services: Feature[];
}

export type Progress = (message: string, fraction: number) => void;

function unique(features: Feature[]): Feature[] {
  const seen = new Set<string>();
  return features.filter((f) => (seen.has(f.id) ? false : (seen.add(f.id), true)));
}

/** Everything the model needs from OSM. `progress` reports a fraction of this step (0-1). */
export async function fetchOsm(frame: Frame, progress: Progress, opts: OverpassOptions = {}, tileDeg = 0.07): Promise<OsmData> {
  const box = lonLatBox(frame);
  const tiles = tileBox(box, tileDeg);
  const total = tiles.length * 2 + 4;
  let done = 0;
  const step = (msg: string) => progress(msg, done++ / total);
  const run = async (q: string): Promise<Feature[]> =>
    parseElements(await overpass(q, { ...opts, onRetry: (e, r) => progress(`Retrying after ${new URL(e).host}: ${r}`, done / total) }), frame);
  const buildings: Feature[] = [], roads: Feature[] = [];
  for (let t = 0; t < tiles.length; t++) {
    step(`OpenStreetMap buildings, tile ${t + 1} of ${tiles.length}`);
    buildings.push(...(await run(queries.buildings(tiles[t]))));
    step(`OpenStreetMap streets, tile ${t + 1} of ${tiles.length}`);
    roads.push(...(await run(queries.roads(tiles[t]))));
  }
  step('OpenStreetMap land use, water and nuisances');
  const land = await run(queries.land(box));
  step('OpenStreetMap shops, offices and services');
  const pois = await run(queries.pois(box));
  step('OpenStreetMap hospitals, stations and schools');
  const services = await run(queries.services(box));
  step('OpenStreetMap bus stops');
  const bus = await run(queries.bus(box));
  progress('OpenStreetMap done', 1);
  return { buildings: unique(buildings), roads: unique(roads), land: unique(land), pois: unique(pois), bus: unique(bus), services: unique(services) };
}
