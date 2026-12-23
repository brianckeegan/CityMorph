/**
 * OpenStreetMap through the Overpass API, from the browser: query builders, a request loop that
 * falls back across mirrors, and a parser that turns Overpass JSON into local-meter features
 * (polygons with holes, lines, points). The mirror that last answered goes first; a failing mirror
 * backs off on its own (exponential, with jitter, honoring Retry-After) while the others are tried.
 */
import { type Frame, type Ring, lonLatBox, toLocal } from './geo';

/**
 * The one list of Overpass mirrors the browser build tries. It mirrors the pipeline's
 * `OVERPASS_ENDPOINTS` in pipeline/citymorph_pipeline/fetch.py: the same hosts, without the
 * `/interpreter` suffix there (a test checks that the two name the same hosts). The OSM France
 * mirror leads because it answered every query when the others failed or timed out (#135, #143).
 * Dropped as dead in live runs: overpass.kumi.systems ("open64: No such file or directory")
 * and maps.mail.ru (HTTP 504). The first entry is the cold-start default; after a success the
 * mirror that answered goes first (see `OverpassOptions.preferred`).
 */
export const OVERPASS_ENDPOINTS = [
  'https://overpass.openstreetmap.fr/api/interpreter',
  'https://overpass.private.coffee/api/interpreter',
  'https://overpass-api.de/api/interpreter',
  'https://lz4.overpass-api.de/api/interpreter',
  'https://z.overpass-api.de/api/interpreter',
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

/**
 * The everyday amenities the 15-minute city overlay counts (`am_*` fields), kind by kind. These are exactly the
 * pipeline's `KINDS` in pipeline/citymorph_pipeline/amenities.py (a test compares the two), in the same order: a
 * feature counts once, in the first kind that matches.
 */
export const AMENITY_KINDS: Record<string, Record<string, string[]>> = {
  am_grocery: {
    shop: ['supermarket', 'convenience', 'greengrocer', 'grocery', 'bakery', 'butcher', 'deli', 'general', 'farm'],
    amenity: ['marketplace'],
  },
  am_pharmacy: { amenity: ['pharmacy'], shop: ['chemist'] },
  am_clinic: { amenity: ['clinic', 'doctors', 'dentist'], healthcare: ['clinic', 'doctor', 'dentist', 'centre'] },
  am_library: { amenity: ['library'] },
  am_food: { amenity: ['cafe', 'restaurant', 'fast_food', 'bar', 'pub', 'ice_cream', 'food_court'] },
  am_culture: { amenity: ['cinema', 'theatre', 'arts_centre', 'community_centre'] },
};

/** Each OSM key with the union of its values over every kind: the pipeline's `TAGS`, and what the query asks for. */
export const AMENITY_TAGS: Record<string, string[]> = (() => {
  const out: Record<string, Set<string>> = {};
  for (const tags of Object.values(AMENITY_KINDS))
    for (const [k, vs] of Object.entries(tags)) for (const v of vs) (out[k] ??= new Set()).add(v);
  return Object.fromEntries(Object.keys(out).sort().map((k) => [k, [...out[k]].sort()]));
})();

/** The kind a feature counts in (`am_grocery`, ...), or null: the first kind with a matching tag, values compared in lower case. */
export function amenityKind(tags: Record<string, string>): string | null {
  for (const [name, keys] of Object.entries(AMENITY_KINDS))
    for (const [k, vs] of Object.entries(keys)) if (tags[k] !== undefined && vs.includes(tags[k].toLowerCase())) return name;
  return null;
}

/** What counts as civic and institutional land: the pipeline's `AMENITY`, `MILITARY` and `BUILDING` in civic.py (a test compares them). */
export const CIVIC_AMENITY: Record<'education' | 'health' | 'civic', string[]> = {
  education: ['school', 'kindergarten', 'college', 'university'],
  health: ['hospital', 'clinic'],
  civic: ['townhall', 'courthouse', 'library', 'fire_station', 'police', 'post_office', 'community_centre', 'social_facility'],
};
export const CIVIC_MILITARY = ['base', 'barracks', 'airfield', 'naval_base', 'office', 'training_area'];
export const CIVIC_BUILDING = ['civic', 'government', 'public'];

const head = '[out:json][timeout:120];';

type Box = [number, number, number, number];

/** The selectors of each layer, as the body of a union `( ... )`. */
const selectors = {
  // A building with a courtyard, or in several parts, is a multipolygon relation.
  buildings: (bb: string) => `way["building"](${bb});relation["building"]["type"="multipolygon"](${bb});`,
  land: (bb: string) =>
    ['way', 'relation'].map((t) =>
      `${t}["landuse"~"^(${LANDUSE})$"](${bb});${t}["amenity"~"^(university|college|school|hospital|parking)$"](${bb});` +
      `${t}["leisure"~"^(${LEISURE})$"](${bb});${t}["boundary"~"^(protected_area|national_park)$"](${bb});` +
      `${t}["natural"~"^(water|wetland)$"](${bb});${t}["water"](${bb});` +
      `${t}["aeroway"~"^(aerodrome|runway)$"](${bb});${t}["industrial"="port"](${bb});` +
      `${t}["man_made"~"^(wastewater_plant|works)$"](${bb});${t}["power"="plant"](${bb});`).join('') +
    `way["waterway"~"^(river|stream|canal|ditch|drain)$"](${bb});`,
  pois: (bb: string) => `nwr["shop"](${bb});nwr["office"](${bb});nwr["amenity"~"^(${AMENITIES})$"](${bb});`,
  services: (bb: string) =>
    `nwr["amenity"~"^(${Object.values(CIVIC_AMENITY).flat().join('|')})$"](${bb});nwr["healthcare"="hospital"](${bb});nwr["aeroway"="helipad"](${bb});` +
    `nwr["landuse"~"^(education|institutional|military)$"](${bb});nwr["office"="government"](${bb});` +
    `nwr["building"~"^(${CIVIC_BUILDING.join('|')})$"](${bb});nwr["military"~"^(${CIVIC_MILITARY.join('|')})$"](${bb});`,
  amenities: (bb: string) =>
    Object.entries(AMENITY_TAGS).map(([k, vs]) => `nwr["${k}"~"^(${vs.join('|')})$"](${bb});`).join(''),
  bus: (bb: string) => `node["highway"="bus_stop"](${bb});node["public_transport"="platform"]["bus"="yes"](${bb});`,
};

/**
 * What each layer asks Overpass to print from its named set (a layer's result depends on it, so merging keeps it). Shapes come in
 * two parts, because `out tags geom` leaves out a relation's members, and with them the outline of every multipolygon.
 */
const shapes = (set: string) => `way.${set};out tags geom;relation.${set};out geom;`;
const OUT: Record<TileLayer, (set: string) => string> = {
  buildings: shapes, land: shapes, services: (set) => `node.${set};out;${shapes(set)}`,
  pois: (set) => `.${set} out tags center;`, amenities: (set) => `.${set} out tags center;`, bus: (set) => `.${set} out;`,
};
const layerQuery = (l: TileLayer, b: Box) => `${head}(${selectors[l](bboxText(b))})->.${l};${OUT[l](l)}`;

/** The layers a merged tile query returns, in the order it prints them. */
export const TILE_LAYERS = ['buildings', 'land', 'pois', 'services', 'bus', 'amenities'] as const;
export type TileLayer = (typeof TILE_LAYERS)[number];

export const queries = {
  buildings: (b: Box) => layerQuery('buildings', b),
  roads: (b: Box) =>
    `${head}way["highway"~"^(${HIGHWAYS})$"]["service"!~"^(driveway|parking_aisle|drive-through|emergency_access)$"](${bboxText(b)});out body geom;`,
  land: (b: Box) => layerQuery('land', b),
  pois: (b: Box) => layerQuery('pois', b),
  services: (b: Box) => layerQuery('services', b),
  bus: (b: Box) => layerQuery('bus', b),
  /** The everyday amenities of `AMENITY_TAGS`, as points or polygon centers. */
  amenities: (b: Box) => layerQuery('amenities', b),
  /**
   * Buildings, land, POIs, services, bus stops and amenities in one request. Each layer is its own named set
   * with its own `out`, and a `count` element after each one marks where it ends, so the answer
   * splits back into exactly what the separate queries return (see `splitTile`).
   */
  tile: (b: Box) => {
    const bb = bboxText(b);
    return head + TILE_LAYERS.map((l) => `(${selectors[l](bb)})->.${l};`).join('') +
      TILE_LAYERS.map((l) => `${OUT[l](l)}.${l} out count;`).join('');
  },
};

/**
 * A merged answer that arrived whole but is not in the shape `queries.tile` asks for (a mirror that
 * ignores named sets or `out count`, say). Retrying cannot fix it, unlike a truncated answer.
 */
export class TileFormatError extends Error {}

/**
 * Split the answer to `queries.tile` into its layers, using the `count` markers after each.
 * Fewer markers than layers means the answer was cut short (an ordinary, retryable error);
 * markers in the wrong places, or none at all among elements, is a `TileFormatError`.
 */
export function splitTile(elements: OverpassElement[]): Record<TileLayer, OverpassElement[]> {
  const out = {} as Record<TileLayer, OverpassElement[]>;
  let cur: OverpassElement[] = [];
  let k = 0;
  for (const e of elements) {
    if ((e.type as string) === 'count') {
      if (k >= TILE_LAYERS.length) throw new TileFormatError('the merged answer has too many sections');
      out[TILE_LAYERS[k++]] = cur;
      cur = [];
    } else cur.push(e);
  }
  if (k === 0 && cur.length) throw new TileFormatError('the merged answer has no section markers');
  if (k === TILE_LAYERS.length && cur.length) throw new TileFormatError('the merged answer has elements after its last section');
  if (k !== TILE_LAYERS.length || cur.length) throw new Error('the merged answer is incomplete');
  return out;
}

export interface OverpassOptions {
  endpoints?: string[];
  fetchImpl?: typeof fetch;
  /** Milliseconds before one attempt is abandoned. */
  timeoutMs?: number;
  /** Mirror to try first (the one that last answered, remembered by the caller). */
  preferred?: string | null;
  /** Total milliseconds a request may spend (waiting included) before it gives up. */
  budgetMs?: number;
  /** First backoff for a mirror (doubles per consecutive failure, capped at `maxBackoffMs`). */
  baseBackoffMs?: number;
  maxBackoffMs?: number;
  /** Called before each attempt; `retries` counts failures so far in this request. */
  onAttempt?: (endpoint: string, retries: number) => void;
  /** Called after a failed attempt, with the wait before that mirror may be used again. */
  onRetry?: (endpoint: string, reason: string, info: { retries: number; waitMs: number }) => void;
  /** Called with the mirror that answered. */
  onSuccess?: (endpoint: string) => void;
  sleep?: (ms: number) => Promise<void>;
  now?: () => number;
  random?: () => number;
  /** Per-mirror failure state; shared between requests so a bad mirror stays penalized. */
  state?: MirrorState;
  /** Throws if an answer is unusable (for example a merged answer cut short); the attempt then counts as failed. */
  validate?: (elements: OverpassElement[]) => void;
}

export type MirrorState = Map<string, { fails: number; until: number }>;

const sharedState: MirrorState = new Map();
/** Fallback memory of the last good mirror, for callers that pass none. */
let lastGood: string | null = null;

/** A busy or rate-limited answer: wait, then try again. */
const BUSY = /(too busy|rate[_ ]limit|dispatcher_client|slot|too many requests|timed out|out of memory|runtime error)/i;

/** Parse a Retry-After header (seconds or an HTTP date) into milliseconds, or null. */
export function retryAfterMs(value: string | null | undefined, now: number): number | null {
  if (!value) return null;
  const secs = Number(value);
  if (Number.isFinite(secs)) return Math.max(0, secs * 1000);
  const t = Date.parse(value);
  return Number.isNaN(t) ? null : Math.max(0, t - now);
}

class AttemptError extends Error {
  constructor(message: string, readonly retryAfter: number | null = null, readonly fatal = false, readonly original?: Error) {
    super(message);
  }
}

export async function overpass(query: string, opts: OverpassOptions = {}): Promise<OverpassElement[]> {
  const endpoints = opts.endpoints ?? OVERPASS_ENDPOINTS;
  const f = opts.fetchImpl ?? fetch;
  const sleep = opts.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const now = opts.now ?? Date.now;
  const random = opts.random ?? Math.random;
  const state = opts.state ?? sharedState;
  const budget = opts.budgetMs ?? 8 * 60_000;
  const base = opts.baseBackoffMs ?? 2000, cap = opts.maxBackoffMs ?? 60_000;
  const start = now();
  const first = opts.preferred !== undefined ? opts.preferred : lastGood;
  const order = first && endpoints.includes(first) ? [first, ...endpoints.filter((e) => e !== first)] : endpoints.slice();
  let retries = 0;
  let last = 'no mirror answered';
  for (;;) {
    // The first mirror in order that is not backing off; if all are, wait for the soonest.
    const t = now();
    const ready = order.find((e) => (state.get(e)?.until ?? 0) <= t);
    if (!ready) {
      const wait = Math.min(...order.map((e) => state.get(e)!.until)) - t;
      if (t - start + wait > budget) break;
      await sleep(wait);
      continue;
    }
    opts.onAttempt?.(ready, retries);
    try {
      const els = await attempt(ready, query, f, opts.timeoutMs ?? 150_000, now(), opts.validate);
      state.delete(ready);
      lastGood = ready;
      opts.onSuccess?.(ready);
      return els;
    } catch (err) {
      last = err instanceof Error ? err.message : String(err);
      if (err instanceof AttemptError && err.fatal) throw err.original ?? new Error(`Overpass: ${last}`);
      const fails = (state.get(ready)?.fails ?? 0) + 1;
      const backoff = Math.min(cap, base * 2 ** (fails - 1)) * (0.5 + 0.5 * random());
      const waitMs = Math.max(backoff, err instanceof AttemptError ? err.retryAfter ?? 0 : 0);
      state.set(ready, { fails, until: now() + waitMs });
      retries++;
      opts.onRetry?.(ready, last, { retries, waitMs });
    }
    if (now() - start >= budget) break;
  }
  throw new Error(`Overpass: gave up after ${Math.round((now() - start) / 1000)} s and ${retries} failed attempts (${last})`);
}

async function attempt(url: string, query: string, f: typeof fetch, timeoutMs: number, t: number, validate?: (e: OverpassElement[]) => void): Promise<OverpassElement[]> {
  let res: Response;
  try {
    res = await f(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: `data=${encodeURIComponent(query)}`,
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (err) {
    throw new AttemptError(err instanceof Error ? err.message : String(err));
  }
  const after = retryAfterMs(res.headers.get('Retry-After'), t);
  if (res.status === 400) throw new AttemptError('the query was rejected (HTTP 400)', null, true);
  if (res.status === 429) throw new AttemptError('rate limited (HTTP 429)', after ?? 10_000);
  if (!res.ok) throw new AttemptError(`HTTP ${res.status}`, after);
  // A busy mirror answers 200 or 5xx with an HTML page that names the error.
  const text = await res.text();
  let body: { elements?: OverpassElement[]; remark?: string };
  try {
    body = JSON.parse(text);
  } catch {
    const msg = text.match(/Error<\/strong>:\s*([^<]+)/)?.[1]?.trim().slice(0, 120) ?? 'the answer was not JSON';
    throw new AttemptError(msg, after ?? (BUSY.test(msg) ? 5000 : null));
  }
  // A mirror that ran out of time or memory answers 200 with a remark and partial or no data.
  if (body.remark && BUSY.test(body.remark)) throw new AttemptError(body.remark, after ?? 5000);
  if (!body.elements) throw new AttemptError('no elements in the answer', after);
  try {
    validate?.(body.elements);
  } catch (err) {
    // A format rejection is not worth retrying: surface it to the caller as it is.
    if (err instanceof TileFormatError) throw new AttemptError(err.message, null, true, err);
    throw new AttemptError(err instanceof Error ? err.message : String(err), after);
  }
  return body.elements;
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
  /** Shops, clinics, libraries, food and drink and culture, by `AMENITY_TAGS` (the `am_*` counts). */
  amenities: Feature[];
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
  // Two requests per tile: roads, and everything else merged (see `queries.tile`).
  const total = tiles.length * 2;
  let done = 0;
  let label = '';
  const host = (u: string) => new URL(u).host;
  const step = (msg: string) => { label = msg; progress(msg, done++ / total); };
  const run = async (q: string, validate?: (e: OverpassElement[]) => void): Promise<OverpassElement[]> =>
    overpass(q, {
      ...opts,
      validate,
      onAttempt: (e, retries) => {
        opts.onAttempt?.(e, retries);
        progress(`${label} via ${host(e)}${retries ? `, retry ${retries}` : ''}`, done / total);
      },
      onRetry: (e, reason, info) => {
        opts.onRetry?.(e, reason, info);
        progress(`${host(e)}: ${reason}; retry ${info.retries} after ${Math.ceil(info.waitMs / 1000)} s`, done / total);
      },
    });
  const merged: Record<TileLayer, Feature[]> = { buildings: [], land: [], pois: [], services: [], bus: [], amenities: [] };
  const roads: Feature[] = [];
  // Set once a mirror returns a complete merged answer in the wrong format: from then on, the
  // separate per-layer queries are used for every tile, without spending the retry budget.
  let separate = false;
  for (let t = 0; t < tiles.length; t++) {
    step(`OpenStreetMap buildings, land, services and amenities, tile ${t + 1} of ${tiles.length}`);
    let layers: Record<TileLayer, OverpassElement[]> | null = null;
    if (!separate) {
      try {
        layers = splitTile(await run(queries.tile(tiles[t]), splitTile));
      } catch (err) {
        if (!(err instanceof TileFormatError)) throw err;
        separate = true;
        progress(`${err.message}; using separate queries for each layer`, done / total);
      }
    }
    if (!layers) {
      layers = {} as Record<TileLayer, OverpassElement[]>;
      for (const l of TILE_LAYERS) layers[l] = await run(queries[l](tiles[t]));
    }
    for (const l of TILE_LAYERS) merged[l].push(...parseElements(layers[l], frame));
    step(`OpenStreetMap streets, tile ${t + 1} of ${tiles.length}`);
    roads.push(...parseElements(await run(queries.roads(tiles[t])), frame));
  }
  progress('OpenStreetMap done', 1);
  return {
    buildings: unique(merged.buildings), roads: unique(roads), land: unique(merged.land),
    pois: unique(merged.pois), bus: unique(merged.bus), services: unique(merged.services), amenities: unique(merged.amenities),
  };
}
