/** The planning standards every plan shares: what each transect zone allows, how far its rings reach, and household and job sizes. */

import { type CenterTier, FloorWhy, Zone } from '../types';

/** Urban standards per transect zone (gross figures over a whole 1-ha cell incl. streets). */
export const ZONE_STANDARDS: Record<number, { far: number; stories: number; coverage: number; resShare: number }> = {
  [Zone.T3]: { far: 0.45, stories: 3, coverage: 0.35, resShare: 1.0 },
  [Zone.T4]: { far: 1.1, stories: 4, coverage: 0.45, resShare: 0.9 },
  [Zone.T5]: { far: 2.2, stories: 6, coverage: 0.55, resShare: 0.75 },
  [Zone.T6]: { far: 3.6, stories: 10, coverage: 0.6, resShare: 0.6 },
};

/** Stories of a typical new building, given the most its zone allows: four fifths of it. Repair works out footprints from this. */
export const typicalStories = (most: number): number => Math.max(most * 0.8, 1);

/** Pedestrian-shed reach (m of walking) that defines each zone ring, by center tier. */
export const RINGS: Record<CenterTier, { t6: number; t5: number; t4: number; reach: number; weight: number }> = {
  core: { t6: 300, t5: 650, t4: 1100, reach: 1600, weight: 1.0 },
  town: { t6: 0, t5: 400, t4: 800, reach: 1200, weight: 0.85 },
  neighborhood: { t6: 0, t5: 120, t4: 400, reach: 600, weight: 0.6 },
};

/** What decides which sites fill first in sprawl repair: the weights of a cell's score, the last one taken off. Judgments, not fitted to data. */
export const SITE_WEIGHTS = { access: 0.42, transit: 0.2, potential: 0.28, connectivity: 0.1, penalty: 0.5 };

/** Home size (m2), people per new home and per home today, and floor area per job (m2). */
export const HOUSING = { unitSize: 85, householdSize: 2.1, baselineHouseholdSize: 2.3, m2PerJob: 45 };
/** Floor area (m2) of homes per new resident. */
export const PER_RESIDENT = HOUSING.unitSize / HOUSING.householdSize;
/** Height of a story (m). */
export const FLOOR_H = 3.3;

/** An acre in square meters. */
export const ACRE = 4046.86;

/** Width (m) of today's streets by class, as the city data draws them. Paths have none. */
export const STREET_WIDTH = { arterial: 22, collector: 15, local: 11 } as const;

/** Street right-of-way as a share of each hectare, by zone (grid of 100 m or 200 m blocks). */
export const STREET_SHARE: Record<number, number> = { [Zone.T3]: 0.17, [Zone.T4]: 0.24, [Zone.T5]: 0.25, [Zone.T6]: 0.26 };

/**
 * Planned gross FAR per transect zone for new neighborhoods: typical, not maximum,
 * intensity. With `RES_SHARE` and `HOUSING.unitSize`, about 7, 19, 29 and 42 homes per gross acre in T3-T6.
 */
export const PLANNED_FAR: Record<number, number> = { [Zone.T3]: 0.15, [Zone.T4]: 0.5, [Zone.T5]: 1.1, [Zone.T6]: 2.2 };

/** Residential share of floor area by zone in a new city: complete, mixed-use centers. It is lower than a repair plan's
 *  (`ZONE_STANDARDS.resShare`), because a new city must also house the jobs that repair finds already there. No source for either. */
export const RES_SHARE: Record<number, number> = { [Zone.T3]: 0.95, [Zone.T4]: 0.8, [Zone.T5]: 0.55, [Zone.T6]: 0.4 };

/** Civic green at each neighborhood center (m2). */
export const CIVIC_GREEN = 3000;

/** Development penalties at which a cell's zone is capped (#186). Above `midRise` it is T4 at most and above `reserve` T3 at most.
 *  New cities build nothing at `reserve` or more; a repair plan reserves land (T2) only at `banned`. */
export const PENALTY_LIMITS = { midRise: 0.35, reserve: 0.6, banned: 0.95 };

/** Land kept as local green space in each block that is built on, at a green setting of 1 (share of the block). */
export const GREEN_SHARE = 0.06;
/** Farthest (m) a transit stop lifts land to T4, at a transit setting of 1. */
export const TRANSIT_ZONE_REACH = 220;
/** Homes per acre around a center that support frequent transit. */
export const TRANSIT_DENSITY = 15;

/** Floor area (m2) below which a cell has no room worth building on. */
export const MIN_ROOM = 50;
/** Why a cell with room is not full; none when it is. `poor`: the plan passes over sites like this one. */
export const usedRoom = (built: number, room: number, poor: boolean): FloorWhy =>
  (built > 0 ? (built < 0.98 * room ? FloorWhy.Part : FloorWhy.None) : room <= MIN_ROOM ? FloorWhy.NoRoom : poor ? FloorWhy.PoorSite : FloorWhy.NotNeeded);

/** The longest walk measured (m). The pipeline's walking distances stop here too. */
export const WALK_LIMIT = 2400;
/** A 5-minute walk (m): what counts as near a center, a stop or green space. */
export const SHORT_WALK = 400;
/** Walking distance over straight-line distance on today's streets, where no walk graph is available. */
export const WALK_DETOUR = 1.3;

/** Of a cell's parking, the most that new buildings stand on (the rest still serves them). */
export const REPLACED_PARKING = 0.7;

/**
 * Share of a cell under buildings below which it counts as empty, by question. They differ on purpose: vacant land has next to nothing
 * on it, a detention basin needs nearly the whole cell, hazard land with a few sheds is open space in practice, and a view park can keep
 * the odd building.
 */
export const UNBUILT = { vacant: 0.03, basin: 0.05, reserve: 0.08, viewPark: 0.12 };
/** Buildings and pavement over this share of a cell make it developed land. */
export const DEVELOPED_COVER = 0.12;
/** Ground people can walk over: the most open water (share of a cell) and slope (degrees). */
export const WALKABLE = { water: 0.5, slope: 22 };
/** Hazard land reads as reserved open land once this share of its residents leaves. */
export const RESERVED_WHEN_LEAVING = 0.5;
