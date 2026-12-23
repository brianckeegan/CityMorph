/** Shared types for the City Morph web app. */

export interface CenterSpec {
  name: string;
  x: number;
  y: number;
  activity: number;
}

/** The manifest's summary of today's frequent transit (pipeline transit.py). */
export interface TransitSummary {
  /** `gtfs`, or `osm` when the city had no usable feed. */
  source: 'gtfs' | 'osm';
  file: string;
  headwayMax: number;
  middayHours: [number, number];
  amHours: [number, number];
  feeds: { id: string; agency: string; license: string; attribution: string; url: string; start: string; end: string; serviceDay: string; routesInExtent: number; frequentRoutes: number }[];
  routes: number;
  lengthKm: number;
  stops: number;
  byMode: Record<string, number>;
  attribution: string;
  note: string;
}

/** One route that runs every 20 minutes or better today, from `frequent.json`. Coordinates are local meters. */
export interface FrequentRoute {
  id: string;
  short: string;
  long: string;
  mode: string;
  agency: string;
  /** The agency's color as `#rrggbb`, when the feed has one. */
  color: string | null;
  /** Median headway (minutes) at midday and in the AM peak (null when the peak has too few trips). */
  midday: number;
  am: number | null;
  lines: [number, number][][];
  stops: [string, number, number][];
}

export interface FrequentTransit {
  formatVersion: number;
  headwayMax: number;
  routes: FrequentRoute[];
  stopNames?: Record<string, string>;
}

export interface Manifest {
  name: string;
  place: string;
  slug: string;
  crs: string;
  extent: [number, number, number, number];
  cellSize: number;
  nx: number;
  ny: number;
  fields: string[];
  heightmap: { w: number; h: number; res: number; min: number; scale: number };
  centers: CenterSpec[];
  blueLine: number | null;
  backdropElevation: number;
  /** Compass direction of a protected mountain backdrop, or null when the city has none. */
  viewDirection?: 'W' | 'E' | 'N' | 'S' | null;
  viewTargets?: number;
  backdropName?: string | null;
  state?: string;
  placeFips?: string;
  msa?: string;
  /** 2020 Census count for the place, for reference: the model's own total is the part that falls on its city cells. */
  census2020?: number | null;
  /** Where today's residents come from. Absent when they are estimated from building footprints. */
  residents?: { source: 'census2020'; blocks: number; fromBuildings: number; unplacedByFloor: number };
  /** Present when gaps in OpenStreetMap were filled from Overture Maps footprints. */
  buildingFill?: { source: string; release: string; osmBuildings: number; added: number; datasets: string[] };
  assumptions: {
    m2PerResident: Record<string, number>;
    /** Floor area per job by building type; `default` for any other type (70 m2 where it is absent). */
    m2PerJob: Record<string, number>;
    floorHeight: number;
    baselineNote: string;
  };
  baseline: { population: number; jobs: number; buildings: number };
  /** Wildfire, aviation noise and nuisance inputs (see pipeline/citymorph_pipeline/nuisance.py). */
  hazards?: Hazards;
  /** School grounds found in OpenStreetMap (absent in older bundles). */
  schools?: { count: number; names: string[] };
  /** OpenStreetMap everyday amenities counted by kind (grocery, pharmacy, clinic, library, food, culture); absent in older bundles (issue #129). */
  amenities?: Record<string, number>;
  /** Civic and institutional land found in OpenStreetMap, by category (absent in older bundles and live builds). */
  civic?: { threshold: number; categories: Record<string, { label: string; count: number; names: string[] }>; note?: string };
  /** Today's frequent transit (#159): what `frequent.json` holds and where it came from. Absent in older bundles and live builds. */
  transit?: TransitSummary;
  walkGraph?: { nodes: number; arcs: number; cls?: boolean };
  /** The vehicle layer (`roadgraph.bin`, issue #85): size of the road network transit lines route on. Absent in older bundles. */
  roadGraph?: { nodes: number; arcs: number };
  /** Bundle format: absent or 1 without the vehicle layer, 2 with it. */
  formatVersion?: number;
  streetNames?: string[];
  /** Set on cities built in the browser (src/live/): the data they lack, and where they came from. */
  live?: { unavailable: ('flood' | 'fire' | 'noise' | 'views')[]; note: string };
  /** Destinations beyond the extent (absent in older bundles). Kept in the bundles; transit does not use them (issue #75). */
  gateways?: Gateway[];
  sources: string[];
  built: string;
}

/** The kinds of nuisance land use that have distance fields `d_<kind>_min` / `d_<kind>_max`. */
export const NUISANCES = ['industry', 'airport', 'port', 'landfill', 'wastewater', 'power'] as const;
export type Nuisance = (typeof NUISANCES)[number];

/** The facilities the relocation provocation (issue #154) can move away. Industry is land use, not a facility, and a port cannot leave its water. */
export const RELOCATABLE = ['airport', 'landfill', 'wastewater', 'power'] as const;
export type Relocatable = (typeof RELOCATABLE)[number];

/** What the relocation provocation did (sim/relocate.ts): the land, residents and jobs at the facilities that are assumed gone. */
export interface RelocationResult {
  kinds: Relocatable[];
  /** Land (ha) of the facilities themselves (cells their footprint touches, weighted by city share), and of the buffers around them that stops being nuisance land. */
  footprintHa: number;
  bufferHa: number;
  /** Today's residents who were inside the counted buffers (or the airport's noise contour) and are no longer exposed. */
  residentsFreed: number;
  /** Today's jobs on the footprint cells: they would have to move with the facility. */
  jobs: number;
  /** Centers the usual scoring placed on freed land (footprint or former buffer). */
  centersOnFreed: number;
  byKind: Partial<Record<Relocatable, { footprintHa: number; bufferHa: number; jobs: number }>>;
}

/**
 * Quasi-nuisances (issue #36): hospitals and emergency stations. Housing next door is
 * discouraged (sirens, helicopters, round-the-clock traffic) but not barred, and the facilities
 * stay. They have the same distance fields as the nuisances, plus `helipad` for helipads on
 * hospital grounds, which carry a wider buffer.
 */
export const QUASI = ['hospital', 'fire_station', 'police'] as const;
export type Quasi = (typeof QUASI)[number];

/** A destination: a point on (or inside) the extent's edge standing for a place beyond it. */
export interface Gateway {
  name: string;
  /** Local meters, east and north of the extent's south-west corner. */
  x: number;
  y: number;
  /** Gravity weight: people and jobs there, discounted by distance. */
  weight: number;
  kind: 'place' | 'airport' | 'university' | 'station' | 'park_ride';
  distanceKm: number;
  /** True when the destination itself lies inside the extent. */
  inside: boolean;
}

