/**
 * Share a view by link (issue #92).
 *
 * The link is the page address with the city in `?city=` and everything that differs from the
 * defaults in the hash: `#v1=<base64url of a small JSON object>`. Only differences are stored, so an
 * unchanged view has no hash at all and a few changed sliders give a short one. Opening a link applies
 * the state on top of the city's defaults; it never writes to the visitor's stored settings.
 *
 * Decoding is defensive: input that is not valid base64url JSON, a different version, unknown keys and
 * values of the wrong type are ignored, and numbers are clamped to the range of the control they set
 * (SETTINGS below, one row per setting; a test keeps it in step with the default settings).
 *
 * This module is pure (no DOM, no storage), so it is tested directly.
 */
import { WATER_RANGE } from './sim/overlays/waterSettings';
import { CONSOLIDATION_MAX, CONSOLIDATION_MIN, FIRE_BUFFER_MAX, INTENSITY_RANGE, PROFILES, SCAFFOLD_RANGE, STORIES_RANGE } from './sim/presets';
import { ACCESS_HUBS_MAX, ACCESS_MINUTES } from './sim/overlays/access';
import type { Params } from './types';

/** Prefix of the hash for this version of the format. A new format gets a new prefix; old links keep working. */
export const HASH_KEY = 'v1';

export type Json = number | string | boolean | null | Json[] | { [k: string]: Json };

/** The experience levels, by one-letter code in the link. Mirrors ui/levels.ts without importing the DOM. */
const LEVEL_CODES = { b: 'beginner', i: 'intermediate', a: 'advanced' } as const;
export type ShareLevel = (typeof LEVEL_CODES)[keyof typeof LEVEL_CODES];

/** The map colors, as the toolbar offers them. */
export const LAYERS = ['zones', 'sectors', 'change', 'domains', 'penalty', 'suitability', 'siting', 'hazards', 'access', 'water', 'none'] as const;
export type ShareLayer = (typeof LAYERS)[number];

/** A city built in the visitor's browser can be rebuilt from its OpenStreetMap place. */
export interface LiveRecipe {
  /** `relation`, `way` or `node` (OpenStreetMap). */
  osmType: 'relation' | 'way' | 'node';
  osmId: number;
  name: string;
}

export interface ShareCamera {
  /** The point looked at, local meters east and north of the extent's south-west corner. */
  x: number;
  y: number;
  /** Degrees clockwise from north, tilt from straight down (degrees), and the distance to the target (m). */
  bearing: number;
  tilt: number;
  distance: number;
}

/** What a link carries. Every field is optional: absent means "the default". */
export interface ShareState {
  /** Settings that differ from the defaults, by dotted path, e.g. `penalties.flood.weight`. */
  params: Record<string, Json>;
  /** The profile chosen in the scenario list (the settings it implies are in `params`). */
  profile?: string;
  layer?: ShareLayer;
  /** Showing today's city rather than the plan. */
  today?: boolean;
  level?: ShareLevel;
  camera?: ShareCamera;
  live?: LiveRecipe;
}

/** What decoding needs to know about the city, to clamp values to its ranges. */
export interface ShareContext {
  /** The largest growth target the slider offers for this city (residents). */
  targetMax: number;
  /** The smallest (a shrinking city, a negative number or 0): the provocation side of the target (issue #121). */
  targetMin: number;
  /** Extent of the city's grid, meters. */
  width: number;
  height: number;
}

export const DEFAULT_PROFILE = 'optimistic_courtyard_city';

// ------------------------------------------------------------------------------------ the settings

type Spec =
  | { t: 'num'; min: number; max: number; int?: boolean; nullable?: boolean }
  | { t: 'bool' }
  | { t: 'enum'; of: readonly string[] }
  | { t: 'ids' }
  | { t: 'seeds' }
  | { t: 'centers' }
  | { t: 'tiers' };

const num = (min: number, max: number, int = false, nullable = false): Spec => ({ t: 'num', min, max, int, nullable });
const bool: Spec = { t: 'bool' };
const en = (...of: string[]): Spec => ({ t: 'enum', of });
const weight = num(0, 1);

