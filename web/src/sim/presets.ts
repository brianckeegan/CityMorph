import { ACCESS_CATEGORIES, ACCESS_HUBS_MAX, ACCESS_MINUTES, defaultAccess } from './overlays/access';
import { WATER_DEFAULTS, WATER_RANGE } from './overlays/waterSettings';
import { type CenterTier, GROWTH_DEFAULTS, type ClusterParams, type NetworkParams, type ScaffoldParams, Params, ProfileScalars, RELOCATABLE, RIGHTSIZE_REUSES, type RightsizeParams, type StreetOverlay } from '../types';

/** What a profile may set beyond the five scalars. Nested groups are merged over the defaults. */
export interface ProfileTweak {
  regionalCores?: number; townCenters?: number; neighborhoodCenters?: number; maxStories?: number; viewParks?: number;
  penalties?: { [K in keyof Params['penalties']]?: Partial<Params['penalties'][K]> };
  exposure?: Partial<Omit<Params['exposure'], 'nuisance'>> & { nuisance?: Partial<Params['exposure']['nuisance']> };
  retreat?: Partial<Params['retreat']>;
  natural?: Partial<Params['natural']>;
  network?: Partial<NetworkParams>;
  /** Multiplies the default four-step line budget. */
  budget?: number;
}

export type ProfileGroup = 'Balanced' | 'Landscape & safety' | 'Getting around' | 'Housing & land';

export interface Profile {
  label: string;
  group: ProfileGroup;
  blurb: string;
  /** The dashboard measure this profile is built to improve, in plain words ("Aims to raise ..."). */
  goal: string;
  scalars: ProfileScalars;
  tweak: ProfileTweak;
}

/**
 * The City Morph profiles: the four from the original Python package, plus six built around one
 * goal each. A profile names only what it changes; everything else returns to the defaults.
 */