export interface Hazards {
  /** How the terrain-derived flood estimate was made (absent in older bundles). */
  floodEstimate?: { method: string; maxHeightM: number; reachM: number; note: string };
  /** Wildfire Risk to Communities zone codes and labels. */
  fireZones: Record<string, string>;
  fireNote: string;
  /** Lower bounds (dB) of the aviation noise bands; `noise_av` holds one of these, or 0. */
  noiseBands: number[];
  noiseNote: string;
  /** Distances (m) are capped at this reach. */
  nuisanceReach: number;
  nuisances: Record<Nuisance, { label: string; count: number; names: string[] }>;
  /** Hospitals, fire stations, police stations and hospital helipads (absent in older bundles). */
  quasiNuisances?: Record<Quasi | 'helipad', { label: string; count: number; names: string[] }>;
}

/** The residents in one group (moved by a retreat, left exposed, or the whole city): block-group estimates, resident-weighted. */
export interface WhoGroup {
  residents: number;
  /** Share of households that rent, of those that pay rent 30% or more of income (of renter households), and that live in detached single-unit homes. */
  renterShare: number;
  burdenedShare: number;
  detachedShare: number;
  /** Quartiles of the block-group median household incomes (dollars), weighted by residents; 0 where no income is known. */
  incomeLow: number;
  incomeMedian: number;
  incomeHigh: number;
}

/** By hazard (and all together): who a managed retreat moves, who it leaves exposed, and the whole city. Null where too few residents to report. */
export interface WhoRetreats {
  city: WhoGroup | null;
  moved: { any: WhoGroup | null; flood: WhoGroup | null; fire: WhoGroup | null; nuisance: WhoGroup | null };
  left: { any: WhoGroup | null; flood: WhoGroup | null; fire: WhoGroup | null; nuisance: WhoGroup | null };
}

/** Per-cell input fields produced by the Python pipeline (see pipeline/citymorph_pipeline/build.py). */
export type FieldName =
  | 'city' | 'elev' | 'slope' | 'slope_p90' | 'tpi'
  | 'd_stream_min' | 'd_stream_max' | 'd_lake_min' | 'd_lake_max' | 'ditch' | 'water'
  | 'flood_fw' | 'flood_100' | 'flood_500' | 'd_flood_min' | 'd_flood_max'
  // Terrain-derived flood estimate where FEMA has not mapped: `flood_est` is the estimated share of the
  // cell (the loader adds it to `flood_100`), `fema_cov` the share FEMA has mapped, `hand` the mean height
  // (m) above the nearest stream. All absent in bundles built before they were added.
  | 'flood_est' | 'fema_cov' | 'hand'
  | 'open' | 'park' | 'parking' | 'campus' | 'lu_res' | 'lu_com' | 'lu_ind' | 'farm'
  | 'bldg_cov' | 'floor_res' | 'floor_nonres' | 'pop0' | 'jobs0' | 'bldg_h'
  | 'int_density' | 'deadend' | 'road' | 'd_bus' | 'poi' | 'view_score' | 'view_cap'
  | 'snap' | 'street'
  // Wildfire (relative indices; shares of the cell in each risk-reduction zone)
  | 'fire_bp' | 'fire_rps' | 'fire_direct' | 'fire_wild'
  // Aviation noise: lower bound (dB) of the cell's median band, 0 below 45 dB
  | 'noise_av'
  | `d_${Nuisance}_min` | `d_${Nuisance}_max`
  // Quasi-nuisances: distance fields, and the shares of a cell under a hospital, fire station or police
  // station (`facility`) and under school grounds (`school`)
  | `d_${Quasi | 'helipad'}_min` | `d_${Quasi | 'helipad'}_max` | 'facility' | 'school'
  // OpenStreetMap amenity counts per cell (issue #129, pipeline amenities.py); absent in bundles built before they were added.
  | 'am_grocery' | 'am_pharmacy' | 'am_clinic' | 'am_library' | 'am_food' | 'am_culture'
  // Civic and institutional land (#135): the share of the cell, and its main category (1 education, 2 health,
  // 3 civic and municipal, 4 military; 0 none). Absent in bundles built before the layer.
  | 'civic' | 'civic_kind'
  // American Community Survey block-group estimates spread to cells by residential floor area (#153, pipeline acs.py):
  // owner and renter households, renter households paying 30% or more of income on rent, households in detached
  // single-unit homes, and the block group's median household income ($). Approximate (margins of error); never shown
  // per cell. Absent in bundles built before they were added.
  | 'acs_owner' | 'acs_renter' | 'acs_burden' | 'acs_detached' | 'acs_income'
  // Today's frequent transit (#159, pipeline transit.py): walking distance (m) to the nearest stop of a route that runs every
  // 20 minutes or better at midday (65535 beyond 1,600 m or outside the city), and the count of such stops in the cell. Absent
  // in bundles built before they were added and in live (browser-built) cities, which cannot fetch GTFS feeds.
  | 'd_freq' | 'freq_stops';

/** Undirected walking network in CSR form (local meters), plus each cell's nearest node. */
export interface WalkGraph {
  xy: Float32Array;
  offsets: Uint32Array;
  targets: Uint32Array;
  lengths: Float32Array;
  /** Nearest network node per grid cell, or -1 when none within 250 m. */
  cellNode: Int32Array;
  /** Street class of each arc: 0 path (footpaths, service roads), 1 local, 2 collector, 3 arterial.
   *  Absent in bundles built before the classes existed. */
  cls?: Uint8Array;
}

/**
 * The vehicle layer (issue #85): today's arterials and collectors (and motorways) as their own
 * undirected network in CSR form, built from the drive graph, which stays whole where the walk
 * graph breaks. Transit lines route on it; pedestrians never use it. Each node says which
 * walk-graph node it meets (`walkNode`, -1 for none): stops sit only where there is one.
 */
export interface RoadGraph {
  xy: Float32Array;
  offsets: Uint32Array;
  targets: Uint32Array;
  /** Arc lengths (m), from the node coordinates. */
  lengths: Float32Array;
  /** Class of each arc: 2 collector, 3 arterial, 4 motorway. */
  cls: Uint8Array;
  /** Walk-graph node each road node meets, or -1 (motorway-only nodes never join: no stops there). */
  walkNode: Int32Array;
}

export interface CellData {
  manifest: Manifest;
  n: number;
  fields: Record<FieldName, Float32Array>;
  /** Walking meters from candidate center c to cell i at [c * n + i]; 65535 = unreachable. */
  centerDist: Uint16Array;
  /** Optional walking network for routing from arbitrary sites. */
  walk?: WalkGraph;
  /** Today's frequent transit (#159), for the clustering overlay's route anchor (set by the loader; absent without the data). */
  frequent?: FrequentTransit;
  /** Optional vehicle layer for routing transit (absent in bundles before format 2: transit then routes on the walk graph's roads). */
  road?: RoadGraph;
  /** Set by mitigatedCells when flood mitigation is on: what the measures took out of the flood extents. */
  mitigation?: Mitigation;
}

/** Flood mitigation (issue #44): engineered measures that shrink the mapped floodplain. */
export type MitigationMeasure = 'channel' | 'levee' | 'detention' | 'fill' | 'restoration';

/** Which 100-year land fill raises first: where most residents live, or the cells farthest from the channel. */
export type FillOrder = 'populated' | 'farthest';

