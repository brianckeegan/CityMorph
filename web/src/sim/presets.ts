import type { Params, ProfileScalars } from '../types';

/**
 * The four CivicMorph profiles, carried over from the original Python package, now
 * expressed as presets for the regional sliders.
 */
export const PROFILES: Record<string, { label: string; blurb: string; scalars: ProfileScalars; tweak: Partial<Params> }> = {
  optimistic_courtyard_city: {
    label: 'Courtyard city',
    blurb: 'Balanced intensification: perimeter-block courtyards around every center.',
    scalars: { intensity: 1.1, green: 1.05, transit: 1.1, streetConversion: 1.0, terrainSensitivity: 1.0 },
    tweak: { regionalCores: 1, townCenters: 3, neighborhoodCenters: 8, maxStories: 5 },
  },
  transit_corridor_city: {
    label: 'Transit corridors',
    blurb: 'Concentrates growth at a regional core and along frequent bus corridors.',
    scalars: { intensity: 1.2, green: 0.95, transit: 1.3, streetConversion: 1.15, terrainSensitivity: 0.95 },
    tweak: { regionalCores: 2, townCenters: 3, neighborhoodCenters: 5, maxStories: 7 },
  },
  bike_supergrid_city: {
    label: 'Bike supergrid',
    blurb: 'Many small neighborhood centers on a reconnected street grid.',
    scalars: { intensity: 1.0, green: 1.1, transit: 1.0, streetConversion: 1.3, terrainSensitivity: 1.05 },
    tweak: { regionalCores: 0, townCenters: 3, neighborhoodCenters: 14, maxStories: 4 },
  },
  green_weave_first: {
    label: 'Green weave',
    blurb: 'Landscape first: wide creek setbacks, view parks, floodway retreat.',
    scalars: { intensity: 0.95, green: 1.3, transit: 0.9, streetConversion: 1.0, terrainSensitivity: 1.2 },
    tweak: { regionalCores: 1, townCenters: 2, neighborhoodCenters: 8, maxStories: 4, viewParks: 10,
      retreat: { flood: 0.5, fire: 0.25, nuisance: 0 } },
  },
};

/** Default growth: about a quarter of today's residents (Boulder: +30,000), in steps of 5,000. */
export function defaultTarget(baselinePopulation: number): number {
  return Math.max(5000, Math.round((0.25 * baselinePopulation) / 5000) * 5000);
}

/** Default four-step line budget: about 1 km per 2,000 residents, in steps of 5 km. */
export function defaultBudget(baselinePopulation: number): number {
  return Math.min(250, Math.max(20, Math.round(baselinePopulation / 2000 / 5) * 5));
}

export function defaultParams(blueLine: number | null, baselinePopulation = 120_000): Params {
  const prof = PROFILES.optimistic_courtyard_city;
  return {
    plan: 'repair',
    targetResidents: defaultTarget(baselinePopulation),
    profile: { ...prof.scalars },
    regionalCores: 1,
    townCenters: 3,
    neighborhoodCenters: 8,
    centerSiting: 'activity',
    excludedCenters: [],
    maxStories: 5,
    penalties: {
      flood: { weight: 0.9, buffer: 30 },
      stream: { weight: 0.8, buffer: 30 },
      lake: { weight: 0.8, buffer: 50 },
      slope: { weight: 0.7, buffer: 15 },
      hilltop: { weight: 0.5, buffer: 12 },
      views: { weight: 1, buffer: 0 },
      fire: { weight: 0.6, buffer: 0 },
      nuisance: { weight: 0.6, buffer: 0 },
    },
    exposure: {
      flood: 'floodway',
      fire: 'wildland',
      // Industrial land is off by default: retrofitting it is a core sprawl-repair move, and
      // OSM does not tell light industry from heavy.
      nuisance: { industry: 0, airport: 300, port: 300, landfill: 500, wastewater: 300, power: 300 },
      noise: 60,
    },
    blueLine: { enabled: blueLine != null, elevation: blueLine ?? 9999 },
    viewParks: 4,
    retreat: { ...DEFAULT_RETREAT },
    growth: { model: 'dla', stick: 0.35, eta: 1, alpha: 0.6, lambda: 3, seeds: 3, seed: 1 },
    network: {
      generator: 'ot', decay: 2, budgetKm: defaultBudget(baselinePopulation),
      proximity: 2, attractors: 'centers', beta: 1.5, od: 'centers',
    },
    natural: { floodway: true, prominence: true },
  };
}

export function applyProfile(p: Params, key: string): Params {
  const prof = PROFILES[key];
  return { ...p, retreat: { ...DEFAULT_RETREAT }, ...prof.tweak, profile: { ...prof.scalars } };
}

const DEFAULT_RETREAT: Params['retreat'] = { flood: 0.25, fire: 0, nuisance: 0 };