/** Every setting a link can carry, with the range of the control that sets it. */
export const SETTINGS: Record<string, Spec> = {
  plan: en('repair', 'clean', 'growth'),
  growthMode: en('target', 'buildout'),
  targetResidents: num(0, 0), // the range is the city's (ShareContext.targetMin and targetMax)
  calibrateCensus: bool,
  consolidation: num(CONSOLIDATION_MIN, CONSOLIDATION_MAX),
  hazardInto: num(0, 1),
  concentration: num(0, 1),
  'relocate.airport': bool, 'relocate.landfill': bool, 'relocate.wastewater': bool, 'relocate.power': bool,
  parkingReform: num(0, 1),
  'rightsize.on': bool, 'rightsize.threshold': num(0, 1), 'rightsize.reuse': en('green', 'water', 'productive', 'mixed'),
  // Overlay: the 15-minute city (#129).
  'access.on': bool, 'access.minutes': num(ACCESS_MINUTES.min, ACCESS_MINUTES.max, true), 'access.mode': en('walk', 'bike'),
  'access.hubs': num(0, ACCESS_HUBS_MAX, true),
  'access.categories.living': bool, 'access.categories.working': bool, 'access.categories.commerce': bool,
  'access.categories.health': bool, 'access.categories.education': bool, 'access.categories.recreation': bool,
  'water.on': bool,
  'water.corridorWidth': num(WATER_RANGE.corridorWidth.min, WATER_RANGE.corridorWidth.max),
  'water.capture': num(WATER_RANGE.capture.min, WATER_RANGE.capture.max),
  'water.depave': num(WATER_RANGE.depave.min, WATER_RANGE.depave.max),
  'street.on': bool, 'street.mode': en('filters', 'superblocks'),
  'street.cellSize': num(250, 600), 'street.reclaim': num(0, 1),
  // Overlay: clustering (#163).
  'cluster.pull': num(-1, 1), 'cluster.transit': num(0, 1), 'cluster.reach': num(200, 2000),
  // Today's frequent transit as a scaffold (#160). The prior is an experiment with no control, shared like any setting.
  'scaffold.siting': num(SCAFFOLD_RANGE.siting.min, SCAFFOLD_RANGE.siting.max), 'scaffold.prior': num(0, 1), 'scaffold.keep': bool,
  'profile.intensity': num(INTENSITY_RANGE.min, INTENSITY_RANGE.max),
  'profile.green': num(0.5, 2),
  'profile.transit': num(0.6, 1.6),
  'profile.streetConversion': num(0.6, 1.6),
  'profile.terrainSensitivity': num(0.5, 1.5),
  regionalCores: num(0, 2, true),
  townCenters: num(0, 6, true),
  neighborhoodCenters: num(0, 16, true),
  centerSiting: en('activity', 'terrain', 'blend'),
  excludedCenters: { t: 'ids' },
  addedCenters: { t: 'centers' },
  centerTiers: { t: 'tiers' },
  maxStories: num(STORIES_RANGE.min, STORIES_RANGE.max, true),
  'penalties.flood.weight': weight, 'penalties.flood.buffer': num(0, 200),
  'penalties.stream.weight': weight, 'penalties.stream.buffer': num(0, 200),
  'penalties.lake.weight': weight, 'penalties.lake.buffer': num(0, 250),
  'penalties.slope.weight': weight, 'penalties.slope.buffer': num(5, 30),
  'penalties.hilltop.weight': weight, 'penalties.hilltop.buffer': num(3, 40),
  'penalties.views.weight': weight, 'penalties.views.buffer': num(0, 0),
  'penalties.fire.weight': weight, 'penalties.fire.buffer': num(0, 0),
  'penalties.nuisance.weight': weight, 'penalties.nuisance.buffer': num(0, 0),
  'penalties.quasi.weight': weight, 'penalties.quasi.buffer': num(0, 500),
  'penalties.school.weight': weight, 'penalties.school.buffer': num(0, 0),
  'exposure.flood': en('floodway', '100yr', '500yr'),
  'exposure.fire': en('wildland', 'exposed'),
  'exposure.fireBuffer': num(0, FIRE_BUFFER_MAX),
  'exposure.nuisance.industry': num(0, 1000), 'exposure.nuisance.airport': num(0, 1000),
  'exposure.nuisance.port': num(0, 1000), 'exposure.nuisance.landfill': num(0, 1000),
  'exposure.nuisance.wastewater': num(0, 1000), 'exposure.nuisance.power': num(0, 1000),
  'exposure.noise': num(0, 80),
  'blueLine.enabled': bool, 'blueLine.elevation': num(0, 6000),
  viewParks: num(0, 20, true),
  'retreat.flood': weight, 'retreat.fire': weight, 'retreat.nuisance': weight,
  'mitigation.measure': en('channel', 'levee', 'detention', 'fill', 'restoration'),
  'mitigation.reduction': weight, 'mitigation.leveeFails': bool, 'mitigation.penalty': weight,
  'mitigation.fillOrder': en('populated', 'farthest'),
  'clean.keepInfrastructure': bool, 'clean.jobsPerHome': num(0.7, 2, false, true),
  'clean.localBus': bool, 'clean.localStopSpacing': num(200, 800),
  'clean.pattern': en('square', 'rotated', 'hex', 'triangular', 'voronoi', 'terrain', 'superblock'),
  'clean.bearing': num(-45, 45, false, true), 'clean.irregularity': num(0.05, 1),
  'clean.blockHa': num(0.5, 2), 'clean.arterial': num(400, 800),
  'growth.model': en('aggregation', 'annealing', 'gravity'),
  'growth.seeds': num(1, 8, true), 'growth.seed': num(0, 2147483647, true), 'growth.runs': num(1, 8, true),
  'growth.directedness': weight, 'growth.stick': weight, 'growth.gravity': weight, 'growth.spring': weight,
  'growth.coupling': num(0, 2), 'growth.temperature': num(0.05, 1.5),
  'growth.manual': { t: 'seeds' },
  'network.generator': en('fourstep', 'slime', 'ot'),
  'network.decay': num(0.5, 3), 'network.budgetKm': num(10, 300),
  'network.proximity': num(1, 5, true), 'network.attractors': en('centers', 'density'),
  'network.beta': num(1, 1.95), 'network.od': en('centers', 'distributed'), 'network.topology': weight,
  'natural.floodway': bool, 'natural.prominence': bool,
};