/** Per-cell share of the cell taken out of each flood extent by mitigation; the land stays a residual risk. */
export interface Mitigation {
  measure: MitigationMeasure;
  /** Share of the cell (0-1) removed from the 100-year and 500-year floodplains. */
  removed100: Float32Array;
  removed500: Float32Array;
  /** Total share of the cell mitigated (removed100 + removed500, at most 1). */
  residual: Float32Array;
  /** Share of a cell (0-1) the fill measure pushed from the 500-year into the 100-year extent. */
  added100: Float32Array;
  /** Whole cells given up to open space (sector O-2), else 0: detention basins, or the widened riparian corridor of stream restoration. */
  basin: Float32Array;
  /** Levee failure: the mapped extents are restored; `again` is the land the levee was protecting. */
  failed: boolean;
  again: Float32Array;
  /** The share of the requested reduction the measure achieved (below 1 when detention runs out of land). */
  achieved: number;
  /** Channel or levee length (km), basin land (ha), fill volume (m3) and the relative cost index (points). */
  channelKm: number;
  basinHa: number;
  /** Stream restoration: the greenway land gained along the channel (ha). */
  greenwayHa: number;
  fillM3: number;
  cost: number;
  /** The city as mapped, before mitigation (the baseline "today" is measured on it). */
  base: CellData;
}

export type CenterSiting = 'activity' | 'terrain' | 'blend';

export interface PenaltyWeight {
  /** 0 = ignore, 1 = prohibit development on exposed land. */
  weight: number;
}

export interface PenaltySetting extends PenaltyWeight {
  /** Buffer/offset distance (m) or threshold, depending on the feature. */
  buffer: number;
}

/**
 * 'repair': retrofit today's city as mapped in OpenStreetMap (default).
 * 'clean': ignore every built feature and lay out a new city on the same land.
 * 'growth': ignore every built feature and grow a city on the same land with a
 *   low-parameter growth model (sim/growth.ts): directed aggregation, simulated annealing, or
 *   gravity attraction with spring repulsion.
 */
export type PlanMode = 'repair' | 'clean' | 'growth';
/** Growth models (issues #25, #26, #77). */
export type GrowthModel = 'aggregation' | 'annealing' | 'gravity';
export const GROWTH_MODELS: readonly GrowthModel[] = ['aggregation', 'annealing', 'gravity'];
/** A saved or older model name as a current one: a model since removed (DLA, dielectric breakdown,
 *  percolation, ballistic aggregation, condensation, reaction-diffusion) grows by directed aggregation. */
export const growthModelOf = (m: unknown): GrowthModel => (GROWTH_MODELS as readonly unknown[]).includes(m) ? (m as GrowthModel) : 'aggregation';
/** Growth plan defaults for the settings of the three models. */
export const GROWTH_DEFAULTS = { stick: 0.8, directedness: 0.35, gravity: 0.6, spring: 0.3, coupling: 1, temperature: 0.3, runs: 4 } as const;

/** 'target': place the requested new residents on the best land first. 'buildout': fill every
 *  cell with capacity to its planned intensity and report the resulting population. */
export type GrowthMode = 'target' | 'buildout';

/** The six social functions of the 15-minute city (Moreno et al. 2021). */
export type AccessCategory = 'living' | 'working' | 'commerce' | 'health' | 'education' | 'recreation';
export type AccessMode = 'walk' | 'bike';
export interface AccessParams {
  /** Overlay switch. Off: the access metric is still reported, and no result of the seven steps changes. */
  on: boolean;
  /** Travel-time threshold, 10 to 20 minutes. */
  minutes: number;
  mode: AccessMode;
  /** Land budget for new hubs, in hub units (a neighborhood hub costs 1, a town hub 2); 0 only upgrades the centers. */
  hubs: number;
  /** Which functions count toward "all of them". */
  categories: Record<AccessCategory, boolean>;
}
/** The water-led overlay's settings (issue #127; see sim/overlays/water.ts). */
export interface WaterParams { on: boolean; corridorWidth: number; capture: number; depave: number }
/** Street-space overlay settings (issue #126): `filters` closes calm cells to through traffic with modal filters;
 *  `superblocks` also reallocates the interior street, and lets larger cells form. */
export type StreetMode = 'filters' | 'superblocks';
/** The clustering overlay's settings (issue #163, sim/overlays/cluster.ts). */
export interface ClusterParams {
  /** -1 dispersed (new density pushed apart), 0 as today (off), +1 clustered (pulled together). */
  pull: number;
  /** 0-1: how strongly the pull follows transit (routes and stops) rather than any new density. */
  transit: number;
  /** Reach of the push or pull, meters along the network (Advanced). */
  reach: number;
}

/** What the clustering overlay reports for a run, with the overlay on or off: where the new floor went (issue #163). */
export interface ClusterStats {
  /** Distinct nodes: 8-connected groups of cells whose new floor reaches the node threshold. */
  nodes: number;
  /** Share (0-1) of all new floor in the nodes; the rest is spread more thinly. */
  nodeShare: number;
  /** The largest node's share of all new floor (0-1). */
  largestShare: number;
  /** Share (0-1) of new homes within a 5-minute walk of frequent transit (planned stops in the clean slate and growth plans). */
  nearTransit: number;
  /** Where the transit comes from: today's frequent routes, today's stops (a bundle without them), or the plan's own corridors. */
  basis: 'frequent' | 'stops' | 'planned';
  /** Gini index of the new floor over the city's neighborhood blocks, about 500 m square (0 the same in every block, toward 1 all in one). */
  gini: number;
  /** New floor (m2) the figures are over. */
  floor: number;
}

/** Today's frequent transit as a scaffold for the plan (issue #160, sim/scaffold.ts). All three options are off by default, and with them off
 *  every result is as before. `siting` has a slider in Step 3 and `keep` a switch in Step 4; `prior` is an experiment with no control. They act only in sprawl repair, on a bundle that has
 *  frequent lines (`frequent.json`); elsewhere (a clean slate, a grown city, a live-built city, a city with no frequent lines) they do nothing. */
export interface ScaffoldParams {
  /** 0-0.5 (the effect levels off near 0.25): how strongly center siting favors cells near today's frequent stops, more where frequent lines meet. 0 is off. */
  siting: number;
  /** 0-1: how strongly each transit generator is drawn to today's frequent lines (cheaper links, a head start for optimal transport). 0 is off. */
  prior: number;
  /** Keep today's frequent network: the generators add to it and never replace it. */
  keep: boolean;
}

export interface StreetOverlay {
  on: boolean;
  mode: StreetMode;
  /** Target width of a calm cell (m), 250 to 600. */
  cellSize: number;
  /** Share (0-1) of the interior street area given back as green space or plaza. */
  reclaim: number;
}