export const PROFILES: Record<string, Profile> = {
  optimistic_courtyard_city: {
    label: 'Courtyard city', group: 'Balanced',
    blurb: 'Balanced intensification: perimeter-block courtyards around every center.',
    goal: 'Aims for a balance: no single measure is pushed at the others\u2019 expense.',
    scalars: { intensity: 1.1, green: 1.05, transit: 1.1, streetConversion: 1.0, terrainSensitivity: 1.0 },
    tweak: { regionalCores: 1, townCenters: 3, neighborhoodCenters: 8, maxStories: 5 },
  },
  transit_corridor_city: {
    label: 'Transit corridors', group: 'Getting around',
    blurb: 'Concentrates growth at a regional core and along frequent bus corridors.',
    goal: 'Aims to raise the share of residents near frequent transit.',
    scalars: { intensity: 1.2, green: 0.95, transit: 1.3, streetConversion: 1.15, terrainSensitivity: 0.95 },
    tweak: { regionalCores: 2, townCenters: 3, neighborhoodCenters: 5, maxStories: 7 },
  },
  bike_supergrid_city: {
    label: 'Bike supergrid', group: 'Getting around',
    blurb: 'Many small neighborhood centers on a reconnected street grid.',
    goal: 'Aims to raise the share of residents within a 5-minute walk of a center.',
    scalars: { intensity: 1.0, green: 1.1, transit: 1.0, streetConversion: 1.3, terrainSensitivity: 1.05 },
    tweak: { regionalCores: 0, townCenters: 3, neighborhoodCenters: 14, maxStories: 4 },
  },
  green_weave_first: {
    label: 'Green weave', group: 'Landscape & safety',
    blurb: 'Landscape first: wide creek setbacks, view parks, floodway retreat.',
    goal: 'Aims to raise green space per resident.',
    scalars: { intensity: 0.95, green: 1.3, transit: 0.9, streetConversion: 1.0, terrainSensitivity: 1.2 },
    tweak: { regionalCores: 1, townCenters: 2, neighborhoodCenters: 8, maxStories: 4, viewParks: 10,
      retreat: { flood: 0.5, fire: 0.25, nuisance: 0 } },
  },
  park_city: {
    label: 'Park city', group: 'Landscape & safety',
    blurb: 'Maximum green space: build compactly and taller to free land, then keep the freed land open.',
    goal: 'Aims to raise green acreage, green space per resident and the share of residents near a park.',
    scalars: { intensity: 1.3, green: 2.0, transit: 1.0, streetConversion: 1.0, terrainSensitivity: 1.4 },
    tweak: { regionalCores: 1, townCenters: 3, neighborhoodCenters: 8, maxStories: 7, viewParks: 20,
      natural: { floodway: true, prominence: true }, retreat: { flood: 0.5 } },
  },
  safe_ground: {
    label: 'Safe ground', group: 'Landscape & safety',
    blurb: 'Keeps homes off floodplains, wildfire-exposed land and land near nuisances, and moves some existing homes out of harm\u2019s way.',
    goal: 'Aims to lower the number of residents in the floodplain, on wildfire-exposed land and near nuisances.',
    scalars: { intensity: 1.1, green: 1.05, transit: 1.0, streetConversion: 1.0, terrainSensitivity: 1.2 },
    tweak: {
      penalties: { flood: { weight: 1, buffer: 100 }, fire: { weight: 1 }, nuisance: { weight: 1 } },
      retreat: { flood: 1, fire: 0.75, nuisance: 0.5 },
    },
  },
  transit_first: {
    label: 'Transit first', group: 'Getting around',
    blurb: 'Dense centers on a bigger, better-connected bus network, so most residents live near a stop.',
    goal: 'Aims to raise the share of residents near a bus stop and the number of centers big enough to support transit.',
    scalars: { intensity: 1.3, green: 1.0, transit: 1.6, streetConversion: 1.0, terrainSensitivity: 1.0 },
    tweak: { regionalCores: 2, townCenters: 6, neighborhoodCenters: 8, maxStories: 8,
      network: { generator: 'fourstep' }, budget: 1.6 },
  },
  fifteen_minute_city: {
    label: '15-minute city', group: 'Getting around',
    blurb: 'Daily needs within a short walk: many neighborhood centers, with streets reconnected to reach them.',
    goal: 'Aims to raise the share of residents within a 5-minute walk of a center.',
    scalars: { intensity: 1.1, green: 1.05, transit: 1.1, streetConversion: 1.4, terrainSensitivity: 1.0 },
    tweak: { regionalCores: 0, townCenters: 6, neighborhoodCenters: 16, maxStories: 5 },
  },
  missing_middle: {
    label: 'Missing middle', group: 'Housing & land',
    blurb: 'Duplexes, courtyard apartments and small mid-rise buildings spread across many centers, with no towers.',
    goal: 'Aims to raise homes per acre and the number of homes without building towers.',
    scalars: { intensity: 1.15, green: 1.0, transit: 1.0, streetConversion: 1.0, terrainSensitivity: 1.0 },
    tweak: { regionalCores: 0, townCenters: 3, neighborhoodCenters: 14, maxStories: 4 },
  },
  compact_low_carbon: {
    label: 'Compact & low-carbon', group: 'Housing & land',
    blurb: 'Tall, tight centers on frequent transit, so people need less land, pavement and driving.',
    goal: 'Aims to lower developed land and paved-over (impervious) cover per resident.',
    scalars: { intensity: 1.3, green: 1.0, transit: 1.4, streetConversion: 1.2, terrainSensitivity: 1.0 },
    tweak: { regionalCores: 2, townCenters: 3, neighborhoodCenters: 5, maxStories: 10 },
  },
};

/** Ranges of the sliders that were re-ranged to where they act (issue #105, from the #82 sweeps). */
export const INTENSITY_RANGE = { min: 0.3, max: 1.3 };
export const STORIES_RANGE = { min: 2, max: 10 };
export const FIRE_BUFFER_MAX = 1500;
/** The most of the residents in outlying low-density cells that consolidation moves (issue #116). */
export const CONSOLIDATION_MAX = 0.5;
/** The provocation side of that slider (issue #121): the most of the residents in the centers' walk sheds that move to the periphery. */
export const CONSOLIDATION_MIN = -0.25;
/** The provocation side of the growth target: the city may lose up to this share of today's residents. */
export const DECLINE_MAX = 0.25;
/** Aviation noise levels (dB) the data has contours for; any other threshold gives the same map as the band above it. */
export const NOISE_BANDS = [0, 45, 50, 55, 60, 70, 80] as const;