const MAX_IDS = 64;
const MAX_SEEDS = 16;
const MAX_ADDED = 16;
const TIERS = ['core', 'town', 'neighborhood'];
const MAX_HASH = 12_000;

/** The settings as dotted-path leaves (arrays and null count as leaves). */
export function flatten(value: unknown, prefix = '', out: Record<string, Json> = {}): Record<string, Json> {
  // `centerTiers` is one setting, a map from center ids to tiers: not a nest of settings.
  if (value !== null && typeof value === 'object' && !Array.isArray(value) && prefix !== 'centerTiers') {
    for (const [k, v] of Object.entries(value)) if (v !== undefined) flatten(v, prefix ? `${prefix}.${k}` : k, out);
  } else out[prefix] = value as Json;
  return out;
}

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
const round = (v: number, digits = 4) => +v.toFixed(digits);

/** The settings that differ from the defaults, by dotted path (only those a link can carry). */
export function diffParams(params: Params, defaults: Params): Record<string, Json> {
  const now = flatten(params), base = flatten(defaults);
  const out: Record<string, Json> = {};
  for (const key of Object.keys(SETTINGS)) {
    const v = key in now ? now[key] : null;
    const d = key in base ? base[key] : null;
    if (!same(v, d) && !(key === 'growth.manual' && !(v as unknown[] | null)?.length && !(d as unknown[] | null)?.length))
      out[key] = typeof v === 'number' ? round(v, 6) : v;
  }
  return out;
}