/** What the street-space overlay reports for a run: the benefits, and next to them the costs (issue #126). */
export interface StreetSpaceStats {
  /** Calm cells formed, and those with a through route that the filters cut (two or more gates). */
  cells: number;
  filteredCells: number;
  /** Modal filters. */
  filters: number;
  /** Share of the proposed residents who live in a calm cell. */
  calmShare: number;
  /** Interior street area (ha), the part given back as green space, plaza or frontage (ha), and the through-route length removed (km). */
  interiorHa: number;
  reclaimedHa: number;
  throughKm: number;
  /** Cost: mean extra distance (m) of a through trip that now goes around by the perimeter, and the share of the
   *  gate pairs that had an interior route which the perimeter now serves. */
  detourM: number;
  displacedShare: number;
  /** Cost: vehicle trips a day (an indicator, from the cells' residents) that move to the perimeter roads, the
   *  extra vehicle-kilometers a day they drive, the perimeter road length around the calm cells (km) and the extra
   *  trips a day per kilometer of it. The vehicle-kilometers and the road length are for tests and analysis; the panel does not show them. */
  displacedTrips: number;
  addedVehicleKm: number;
  perimeterKm: number;
  perimeterTripsPerKm: number;
  /** Gate pairs no route connected within the search reach (left out of the detour). Not shown in the app. */
  unrouted: number;
  /** Clean slate and growth on the superblock pattern: how much longer a car trip is than on a plain grid, as measured on the pattern. */
  carDetour?: number;
}

/** The street-space overlay's part of a result: where the calm cells are, what is reclaimed, and the numbers. */
export interface StreetSpaceResult {
  mode: StreetMode;
  /** Per cell: 1 inside a calm cell (Step 1's interior flag). */
  calm: Uint8Array;
  /** Per cell: share of the cell's area reclaimed from interior street. */
  reclaim: Float32Array;
  /** Flat [x, y, ...] midpoints of the modal filters, local meters. */
  filters: number[];
  stats: StreetSpaceStats;
}

export interface Params {
  plan: PlanMode;
  /** How growth is sized (sprawl repair and clean slate; the growth plan is always target-driven). */
  growthMode: GrowthMode;
  /** Additional residents to accommodate (target-driven growth). On a clean slate the
   *  plan houses today's population plus this many. */
  targetResidents: number;
  profile: ProfileScalars;
  regionalCores: number;
  townCenters: number;
  neighborhoodCenters: number;
  /** How Step 3 sites centers: today's commerce, landform alone, or a blend. */
  centerSiting: CenterSiting;
  /** Ids of centers the user has dropped (see ChosenCenter.id). Sprawl repair and the clean slate. */
  excludedCenters: string[];
  /** Centers placed by hand (issue #162): local meters and tier. Sprawl repair and the clean slate; they come on top of the
   *  number of centers (a computed center within the spacing of one is replaced), and each is the id `m<k>` for entry k.
   *  The growth plan keeps its hand-placed seeds in `growth.manual`. */
  addedCenters: AddedCenter[];
  /** The tier the user chose for a computed center, by center id (issue #162). Sprawl repair and the clean slate. */
  centerTiers: Record<string, CenterTier>;
  maxStories: number;
  penalties: {
    flood: PenaltySetting; // buffer = offset (m) from 100-yr floodplain
    stream: PenaltySetting; // buffer = setback (m) from creeks
    lake: PenaltySetting; // buffer = setback (m) from lakes, reservoirs, wetlands
    slope: PenaltySetting; // buffer = slope threshold (degrees)
    hilltop: PenaltySetting; // buffer = prominence threshold (m above surroundings)
    views: PenaltyWeight; // enforce mountain view corridors
    fire: PenaltyWeight; // land exposed to wildfire (see exposure.fire)
    nuisance: PenaltyWeight; // land near nuisances (see exposure.nuisance)
    /** Hospitals and emergency stations: a softer nuisance (weight only, no retreat, never barred). The
     *  buffer is the hospital's, in m; fire stations get 2/3 of it, police stations half, helipads twice. */
    quasi: PenaltySetting;
    /** School grounds: weight 1 holds back all new floor area on them, 0 turns the protection off. */
    school: PenaltyWeight;
  };
  /** What counts as exposed land, shared by the Step 2 penalties and Step 6 retreat. */
  exposure: Exposure;
  blueLine: { enabled: boolean; elevation: number };
  /** Number of hilltop view parks to create for public access to views. */
  viewParks: number;
  /** Step 6, managed retreat: share (0-1) of residents on exposed land who relocate to the
   *  centers through transfer of development rights; 0 turns a hazard off. */
  retreat: { flood: number; fire: number; nuisance: number };
  /** Step 5, consolidation (issue #116): share (0-0.5) of the residents of outlying low-density cells who move
   *  into the walk sheds of the core and town centers, on top of any retreat. 0 = off. Sprawl repair only. */
  consolidation: number;
  /** Provocation (issue #121): how far the Step 2 exposure penalties are relaxed, 0-1, so new residents are
   *  placed on flood, wildfire and nuisance land first. The "Move people out of hazard zones" slider reads
   *  it as a negative value. 0 = off. Sprawl repair only. */
  hazardInto: number;
  /** Step 5, "concentrate new building" (issue #119): 0-1. A drawing choice for the zoomed-in view only, so no model
   *  result reads it. 0 draws new buildings on every block that gains floor area; 1 puts the same floor area on the
   *  fewest blocks in each neighborhood, redeveloped as block-scale buildings. */
  concentration: number;
  /** Step 5, parking reform (issue #130): 0-1, how much of today's surface parking the plan may redevelop and how far
   *  parking minimums are relaxed (Shoup 2005; Gabbe et al. 2020). 0 = off. Sprawl repair only. */
  parkingReform: number;
  /** Provocation (issue #154): treat the facility itself as gone, per kind (airport, landfill, wastewater plant, power plant).
   *  Its buffer (and an airport's noise contour) stops counting as nuisance exposure everywhere, its footprint becomes ordinary
   *  developable land, and an airport is no longer kept on a clean slate. All off by default. */
  relocate: Record<Relocatable, boolean>;
  /** Overlay (issue #128): right-sizing, Step 5b. Ranks cells by distress, designates stabilize, reinvent and transform
   *  tiers, empties the transform tier (or the most distressed cells first when the target is negative) and puts the
   *  freed land to `reuse`. `threshold` is the share of the city designated transform. Off by default. */
  rightsize: RightsizeParams;
  /** Overlay (issue #129): the 15-minute city. Measures every cell's travel time to the six everyday functions and, when
   *  `on`, adds access hubs and upgrades the centers' use mix so more residents reach all of them. The metric shows with
   *  the overlay off; nothing else changes then. */
  access: AccessParams;
  /** Overlay (issue #127): the water-led blue-green network, laid out before centers. `corridorWidth` is the width (m) of the
   *  corridors along drainage lines, `capture` the share of a design storm's runoff the network's storage is sized to hold
   *  (0-1), and `depave` the share (0-1) of parking and street area along the network turned into swales. Off by default. */
  water: WaterParams;
  /** Overlay (issue #126): street space. Calm cells bounded by collectors and arterials, with modal filters inside
   *  and the interior street area reclaimed. Off by default; with it off every result is as before. Sprawl repair
   *  (on today's street network); the clean slate and growth plans read the superblock pattern's own hierarchy. */
  street: StreetOverlay;
  /** Overlay (issue #163): how new, denser development sits relative to itself, from dispersed to clustered on transit. Always
   *  on, at `pull` 0 (today) it does nothing and every result is as before. */
  cluster: ClusterParams;
  /** Experiment (issue #160): today's frequent transit as a scaffold for center siting and the transit generators. Off by default. */
  scaffold: ScaffoldParams;
  /** Step 6, flood mitigation: an alternative or complement to retreat; one measure at a time. `reduction` is
   *  the share (0-1) of the floodplain extent the measure takes on (nearest the channel first, or the farthest
   *  100-year land first for fill); the regulatory floodway never changes. 0 = off. `leveeFails` (levee only)
   *  restores the mapped extents for exposure. `penalty` is the Step 2-style weight on residual-risk land. */
  mitigation: { measure: MitigationMeasure; reduction: number; leveeFails: boolean; penalty: number; fillOrder: FillOrder };
  /** Clean slate only: keep airports and seaports (unbuilt footprints, no homes in their buffers); and the
   *  jobs to plan for, as jobs per home, or null for today's jobs. */
  clean: { keepInfrastructure: boolean; jobsPerHome: number | null; localBus: boolean; localStopSpacing: number } & StreetSetting;
  /** Growth plan (sim/growth.ts): the model; its settings (directed aggregation: directedness 0-1
   *  and sticking 0-1; simulated annealing: coupling and temperature; gravity-spring: gravity
   *  and spring stiffness, both 0-1); the number of seed centers; and the random seed (the same
   *  settings always grow the same city). */
  growth: {
    model: GrowthModel; seeds: number; seed: number;
    /** Runs to average (1 to 8, issue #108): the growth plan runs this many random seeds (`seed`, `seed` + 101, ...) and shows the
     *  chance each cell is built and the mean and range of every metric. 1 is a single run. */
    runs: number;
    /** Directed aggregation: 0 grows a compact Eden-like blob, a third is DLA-like branching, 1 grows
     *  long fingers; and how firmly growth follows that (0 is compact whatever the directedness, 1 is full). */
    directedness: number; stick: number;
    /** Gravity-spring: pull toward the seeds and other parcels, and the stiffness (and reach) of the springs. */
    gravity: number; spring: number;
    /** Annealing: agglomeration (coupling J) and the final temperature T. */
    coupling: number; temperature: number;
    /** Seeds placed by hand (local meters; exactly one is the core, listed first), or null for the
     *  automatic seeds. Used by the seeded models only; each snaps to buildable ground. */
    manual?: { x: number; y: number; core: boolean }[] | null;
  };
  /** Transportation layer (sim/transport.ts): the generator and its settings. */
  network: NetworkParams;
  /** Land zoned T1 natural by default: cells mostly in the regulatory floodway, and
   *  prominences above the hilltop threshold. No new growth there; existing homes stay. */
  natural: { floodway: boolean; prominence: boolean };
}