/** The lowest band at or above `db` (0, off, stays off; past the top is the top band): the same cells are exposed. */
export function snapNoise(db: number): number {
  if (!(db > 0)) return 0;
  return NOISE_BANDS.find((b) => b >= db) ?? NOISE_BANDS[NOISE_BANDS.length - 1];
}

/** Facilities relocated by default (issue #154): none. */
export const RELOCATE_DEFAULTS = (): Params['relocate'] => ({ airport: false, landfill: false, wastewater: false, power: false });
/** The right-sizing overlay's defaults (issue #128): off; a fifth of the city designated transform; freed land to green space. */
export const RIGHTSIZE_DEFAULTS: RightsizeParams = { on: false, threshold: 0.2, reuse: 'green' };
/** Street-space overlay (issue #126): the cell size and reclaim ranges, and the settings when it is switched on. */
export const STREET_CELL = { min: 250, max: 600, step: 50 } as const;
export const DEFAULT_STREET: StreetOverlay = { on: false, mode: 'filters', cellSize: 400, reclaim: 0.5 };

export function clampStreet(s: Partial<StreetOverlay> | undefined): StreetOverlay {
  const d = DEFAULT_STREET;
  return {
    on: s?.on === true,
    mode: s?.mode === 'superblocks' ? 'superblocks' : 'filters',
    cellSize: clampTo(Number.isFinite(s?.cellSize) ? s!.cellSize! : d.cellSize, STREET_CELL.min, STREET_CELL.max),
    reclaim: clampTo(Number.isFinite(s?.reclaim) ? s!.reclaim! : d.reclaim, 0, 1),
  };
}

/** Clustering overlay (issue #163): the ranges of its three settings, and the defaults (`pull` 0 is today). */
export const CLUSTER_RANGE = { pull: { min: -1, max: 1, step: 0.05 }, transit: { min: 0, max: 1, step: 0.05 }, reach: { min: 200, max: 2000, step: 100 } } as const;
export const DEFAULT_CLUSTER: ClusterParams = { pull: 0, transit: 0.7, reach: 800 };

export function clampCluster(c: Partial<ClusterParams> | undefined): ClusterParams {
  const d = DEFAULT_CLUSTER, r = CLUSTER_RANGE;
  const v = (x: number | undefined, k: keyof ClusterParams) => clampTo(Number.isFinite(x) ? x! : d[k], r[k].min, r[k].max);
  return { pull: v(c?.pull, 'pull'), transit: v(c?.transit, 'transit'), reach: v(c?.reach, 'reach') };
}

/** Frequent-transit scaffold (issue #160): all off by default. Siting has a slider and keep a switch; the prior has no control. Siting stops at 0.5: its effect levels off near 0.25. */
export const SCAFFOLD_RANGE = { siting: { min: 0, max: 0.5, step: 0.05 }, prior: { min: 0, max: 1, step: 0.05 } } as const;
export const DEFAULT_SCAFFOLD: ScaffoldParams = { siting: 0, prior: 0, keep: false };

export function clampScaffold(c: Partial<ScaffoldParams> | undefined): ScaffoldParams {
  const d = DEFAULT_SCAFFOLD, r = SCAFFOLD_RANGE;
  const v = (x: number | undefined, k: 'siting' | 'prior') => clampTo(Number.isFinite(x) ? x! : d[k], r[k].min, r[k].max);
  return { siting: v(c?.siting, 'siting'), prior: v(c?.prior, 'prior'), keep: c?.keep === true };
}

