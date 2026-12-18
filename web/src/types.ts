/** Shared types for the CivicMorph web app. */

export interface CenterSpec {
  name: string;
  x: number;
  y: number;
  activity: number;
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
  assumptions: {
    m2PerResident: Record<string, number>;
    m2PerJob: number;
    floorHeight: number;
    baselineNote: string;
  };
  baseline: { population: number; jobs: number; buildings: number };
  sources: string[];
  built: string;
}

/** Per-cell input fields produced by the Python pipeline (see pipeline/civicmorph_pipeline/build.py). */
export type FieldName =
  | 'city' | 'elev' | 'slope' | 'slope_p90' | 'tpi'
  | 'd_stream_min' | 'd_stream_max' | 'd_lake_min' | 'd_lake_max' | 'ditch' | 'water'
  | 'flood_fw' | 'flood_100' | 'flood_500' | 'd_flood_min' | 'd_flood_max'
  | 'open' | 'park' | 'parking' | 'campus' | 'lu_res' | 'lu_com' | 'lu_ind' | 'farm'
  | 'bldg_cov' | 'floor_res' | 'floor_nonres' | 'pop0' | 'jobs0' | 'bldg_h'
  | 'int_density' | 'deadend' | 'road' | 'd_bus' | 'poi' | 'view_score' | 'view_cap';

export interface CellData {
  manifest: Manifest;
  n: number;
  fields: Record<FieldName, Float32Array>;
  /** Walking meters from candidate center c to cell i at [c * n + i]; 65535 = unreachable. */
  centerDist: Uint16Array;
}

export interface PenaltySetting {
  /** 0 = ignore, 1 = prohibit development on exposed land. */
  weight: number;
  /** Buffer/offset distance (m) or threshold, depending on the feature. */
  buffer: number;
}

export interface Params {
  /** Additional residents to accommodate (target-driven growth). */
  targetResidents: number;
  profile: ProfileScalars;
  regionalCores: number;
  townCenters: number;
  neighborhoodCenters: number;
  /** Indices of candidate centers the user has switched off. */
  excludedCenters: number[];
  maxStories: number;
  penalties: {
    flood: PenaltySetting; // buffer = offset (m) from 100-yr floodplain
    stream: PenaltySetting; // buffer = setback (m) from creeks
    lake: PenaltySetting; // buffer = setback (m) from lakes, reservoirs, wetlands
    slope: PenaltySetting; // buffer = slope threshold (degrees)
    hilltop: PenaltySetting; // buffer = prominence threshold (m above surroundings)
    views: PenaltySetting; // weight only: enforce mountain view corridors
  };
  blueLine: { enabled: boolean; elevation: number };
  /** Number of hilltop view parks to create for public access to views. */
  viewParks: number;
  /** Share (0-1) of floodway residents relocated via transfer of development rights. */
  floodRetreat: number;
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
  G4 = 6, // infill growth (centers)
  G5 = 7, // sprawl repair
}

export type CenterTier = 'core' | 'town' | 'neighborhood';

export interface ChosenCenter {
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
  floodResidents: number;
  bufferFloorArea: number;
  viewConflicts: number;
  hilltopHomes: number;
  imperviousShare: number;
  densityDuAc: number;
  transitSupportiveCenters: number;
}

export interface SimResult {
  zone: Uint8Array;
  sector: Uint8Array;
  domain: Uint8Array;
  penalty: Float32Array;
  suitability: Float32Array;
  newFloor: Float32Array;
  totalFloor: Float32Array;
  /** Mean built height (m) of the cell after repair, for extrusion. */
  height: Float32Array;
  stories: Uint8Array;
  /** Residents per cell after repair. */
  residents: Float32Array;
  flags: Uint8Array; // bit 1 = view park, bit 2 = flood retreat, bit 4 = view-capped
  centers: ChosenCenter[];
  baseline: Metrics;
  proposed: Metrics;
  placedResidents: number;
  shortfall: number;
  retreatedResidents: number;
  ms: number;
}

export const FLAG_VIEW_PARK = 1;
export const FLAG_RETREAT = 2;
export const FLAG_VIEW_CAPPED = 4;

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