/**
 * Transit network generators (issue #24), each with two settings:
 * - fourstep: gravity-model distance `decay` (gamma) and a line-length budget (`budgetKm`);
 * - slime (Kay et al. 2022): `proximity` p and the `attractors`;
 * - ot (Leite & De Bacco 2024): economy of scale `beta` and the origins and destinations (`od`).
 */
export interface NetworkParams {
  generator: 'fourstep' | 'slime' | 'ot';
  decay: number;
  budgetKm: number;
  proximity: number;
  attractors: 'centers' | 'density';
  beta: number;
  od: 'centers' | 'distributed';
  /** Shared by all three (issue #29): 0 routes crosstown trips through the core (hub and
   *  spoke), 1 links the hubs directly (a wheel), between them a blend. */
  topology: number;
}

/** What the scaffold options did to a network (issue #160): the length it shares with today's frequent lines, and the length that is new. */
export interface ScaffoldNetwork {
  /** km of the network within 60 m of a frequent line, and km that is not. */
  reusedKm: number;
  newKm: number;
  /** km of today's frequent lines inside the city's band (the most `reusedKm` could be). Not shown in the app. */
  frequentKm: number;
  /** km of the kept lines that meet neither the generated lines nor, through other kept lines, anything joined to them (`keep` only). */
  looseKm: number;
}

/** Flood retreat applies to the regulatory floodway, the 100-yr or the 500-yr floodplain. */
export type FloodExtent = 'floodway' | '100yr' | '500yr';
/** Wildfire: the wildfire transmission zone (wildland vegetation near homes), or that plus
 *  land directly exposed to it. */
export type FireExtent = 'wildland' | 'exposed';

export interface Exposure {
  flood: FloodExtent;
  fire: FireExtent;
  /** Flat offset (m) that widens wildfire exposure from fire land into neighboring built areas: embers and house-to-house spread carry fire past the vegetation. Applies to the Step 2 penalty and the buffered-extent metric; retreat stays on the core zones. 0 = off. */
  fireBuffer: number;
  /** Buffer (m) around each kind of nuisance; 0 = not a nuisance. */
  nuisance: Record<Nuisance, number>;
  /** Aviation noise (dB, 24-hour LAeq) at or above which land counts as exposed; 0 = off. */
  noise: number;
}

export interface ProfileScalars {
  intensity: number;
  green: number;
  transit: number;
  streetConversion: number;
  terrainSensitivity: number;
}

export const enum Zone {
  None = 0,
  T1 = 1, // natural / preserved
  T2 = 2, // reserved (rural, restoration)
  T3 = 3, // sub-urban
  T4 = 4, // general urban
  T5 = 5, // urban center
  T6 = 6, // urban core
}

export const enum Sector {
  None = 0,
  O1 = 1, // preserved open
  O2 = 2, // reserved open
  G1 = 3, // restricted growth
  G2 = 4, // controlled growth
  G3 = 5, // intended growth
  G4 = 6, // infill growth (the core and town centers)
  G5 = 7, // sprawl repair
  SD = 8, // special district: nuisance buffer, jobs but no homes
  CI = 9, // civic and institutional land: schools, universities, hospitals, civic buildings; kept as they are
}

/** What gave a cell its zone (`SimResult.why.zone`), recorded as the plan decides it. */
export const enum ZoneWhy {
  None = 0,
  Open = 1, // protected or open land today
  Water = 2,
  Natural = 3, // the regulatory floodway, or a prominence
  Penalty = 4, // the land penalty is over the plan's limit
  Hazard = 5, // hazard land a new city leaves open
  Kept = 6, // school grounds, airports and seaports
  ViewPark = 7,
  Center = 8, // inside a center's ring
  Stop = 9, // near a transit stop
  Base = 10, // beyond every ring and stop: T3
  Capped = 11, // a center or stop would allow more, but the penalty holds it down
  Unbuilt = 12, // a new city: buildable, but nothing was built, so it is greenbelt
}