const clampTo = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/** Overlay settings (issue #129): the threshold to whole minutes in 10-20, the hub budget to whole units, a known mode, and at
 *  least one function counted. A parameter set from before the overlay gets the defaults. */
function clampAccess(p: Params): void {
  const a = (p.access ??= defaultAccess());
  const d = defaultAccess();
  a.on = a.on === true;
  a.mode = a.mode === 'bike' ? 'bike' : 'walk';
  a.minutes = Math.round(clampTo(Number.isFinite(a.minutes) ? a.minutes : d.minutes, ACCESS_MINUTES.min, ACCESS_MINUTES.max));
  a.hubs = Math.round(clampTo(Number.isFinite(a.hubs) ? a.hubs : d.hubs, 0, ACCESS_HUBS_MAX));
  a.categories ??= { ...d.categories };
  for (const c of ACCESS_CATEGORIES) a.categories[c] = a.categories[c] !== false;
  if (!ACCESS_CATEGORIES.some((c) => a.categories[c])) for (const c of ACCESS_CATEGORIES) a.categories[c] = true;
}

/** The water-led overlay's settings (issue #127), filled in for an older saved or shared set and brought inside their ranges. */
function clampWater(p: Params): void {
  const w = { ...WATER_DEFAULTS, ...p.water };
  const r = WATER_RANGE;
  p.water = {
    on: w.on === true,
    corridorWidth: clampTo(Number.isFinite(w.corridorWidth) ? w.corridorWidth : WATER_DEFAULTS.corridorWidth, r.corridorWidth.min, r.corridorWidth.max),
    capture: clampTo(Number.isFinite(w.capture) ? w.capture : WATER_DEFAULTS.capture, r.capture.min, r.capture.max),
    depave: clampTo(Number.isFinite(w.depave) ? w.depave : WATER_DEFAULTS.depave, r.depave.min, r.depave.max),
  };
}

/** Hand-placed centers and tier choices (issue #162): a list that is not one, or an entry that is not a place or a tier, is dropped. */
export function clampCenters(p: Params): void {
  const tier = (t: unknown): t is CenterTier => t === 'core' || t === 'town' || t === 'neighborhood';
  p.addedCenters = (Array.isArray(p.addedCenters) ? p.addedCenters : [])
    .filter((a) => a && Number.isFinite(a.x) && Number.isFinite(a.y) && tier(a.tier)).slice(0, MAX_ADDED);
  const t = p.centerTiers && typeof p.centerTiers === 'object' && !Array.isArray(p.centerTiers) ? p.centerTiers : {};
  p.centerTiers = Object.fromEntries(Object.entries(t).filter(([id, v]) => /^[achn]\d{1,8}$/.test(id) && tier(v)).slice(0, MAX_ADDED * 4));
}

/** Most hand-placed centers a plan takes. */
export const MAX_ADDED = 16;

/**
 * Bring settings that fall outside a control's current range back inside it (older saved or shared
 * settings, and scenarios). Mutates and returns `p`. Settings inside their ranges are never touched.
 */
export function clampParams(p: Params): Params {
  p.profile.intensity = clampTo(p.profile.intensity, INTENSITY_RANGE.min, INTENSITY_RANGE.max);
  p.maxStories = clampTo(Math.round(p.maxStories), STORIES_RANGE.min, STORIES_RANGE.max);
  p.exposure.fireBuffer = clampTo(p.exposure.fireBuffer ?? 0, 0, FIRE_BUFFER_MAX);
  p.exposure.noise = snapNoise(p.exposure.noise);
  p.consolidation = clampTo(p.consolidation ?? 0, CONSOLIDATION_MIN, CONSOLIDATION_MAX);
  p.hazardInto = clampTo(p.hazardInto ?? 0, 0, 1);
  p.concentration = clampTo(p.concentration ?? 0, 0, 1);
  clampCenters(p);
  p.parkingReform = clampTo(p.parkingReform ?? 0, 0, 1);
  const rl = p.relocate ?? (p.relocate = RELOCATE_DEFAULTS());
  for (const k of RELOCATABLE) rl[k] = rl[k] === true;
  const rs = p.rightsize ?? (p.rightsize = { ...RIGHTSIZE_DEFAULTS });
  rs.on = rs.on === true;
  rs.threshold = clampTo(Number.isFinite(rs.threshold) ? rs.threshold : RIGHTSIZE_DEFAULTS.threshold, 0, 1);
  if (!RIGHTSIZE_REUSES.includes(rs.reuse)) rs.reuse = RIGHTSIZE_DEFAULTS.reuse;
  clampAccess(p);
  clampWater(p);
  // Overlays are stackable and off by default; each clamps its own settings. Street space (#126):
  p.street = clampStreet(p.street);
  // Clustering (#163): always on; a pull of 0 is today.
  p.cluster = clampCluster(p.cluster);
  // Frequent-transit scaffold (#160): an experiment, off by default.
  p.scaffold = clampScaffold(p.scaffold);
  return p;
}