/** One value, made to fit its control; `undefined` when it cannot be (wrong type, unknown choice). */
export function clampValue(spec: Spec, v: unknown, ctx: ShareContext, key = ''): Json | undefined {
  switch (spec.t) {
    case 'bool':
      return typeof v === 'boolean' ? v : undefined;
    case 'enum':
      return typeof v === 'string' && spec.of.includes(v) ? v : undefined;
    case 'num': {
      if (v === null) return spec.nullable ? null : undefined;
      if (typeof v !== 'number' || !Number.isFinite(v)) return undefined;
      const max = key === 'targetResidents' ? Math.max(0, ctx.targetMax) : spec.max;
      const min = key === 'targetResidents' ? Math.min(0, ctx.targetMin) : spec.min;
      const c = Math.min(max, Math.max(min, v));
      return spec.int ? Math.round(c) : c;
    }
    case 'ids': {
      if (!Array.isArray(v)) return undefined;
      const ids = v.filter((x): x is string => typeof x === 'string' && /^[achn]\d{1,8}$/.test(x));
      return [...new Set(ids)].slice(0, MAX_IDS);
    }
    case 'centers': {
      if (!Array.isArray(v)) return undefined;
      const added: Json[] = [];
      for (const a of v.slice(0, MAX_ADDED)) {
        const o = a as { x?: unknown; y?: unknown; tier?: unknown } | null;
        if (!o || typeof o.x !== 'number' || typeof o.y !== 'number' || !Number.isFinite(o.x) || !Number.isFinite(o.y)) continue;
        if (typeof o.tier !== 'string' || !TIERS.includes(o.tier)) continue;
        added.push({ x: Math.min(ctx.width, Math.max(0, round(o.x, 1))), y: Math.min(ctx.height, Math.max(0, round(o.y, 1))), tier: o.tier });
      }
      return added;
    }
    case 'tiers': {
      if (v === null || typeof v !== 'object' || Array.isArray(v)) return undefined;
      const tiers: Record<string, Json> = {};
      for (const [id, t] of Object.entries(v).slice(0, MAX_ADDED * 4))
        if (/^[achn]\d{1,8}$/.test(id) && typeof t === 'string' && TIERS.includes(t)) tiers[id] = t;
      return tiers;
    }
    case 'seeds': {
      if (v === null) return null;
      if (!Array.isArray(v)) return undefined;
      const seeds: Json[] = [];
      for (const s of v.slice(0, MAX_SEEDS)) {
        const o = s as { x?: unknown; y?: unknown; core?: unknown } | null;
        if (!o || typeof o.x !== 'number' || typeof o.y !== 'number' || !Number.isFinite(o.x) || !Number.isFinite(o.y)) continue;
        seeds.push({ x: Math.min(ctx.width, Math.max(0, round(o.x, 1))), y: Math.min(ctx.height, Math.max(0, round(o.y, 1))), core: o.core === true });
      }
      return seeds.length ? seeds : null;
    }
  }
}

/** Keep the settings a link may carry, clamped to their ranges; drop the rest. */
export function cleanParams(raw: unknown, ctx: ShareContext): Record<string, Json> {
  const out: Record<string, Json> = {};
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) return out;
  for (const [key, v] of Object.entries(raw)) {
    if (!Object.prototype.hasOwnProperty.call(SETTINGS, key)) continue;
    const c = clampValue(SETTINGS[key], v, ctx, key);
    if (c !== undefined) out[key] = c;
  }
  return out;
}

/** Write cleaned settings into `params` in place (controls hold on to the nested objects). */
export function applyParams(params: Params, diff: Record<string, Json>): void {
  for (const [key, value] of Object.entries(diff)) {
    const path = key.split('.');
    let at = params as unknown as Record<string, unknown>;
    for (let i = 0; i < path.length - 1; i++) {
      const next = at[path[i]];
      if (next === null || typeof next !== 'object') { at = {}; break; }
      at = next as Record<string, unknown>;
    }
    at[path[path.length - 1]] = value;
  }
}

// ------------------------------------------------------------------------------------ the link