/** What decided how much new floor area a cell takes (`SimResult.why.floor`). */
export const enum FloorWhy {
  None = 0,
  Zone = 1, // its zone takes no new building
  Moving = 2, // residents are moving out
  NoHomes = 3, // hazard land or a nuisance buffer under retreat
  Transform = 4, // right-sizing empties it
  ViewClosed = 5, // a protected view allows no building at all
  NoRoom = 6, // today's buildings already use what the zone allows
  PoorSite = 7, // ranked too low to build on
  NotNeeded = 8, // everyone was housed on sites that come first
  Part = 9, // the last site filled, or one that shares the growth
  Intensity = 10, // full: at the floor area the zone allows
  Height = 11, // full: at the height limit
  View = 12, // full: at the height a protected view allows
  Form = 13, // full: the zone's own stories and building cover
  Runoff = 14, // full: at the paved-cover limit beside the blue-green network
  NoLand = 15, // a new city: no buildable land
  Far = 16, // a clean slate: over 800 m from every center
}

export type CenterTier = 'core' | 'town' | 'neighborhood';

/** A center placed by hand (issue #162), in local meters. */
export interface AddedCenter { x: number; y: number; tier: CenterTier }

export interface ChosenCenter {
  /** Stable id: 'a<k>' for OSM activity cluster k, 'c<cell>' for a site picked by terrain, 'h<cell>' for an access hub (15-minute city
   *  overlay), 'n<cell>' for a clean-slate lattice site, 'g<cell>' for a growth seed, 'm<k>' for the hand-placed center k (issue #162). */
  id: string;
  /** Placed by hand (id 'm<k>'): the user's, not computed. */
  added?: boolean;
  /** Row of this center in SimResult.centerDist. */
  index: number;
  name: string;
  tier: CenterTier;
  x: number;
  y: number;
  /** Dwelling units per acre inside the center's quarter-mile walk shed, after repair. */
  duPerAcre: number;
  duPerAcreBefore: number;
}

export interface Metrics {
  population: number;
  homes: number;
  jobs: number;
  greenHa: number;
  greenPerResident: number;
  nearGreenShare: number;
  walkShedShare: number;
  transitShare: number;
  /** Share of residents within a 5-minute walk (400 m, by `d_freq`) of today's frequent transit (#159). Absent when the bundle has no `d_freq`. */
  frequentShare?: number;
  floodResidents: number;
  /** Flood mitigation: residents in the 100-year floodplain before the measures, residents on land the
   *  measures took out of the floodplain (residual risk), and that land in hectares. */
  floodResidentsBefore: number;
  mitigatedResidents: number;
  mitigatedHa: number;
  /** Flood mitigation: share of the requested reduction achieved, relative cost index (points), land given
   *  to detention basins (ha), fill volume (m3), and residents on levee-protected land if the levee fails. */
  mitigationAchieved: number;
  mitigationCost: number;
  detentionHa: number;
  fillM3: number;
  leveeAgainResidents: number;
  /** Fill: residents (and land, ha) newly in the 100-year floodplain because fill displaced storage; stream
   *  restoration: greenway land gained (ha); and new homes the plan put on mitigated land. */
  mitigatedProtected: number;
  fillExposedResidents: number;
  fillExposedHa: number;
  greenwayHa: number;
  mitigatedNewHomes: number;
  /** Residents on land exposed to wildfire, and near nuisances (per Params.exposure). */
  fireResidents: number;
  /** Residents on core wildfire land or within the fire buffer of it (equals fireResidents at 0 m). */
  fireBufferedResidents: number;
  /** Residents inside the nuisance buffers (not counting aviation noise). */
  nuisanceResidents: number;
  /** Residents on land at or above the aviation noise threshold. */
  noiseResidents: number;
  bufferFloorArea: number;
  viewConflicts: number;
  /** New homes within the buffers of hospitals and emergency stations (absent in older results). */
  quasiNewHomes: number;
  /** Homes within 800 m of school grounds (absent in older results or cities without schools). */
  schoolHomes: number;
  hilltopHomes: number;
  imperviousShare: number;
  densityDuAc: number;
  transitSupportiveCenters: number;
  /** Land in urban use (buildings, streets, yards), hectares. */
  developedHa: number;
  jobsPerHome: number;
  /** Water-led overlay only (absent when it is off): design-storm runoff as a share of the rain (0-1), the storage the blue-green
   *  network and swales hold (m3), and residents on drainage lines and low points after the network's storage. A screening
   *  index, not a hydrologic model. */
  runoffIndex?: number;
  stormStorageM3?: number;
  pluvialResidents?: number;
}

/** Street layouts for a clean slate or grown city (sim/streets.ts); 'square' is the cell-edge grid. */
export type StreetPattern = 'square' | 'rotated' | 'hex' | 'triangular' | 'voronoi' | 'terrain' | 'superblock';

export interface StreetSetting {
  pattern: StreetPattern;
  /** Grid rotation in degrees (counterclockwise from east-west and north-south), or null for the
   *  city's prevailing street bearing. Used by the rotated, hexagonal and triangular patterns. */
  bearing: number | null;
  /** Voronoi only: how far the block centers stray from a regular lattice (0-1). */
  irregularity: number;
  /** Target block size in hectares (0.5-2); the square pattern stays at the model's 100 m cells. */
  blockHa: number;
  /** Superblock only: spacing of the arterials in meters (400-800). */
  arterial: number;
}

/** Street network of a new city in local meters, used by non-square patterns. */
export interface StreetNetwork {
  /** Flat [x, y, ...] of intersections. */
  nodes: Float32Array;
  /** Flat [a, b, ...] node pairs, one per street segment. */
  edges: Uint32Array;
  /** Closed rings [x0, y0, ..., x0, y0] of the blocks, with the model cell holding each center. */
  blocks: { ring: number[]; cell: number }[];
  /** Superblock pattern: per street segment (edges / 2), 1 for an arterial, else 0. */
  arterial?: Uint8Array;
  /** Superblock pattern: per street segment, 1 when closed to through traffic (superblock interiors). */
  closed?: Uint8Array;
}

/** How a street pattern performs, for comparing patterns. */
export interface StreetStats {
  pattern: StreetPattern;
  /** Intersections (three or more streets) per square kilometer of block area. */
  intersectionsPerKm2: number;
  /** Shares of intersections with three and with four streets (the rest have five or more). */
  threeWay: number;
  fourWay: number;
  /** Walking route over straight-line distance, measured on the pattern. */
  detour: number;
  /** Mean block area, hectares. */
  blockHa: number;
  /** Street right-of-way as a share of block land (T4-T6), from the planning tables. */
  streetShare: number;
  /** Measured on this city's own street graph, from sampled origin and destination pairs. */
  cityDetour: number;
  /** Street right-of-way share measured from the length of this city's streets per built hectare. */
  cityStreetShare: number;
  /** Superblocks: share of street segments open to through traffic, and the car detour over them. */
  throughShare?: number;
  carDetour?: number;
}

/** What freed land becomes under the right-sizing overlay. `mixed` splits it by what the land is. */
export const RIGHTSIZE_REUSES = ['green', 'water', 'productive', 'mixed'] as const;
export type RightsizeReuse = (typeof RIGHTSIZE_REUSES)[number];
export interface RightsizeParams { on: boolean; threshold: number; reuse: RightsizeReuse }