export const PROFILE_GROUPS: ProfileGroup[] = ['Balanced', 'Landscape & safety', 'Getting around', 'Housing & land'];

/** Slider step for the growth target: 1,000 under 50,000 residents, 5,000 under 500,000, then 10,000. */
export function targetStep(baselinePopulation: number): number {
  return baselinePopulation < 50_000 ? 1000 : baselinePopulation < 500_000 ? 5000 : 10_000;
}

/** The growth target's range: 20% to 200% of today's residents, in nice steps. (0, no growth, sits
 *  one step below the minimum on the slider.) */
export function targetRange(baselinePopulation: number): { min: number; max: number; step: number } {
  const step = targetStep(baselinePopulation);
  const min = Math.max(step, Math.round((0.2 * baselinePopulation) / step) * step);
  const max = Math.max(min + step, Math.round((2 * baselinePopulation) / step) * step);
  return { min, max, step };
}

/** The lowest growth target (a shrinking city, issue #121): -25% of today's residents, in steps. */
export function targetFloor(baselinePopulation: number): number {
  const step = targetStep(baselinePopulation);
  return -Math.floor((DECLINE_MAX * baselinePopulation) / step) * step;
}

/** Default growth: about a quarter of today's residents (Boulder: +25,000), on the slider's steps. */
export function defaultTarget(baselinePopulation: number): number {
  const { min, max, step } = targetRange(baselinePopulation);
  return Math.min(max, Math.max(min, Math.round((0.25 * baselinePopulation) / step) * step));
}

/** Default four-step line budget: about 1 km per 2,000 residents, in steps of 5 km. */
export function defaultBudget(baselinePopulation: number): number {
  return Math.min(250, Math.max(20, Math.round(baselinePopulation / 2000 / 5) * 5));
}