function toBase64Url(text: string): string {
  const bytes = new TextEncoder().encode(text);
  let bin = '';
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function fromBase64Url(s: string): string {
  const b64 = s.replace(/-/g, '+').replace(/_/g, '/');
  const bin = atob(b64 + '='.repeat((4 - (b64.length % 4)) % 4));
  return new TextDecoder('utf-8', { fatal: true }).decode(Uint8Array.from(bin, (c) => c.charCodeAt(0)));
}

/** Whether a state is the defaults (and so needs no hash). */
export function isEmpty(s: ShareState): boolean {
  return !Object.keys(s.params).length && !s.profile && !s.layer && !s.today && !s.level && !s.camera && !s.live;
}

/** The hash for a state, without the leading `#`; empty for the defaults. */
export function encodeState(s: ShareState): string {
  if (isEmpty(s)) return '';
  const o: Record<string, Json> = {};
  if (Object.keys(s.params).length) o.p = s.params;
  if (s.profile && s.profile !== DEFAULT_PROFILE) o.f = s.profile;
  // Zones is written too: a link without a layer is a link from before #133, when zones was the default and
  // so was left out; it still opens on zones, whatever the opener's own default map is.
  if (s.layer) o.l = s.layer;
  if (s.today) o.e = 't';
  if (s.level) o.u = s.level[0];
  if (s.camera) {
    const c = s.camera;
    o.c = [Math.round(c.x), Math.round(c.y), Math.round(c.bearing * 10) / 10, Math.round(c.tilt * 10) / 10, Math.round(c.distance)];
  }
  if (s.live) o.b = [s.live.osmType[0], s.live.osmId, s.live.name];
  if (!Object.keys(o).length) return '';
  return `${HASH_KEY}=${toBase64Url(JSON.stringify(o))}`;
}

const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

/**
 * The state in a hash (with or without the leading `#`), or null when there is none or it cannot be
 * read. Never throws. Unknown keys are ignored and values are clamped to the controls' ranges.
 */
export function decodeState(hash: string, ctx: ShareContext): ShareState | null {
  try {
    const h = hash.replace(/^#/, '');
    if (!h || h.length > MAX_HASH) return null;
    const mine = h.split('&').find((part) => part.startsWith(`${HASH_KEY}=`));
    if (!mine) return null;
    const raw = JSON.parse(fromBase64Url(mine.slice(HASH_KEY.length + 1))) as unknown;
    if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) return null;
    const o = raw as Record<string, unknown>;
    const s: ShareState = { params: cleanParams(o.p, ctx) };
    if (typeof o.f === 'string' && Object.prototype.hasOwnProperty.call(PROFILES, o.f)) s.profile = o.f;
    if (typeof o.l === 'string' && (LAYERS as readonly string[]).includes(o.l)) s.layer = o.l as ShareLayer;
    if (o.e === 't') s.today = true;
    if (typeof o.u === 'string' && Object.prototype.hasOwnProperty.call(LEVEL_CODES, o.u)) s.level = LEVEL_CODES[o.u as keyof typeof LEVEL_CODES];
    if (Array.isArray(o.c) && o.c.length === 5 && o.c.every(finite)) {
      const [x, y, bearing, tilt, distance] = o.c as number[];
      s.camera = {
        x: Math.min(ctx.width, Math.max(0, x)), y: Math.min(ctx.height, Math.max(0, y)),
        bearing: ((bearing % 360) + 360) % 360, tilt: Math.min(80, Math.max(0, tilt)),
        distance: Math.min(Math.max(ctx.width, ctx.height) * 2.2, Math.max(150, distance)),
      };
    }
    if (Array.isArray(o.b) && o.b.length === 3) {
      const [t, id, name] = o.b as unknown[];
      const type = ({ r: 'relation', w: 'way', n: 'node' } as const)[t as 'r'];
      if (type && finite(id) && Number.isInteger(id) && id > 0 && typeof name === 'string')
        s.live = { osmType: type, osmId: id, name: name.slice(0, 80) };
    }
    return s;
  } catch {
    return null; // not base64url, not JSON, not UTF-8: ignore the hash
  }
}

/** The slug a live city built from this recipe gets (see live/build.ts `slugOf`). */
export const liveSlug = (r: LiveRecipe): string => `live-${r.osmType[0]}${r.osmId}`;

/** The recipe a live slug (`live-r12345`) was built from, or null for other slugs. */
export function recipeOfSlug(slug: string, name = ''): LiveRecipe | null {
  const m = /^live-([rwn])(\d{1,12})$/.exec(slug);
  if (!m) return null;
  return { osmType: ({ r: 'relation', w: 'way', n: 'node' } as const)[m[1] as 'r'], osmId: Number(m[2]), name };
}

/** The full link: this page with `?city=` and the hash. */
export function buildLink(base: string, slug: string, s: ShareState): string {
  const url = new URL(base);
  url.hash = '';
  url.search = '';
  url.searchParams.set('city', slug);
  const hash = encodeState(s);
  return hash ? `${url.toString()}#${hash}` : url.toString();
}

/** Whether a number is the same to within the precision a link keeps (for deciding if the camera moved). */
export function cameraMoved(a: ShareCamera, b: ShareCamera): boolean {
  return Math.hypot(a.x - b.x, a.y - b.y) > 20 || Math.abs(a.distance - b.distance) > 20
    || Math.abs(((a.bearing - b.bearing + 540) % 360) - 180) > 0.5 || Math.abs(a.tilt - b.tilt) > 0.5;
}