/** Right-sizing tiers (Detroit Future City's logic), per cell: 0 not ranked, then stabilize, reinvent, transform. */
export const RS_TIER = { none: 0, stabilize: 1, reinvent: 2, transform: 3 } as const;
/** Land use of freed land, per cell: 0 none, then green space, stormwater land, productive landscape. */
export const RS_USE = { none: 0, green: 1, water: 2, productive: 3 } as const;

/** What the right-sizing overlay did (sim/overlays/rightsize.ts). */
export interface RightsizeResult {
  /** Tier and distress score (0-1, higher is more distressed) per cell; and the use of the land each cell frees. */
  tier: Uint8Array;
  score: Float32Array;
  reuse: Uint8Array;
  /** Share of each cell that is freed land. */
  freed: Float32Array;
  /** Cells in each tier. */
  cells: { stabilize: number; reinvent: number; transform: number };
  /** `decline`: the ranking chose who leaves a shrinking city; `consolidate`: the transform tier moved into the stabilize tier; `grown`: the same, on a grown city. */
  mode: 'decline' | 'consolidate' | 'grown';
  /** Residents who left the region (decline), and who moved from transform cells (to the stabilize tier). */
  removed: number;
  moved: number;
  /** Residents the ranking would have moved, had the stabilize tier the room for them; they stay where they are. */
  stuck: number;
  /** Of those who moved, how many were housed in stabilize-tier cells, and in how many cells. */
  placedInStabilize: number;
  destCells: number;
  /** Land freed (ha) by what it becomes. */
  freedHa: { green: number; water: number; productive: number; total: number };
  /** Cells emptied, the street length (km) and the service area (ha) that could be decommissioned with them. */
  emptiedCells: number;
  streetKm: number;
  serviceHa: number;
}

/**
 * What covers each cell's land after a plan, as shares of the cell. Every square meter is counted once: land one setting frees is
 * not freed again by another, and new green space only takes land that is neither green nor paved.
 */
export interface LandCover {
  green: Float64Array;
  /** Roofs, streets and parking; `streets` is the part that is not roofs, which the water overlay may still depave. */
  paved: Float64Array;
  streets: Float64Array;
  /** Urban land, less the water and open space in it: what homes per acre are counted over. */
  developed: Float64Array;
  /** 1 where the cell is green space people can walk to. */
  parks: Uint8Array;
}

export interface SimResult {
  plan: PlanMode;
  /** Clean slate and growth: per-cell street edges (1 south, 2 west, 4 east, 8 north). */
  streets: Uint8Array;
  /** Clean slate and growth with a non-square street pattern: the street network and its blocks. */
  network?: StreetNetwork;
  /** Clean slate and growth: how the street pattern performs. */
  streetStats?: StreetStats;
  /** Clean slate and growth: transit corridors as flat [x1, y1, x2, y2, ...] local meters. */
  corridors: number[];
  /** Clean slate and growth: transit stops as flat [x, y, ...]. */
  stops: number[];
  /** Clean slate only: neighborhood bus routes feeding the trunk corridors, same layout as `corridors`. */
  localRoutes?: number[];
  /** Clean slate only: stops along the neighborhood routes, as flat [x, y, ...]. */
  localStops?: number[];
  zone: Uint8Array;
  sector: Uint8Array;
  domain: Uint8Array;
  penalty: Float32Array;
  suitability: Float32Array;
  newFloor: Float32Array;
  /** The part of `newFloor` that is homes; the rest is workplaces. */
  homeFloor: Float32Array;
  totalFloor: Float32Array;
  /** Green and paved shares of each cell after the plan (metrics.ts). */
  landCover: LandCover;
  /** Mean built height (m) of the cell after repair, for extrusion. */
  height: Float32Array;
  stories: Uint8Array;
  /** Residents per cell after repair. */
  residents: Float32Array;
  flags: Uint8Array; // FLAG_* bits
  /** What decided each cell's zone (`ZoneWhy`) and new floor area (`FloorWhy`), for tracing. Absent in results from older code. */
  why?: { zone: Uint8Array; floor: Uint8Array };
  centers: ChosenCenter[];
  /** Walking meters from each chosen center (row = ChosenCenter.index) to every cell. */
  centerDist: Uint16Array;
  /** Siting score per cell (terrain or blend modes; zeros for activity mode). */
  siting: Float32Array;
  baseline: Metrics;
  proposed: Metrics;
  /** Access to the six everyday functions (issue #129), for every plan; absent in results from older code. */
  access?: AccessResult;
  placedResidents: number;
  shortfall: number;
  /** Of the residents who retreat or consolidate, those housed in the walk sheds of the core and town centers. Sprawl repair only. */
  movedToCenters?: number;
  retreatedResidents: number;
  /** Per cell: residents who relocate by retreat, consolidation, decline or dispersal (sums to retreatedResidents + consolidatedResidents + declinedResidents + dispersedResidents) and the residential floor area (m2) that comes out with them. Zero when retreat is off. */
  lostResidents: Float32Array;
  lostFloor: Float32Array;
  /** Residents relocated from each hazard (a cell exposed to several splits its share), and
   *  the open space created on flood and fire land (ha). */
  retreat: { flood: number; fire: number; nuisance: number; openHa: number };
  /** Who retreats (#153): the demographics of the residents each retreat moves and of those left exposed, next to the
   *  whole city. Block-group estimates; absent for a bundle without the `acs_*` fields. */
  who?: WhoRetreats;
  /** Residents who consolidate from outlying low-density cells into the centers (issue #116), per cell, and the
   *  open space (ha) their land becomes. These count in `lostResidents` and `lostFloor` too, so the change map
   *  shows them as it shows retreat. */
  consolidatedResidents: number;
  consolidatedPop: Float32Array;
  consolidatedOpenHa: number;
  /** Provocations (issue #121). Residents removed by a falling population (negative target), per cell and in all;
   *  residents who move out of the center walk sheds to the periphery (negative consolidation), per cell and in all;
   *  and new residents placed on flood, wildfire and nuisance land (negative hazard move), by hazard. */
  declinedResidents?: number;
  declinedPop?: Float32Array;
  dispersedResidents?: number;
  dispersedPop?: Float32Array;
  /** Of the dispersed residents, how many were housed at the periphery (the rest are in `shortfall`). */
  dispersedPlaced?: number;
  /** Parking reform (issue #130), sprawl repair with the setting above 0. `parkingRecovered` is the share of each cell's
   *  area that was surface parking and is redeveloped; `parkingRecoveredHa` its total, split into the part rebuilt as
   *  new floor area (`parkingToBuildHa`) and the part that becomes green and stormwater land (`parkingToGreenHa`). */
  parkingReform?: number;
  parkingRecovered?: Float32Array;
  parkingRecoveredHa?: number;
  parkingToBuildHa?: number;
  parkingToGreenHa?: number;
  /** Right-sizing overlay (issue #128), when on. */
  rightsize?: RightsizeResult;
  /** Relocation provocation (issue #154), when any facility kind is switched on. */
  relocated?: RelocationResult;
  intoHazard?: { flood: number; fire: number; nuisance: number; total: number };
  /** Sprawl repair only: about how many more new residents would fit without the height limit,
   *  without the Step 2 protections (on land still zoned for building), without view caps, or at the
   *  intensity slider's top. */
  limits?: { height: number; protections: number; views: number; intensity: number };
  /** Clean slate only: what it took to fit everyone and today's jobs. Infill neighborhoods added on land
   *  the lattice left unclaimed, and the intensity multipliers applied to the planned
   *  FAR of T4-T6 (hi) and T3 (lo), 1 and 1 when the first plan fit; and the jobs that
   *  still did not fit. */
  cleanFit?: {
    infillCenters: number; intensity: { hi: number; lo: number }; jobsShortfall: number;
    /** Today's residents who no longer fit, and everyone who lives here today. */
    displaced: number; todayResidents: number;
    /** Jobs the plan aimed for, and the jobs-per-home setting behind it (null: today's jobs); hectares of flood, wildfire and kept-infrastructure land left unbuilt; hectares of
     *  nuisance buffer open to jobs only; and whether airports and seaports were kept. */
    jobsTarget: number; jobsPerHomeTarget: number | null; withheldHa: number; bufferHa: number; keptInfrastructure: boolean;
  };
  /** Growth only: the city's box-counting fractal dimension (about 1.7 for classic DLA, 2 for
   *  compact growth); its land; and the intensity multipliers needed (as on the clean slate). */
  growth?: {
    model: GrowthModel;
    /** Land in the city's form (ha), with the parks and creeks that link it; the part it builds on; and all the land growth
     *  joined before it stopped, built on or not. */
    fractalDim: number; cells: number; builtHa: number; reached: number;
    /** Separate pieces of the grown city (8-connected sites), and the largest one's share of it. */
    clusters: number; largestShare: number;
    intensity: { hi: number; lo: number }; jobsShortfall: number;
    /** Hand-placed seeds that could not be built on, so were left out. */
    droppedSeeds?: number;
    /** Several runs averaged (`Params.growth.runs` above 1); absent for a single run. */
    ensemble?: GrowthEnsemble;
    /** Today's residents the grown city has no room for (0 unless the exclusions close almost all the land), and today's residents. */
    displaced: number; todayResidents: number;
  };
  /** Water-led overlay only (issue #127): the blue-green network. */
  water?: WaterResult;
  /** Street-space overlay (issue #126), when it is on and the city has street classes. */
  street?: StreetSpaceResult;
  /** Clustering overlay (#163): nodes, transit share and concentration of the new floor. */
  cluster?: ClusterStats;
  ms: number;
}