export function defaultParams(blueLine: number | null, baselinePopulation = 120_000): Params {
  const prof = PROFILES.optimistic_courtyard_city;
  return {
    plan: 'repair',
    growthMode: 'target',
    targetResidents: defaultTarget(baselinePopulation),
    profile: { ...prof.scalars },
    regionalCores: 1,
    townCenters: 3,
    neighborhoodCenters: 8,
    centerSiting: 'activity',
    excludedCenters: [],
    addedCenters: [],
    centerTiers: {},
    maxStories: 5,
    penalties: {
      flood: { weight: 0.9, buffer: 30 },
      stream: { weight: 0.8, buffer: 30 },
      lake: { weight: 0.8, buffer: 50 },
      slope: { weight: 0.7, buffer: 15 },
      hilltop: { weight: 0.5, buffer: 12 },
      views: { weight: 1 },
      fire: { weight: 0.6 },
      nuisance: { weight: 0.6 },
      quasi: { weight: 0.3, buffer: 150 },
      school: { weight: 1 },
    },
    exposure: {
      flood: 'floodway',
      fire: 'wildland',
      fireBuffer: 400,
      // Industrial land is off by default: retrofitting it is a core sprawl-repair move, and
      // OSM does not tell light industry from heavy.
      nuisance: { industry: 0, airport: 300, port: 300, landfill: 500, wastewater: 300, power: 300 },
      noise: 60,
    },
    blueLine: { enabled: blueLine != null, elevation: blueLine ?? 9999 },
    viewParks: 4,
    consolidation: 0,
    hazardInto: 0,
    concentration: 0,
    parkingReform: 0,
    relocate: RELOCATE_DEFAULTS(),
    rightsize: { ...RIGHTSIZE_DEFAULTS },
    access: defaultAccess(),
    water: { ...WATER_DEFAULTS },
    street: { ...DEFAULT_STREET },
    cluster: { ...DEFAULT_CLUSTER },
    scaffold: { ...DEFAULT_SCAFFOLD },
    retreat: { ...DEFAULT_RETREAT },
    mitigation: { measure: 'channel', reduction: 0, leveeFails: false, penalty: 0.25, fillOrder: 'populated' },
    clean: { keepInfrastructure: true, jobsPerHome: null, localBus: true, localStopSpacing: 400, pattern: 'square', bearing: null, irregularity: 0.6, blockHa: 1, arterial: 600 },
    growth: {
      model: 'aggregation', seeds: 3, seed: 1, ...GROWTH_DEFAULTS,
    },
    network: {
      generator: 'ot', decay: 2, budgetKm: defaultBudget(baselinePopulation),
      proximity: 2, attractors: 'centers', beta: 1.5, od: 'centers', topology: 0.5,
    },
    natural: { floodway: true, prominence: true },
  };
}

/**
 * Applies a profile over the default settings, so switching from any profile to any other leaves
 * the second profile's own settings. Kept as the user set them: the plan, the growth mode and target, the growth model, how
 * centers are sited, added and dropped, the clean slate's settings, flood mitigation, moving residents to centers, parking
 * reform, relocation, building into hazards, clustering, and the overlays.
 */
export function applyProfile(p: Params, key: string, baselinePopulation = 120_000): Params {
  const prof = PROFILES[key];
  const t = prof.tweak;
  const d = defaultParams(p.blueLine.enabled ? p.blueLine.elevation : null, baselinePopulation);
  const pen = { ...d.penalties };
  for (const k of Object.keys(t.penalties ?? {}) as (keyof Params['penalties'])[]) Object.assign(pen, { [k]: { ...pen[k], ...t.penalties![k] } });
  return {
    ...p,
    profile: { ...prof.scalars },
    regionalCores: t.regionalCores ?? d.regionalCores,
    townCenters: t.townCenters ?? d.townCenters,
    neighborhoodCenters: t.neighborhoodCenters ?? d.neighborhoodCenters,
    maxStories: t.maxStories ?? d.maxStories,
    viewParks: t.viewParks ?? d.viewParks,
    penalties: pen,
    exposure: { ...d.exposure, ...t.exposure, nuisance: { ...d.exposure.nuisance, ...t.exposure?.nuisance } },
    retreat: { ...d.retreat, ...t.retreat },
    natural: { ...d.natural, ...t.natural },
    network: { ...d.network, ...t.network, budgetKm: Math.round(d.network.budgetKm * (t.budget ?? 1)) },
    blueLine: { ...p.blueLine },
  };
}

/**
 * Copy `src` into `target` in place: nested settings objects are updated field by field, never
 * replaced, so controls that hold on to `params.network`, `params.penalties.flood` and the like
 * keep writing to the settings the model reads (issue #50). Arrays and typed arrays are replaced.
 */
export function assignInPlace<T extends object>(target: T, src: T): T {
  const t = target as Record<string, unknown>;
  for (const [k, v] of Object.entries(src)) {
    const cur = t[k];
    const plain = (x: unknown): x is Record<string, unknown> =>
      typeof x === 'object' && x !== null && !Array.isArray(x) && !ArrayBuffer.isView(x);
    if (plain(v) && plain(cur)) assignInPlace(cur, v);
    else t[k] = v;
  }
  return target;
}

const DEFAULT_RETREAT: Params['retreat'] = { flood: 0.25, fire: 0, nuisance: 0 };