/** Share of residents reaching each everyday function within the threshold, and all the chosen ones. */
export interface AccessSummary {
  residents: number;
  /** Residents with every chosen function within the threshold, as a share of all residents. */
  all: number;
  byCategory: Record<AccessCategory, number>;
  /** Hectares of homes' land (cells with residents) that lack each function within the threshold. */
  missingHa: Record<AccessCategory, number>;
}

export interface AccessResult {
  minutes: number;
  mode: AccessMode;
  /** The distance (m) that the threshold buys at the mode's speed. */
  limit: number;
  /** The functions that count (a subset of the six). */
  categories: AccessCategory[];
  today: AccessSummary;
  proposed: AccessSummary;
  /** Hubs the overlay added (ids `h<cell>`; they are also in `centers`). */
  hubs: { id: string; tier: CenterTier; cell: number; /** No new floor in its cell or beside it: the hub is assumed to open in what stands there. */ unbuilt?: boolean }[];
  /** Clean slate and growth: the chosen functions that nothing in the plan supplies. They read "not modeled", never 0%. */
  unplaced?: AccessCategory[];
  /** Per cell, the number of chosen functions within the threshold in the plan (0 where nobody lives), and a bitmask of the
   *  chosen ones that are missing (bit k is ACCESS_CATEGORIES[k]). */
  count: Uint8Array;
  missing: Uint8Array;
}

/** The blue-green network a plan was fitted around (see sim/overlays/water.ts). Per cell, row-major like every field. */
export interface WaterResult {
  /** Share of each cell the corridor takes (0-1); 1 for storage zones. Cells at 0.5 or more are reserved open space. */
  corridor: Float32Array;
  /** 1 on a drainage line (the centerline of a corridor), 1 on an outlet where the lines leave the map or meet water. */
  line: Uint8Array;
  /** 1 on a storage zone: a sink or low point on the network held open for detention. */
  storage: Uint8Array;
  /** Flow strength on the lines, 0-1 (log of the contributing area), for the map. */
  flow: Float32Array;
  /** Length of the lines in the city (km), the land the corridors and storage zones take (ha), the storage the network holds
   *  in storage zones, Step 6 basins and swales (m3), how many separate networks there are and how many outlets they reach,
   *  whether every one reaches an outlet, the land depaved (ha), the share of the plan's design-storm runoff that storage holds,
   *  and whether storage ran out of open low ground (or of its limit) before it held what the capture setting asks for.
   *  The storage area and the counts of networks and outlets are for tests and analysis; the app does not show them. */
  stats: {
    lineKm: number; corridorHa: number; storageHa: number; storageM3: number; components: number; outlets: number;
    reachOutlet: boolean; depavedHa: number; capture: number; full: boolean;
  };
}

/**
 * The growth plan averaged over several random seeds (issue #108). The result's arrays and street
 * pattern are those of the median run, the one closest to the consensus footprint; `proposed`, the
 * placed residents and the shortfall are means over the runs.
 */
export interface GrowthEnsemble {
  /** Runs asked for, and finished (fewer while the rest are still running). */
  runs: number; done: number;
  /** Random seed of each run, and the index of the median run among them. */
  seeds: number[]; median: number;
  /** Per cell, the share of runs in which it was built (0 to 1). */
  probability: Float32Array;
  /** Least and most each metric took over the runs, by `Metrics` key, with `placedResidents`, `shortfall` and `cells`. */
  range: Record<string, [number, number]>;
}

export const FLAG_VIEW_PARK = 1;
export const FLAG_RETREAT = 2;
export const FLAG_VIEW_CAPPED = 4;
/** Zoned T1 natural by default (floodway or prominence). */
export const FLAG_NATURAL = 8;
/** Which hazard's retreat covers the cell (with FLAG_NO_HOMES; FLAG_RETREAT if residents moved). */
export const FLAG_FLOOD = 16;
export const FLAG_FIRE = 32;
export const FLAG_NUISANCE = 64;
/** Exposed land while that hazard's retreat is on: no new homes. A repair plan adds no floor area here at all; a clean slate may still
 *  put jobs in a nuisance buffer. */
export const FLAG_NO_HOMES = 128;

export const enum Domain {
  Outside = 0,
  Preserve = 1,
  Walkable = 2, // connected traditional fabric
  SprawlResidential = 3,
  Commercial = 4, // strips, malls, office parks, parking
  Campus = 5,
  Industrial = 6,
  Vacant = 7,
}
