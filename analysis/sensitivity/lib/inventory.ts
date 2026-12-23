/**
 * Inventory of every user-facing setting: its range, step, default, the plans it applies to, and how
 * to write a value into `Params`. The ranges here are checked against web/src/ui/controls.ts by
 * web/tests/sensitivityInventory.test.ts, so a slider added, removed or re-ranged in the interface
 * fails a test until this list follows.
 *
 * Values are in the units of the control ("slider position"): the growth target is a share of
 * today's population, retreat shares are 0 (off) to 1, jobs per home is 0.7 (today's jobs) to 2, and so on.
 */
import type { CellData, Params, PlanMode } from '../../../web/src/types';
import { hazardMove, setHazardMove } from '../../../web/src/sim/hazardMove';
import { MAX_CENTERS, MIXES, setCenters, tiersOf, totalOf } from '../../../web/src/sim/centerMix';
import { CONSOLIDATION_MAX, CONSOLIDATION_MIN, targetStep } from '../../../web/src/sim/presets';

export type Val = number | string | boolean;
export type Kind = 'num' | 'cat' | 'bool';
export type Plan = PlanMode;

export interface Setting {
  /** Stable id, the `Params` path where there is one (e.g. `penalties.flood.weight`). */
  id: string;
  /** Label the interface shows. */
  label: string;
  /** The panel it lives in: 'Plan', '2' ... '7' for the seven steps, 'Growth', 'Network'. */
  panel: string;
  kind: Kind;
  min?: number;
  max?: number;
  step?: number;
  levels?: Val[];
  /** Values past the ends of the slider that the code still accepts, swept as "beyond range". */
  beyond?: number[];
  /** Plans we screen and sweep it under. */
  plans: Plan[];
  /** Plans where the interface hides it (a hidden setting that still acts is a finding). */
  hiddenIn?: Plan[];
  /**
   * Tag matched against controls.ts by the inventory test: `slider:<label>`, `pair:<key>.w|b`,
   * `count:<key>`, `num:<key>`, or, for switches and segmented choices, a string that appears in it.
   */
  ctl: string | null;
  /** Reads the value (in control units) from a full parameter set. */
  get: (p: Params) => Val;
  /** Writes a control value into a parameter set (mutates). `d` is the city, for settings that name places. */
  set: (p: Params, v: Val, pop: number, d?: CellData) => void;
  /** Settings made first so this one can act (e.g. a measure and a reduction before a levee can fail). */
  context?: (p: Params, pop: number) => void;
  /** Describes the context, for the report. */
  contextNote?: string;
  /** City must satisfy this for the setting to exist there. */
  needs?: (d: CellData) => boolean;
  /** Not a control in the interface (set only by profiles). */
  hidden?: boolean;
  /** Which model part it belongs to for the run budget: 'land' (the land-use plan) or 'network' (the transit layer). */
  layer?: 'land' | 'network';
}

const ALL: Plan[] = ['repair', 'clean', 'growth'];

function getPath(o: unknown, path: string): Val {
  return path.split('.').reduce<any>((a, k) => a[k], o) as Val;
}
function setPath(o: unknown, path: string, v: Val): void {
  const ks = path.split('.');
  const last = ks.pop()!;
  const t = ks.reduce<any>((a, k) => a[k], o);
  t[last] = v;
}

function num(path: string, label: string, panel: string, min: number, max: number, step: number, ctl: string | null, o: Partial<Setting> = {}): Setting {
  return { id: path, label, panel, kind: 'num', min, max, step, plans: ALL, ctl, get: (p) => getPath(p, path), set: (p, v) => setPath(p, path, v), ...o };
}
function cat(path: string, label: string, panel: string, levels: Val[], ctl: string | null, o: Partial<Setting> = {}): Setting {
  return { id: path, label, panel, kind: 'cat', levels, plans: ALL, ctl, get: (p) => getPath(p, path), set: (p, v) => setPath(p, path, v), ...o };
}
function bool(path: string, label: string, panel: string, ctl: string | null, o: Partial<Setting> = {}): Setting {
  return { id: path, label, panel, kind: 'bool', levels: [false, true], plans: ALL, ctl, get: (p) => getPath(p, path), set: (p, v) => setPath(p, path, v), ...o };
}

const hasQuasi = (d: CellData) => Object.entries(d.manifest.hazards?.quasiNuisances ?? {}).filter(([k]) => k !== 'helipad').reduce((a, [, v]) => a + v.count, 0) > 0;
const hasSchools = (d: CellData) => (d.manifest.schools?.count ?? 0) > 0;
const hasViews = (d: CellData) => (d.manifest.viewTargets ?? 1) > 0;
const hasBlue = (d: CellData) => d.manifest.blueLine != null;
const hasWalk = (d: CellData) => !!d.manifest.walkGraph;
/** The frequent-transit scaffold (#160) needs the lines (`frequent.json`); this folder's loader does not read them, so its sweeps leave the scaffold out: see analysis/transit-scaffold/. */
const hasFrequent = (d: CellData) => !!d.frequent?.routes.length;

/** The retreat slider is 0.05-1 with an off switch, so the swept range runs from 0 (off) to 1. */
const retreat = (k: 'flood' | 'fire' | 'nuisance', label: string, ctl: string): Setting =>
  num(`retreat.${k}`, `${label}: share who move`, '6', 0, 1, 0.05, ctl, { plans: ALL, hiddenIn: ['clean', 'growth'] });

const onAccess = (p: Params) => { p.access.on = true; };
const mitCtx = (measure?: string) => (p: Params) => { p.mitigation.reduction = 0.5; if (measure) p.mitigation.measure = measure as never; };

const repairOnly: Plan[] = ['repair'];
const cleanOnly: Plan[] = ['clean'];
const streetPlans: Plan[] = ['clean', 'growth'];
const growthOnly: Plan[] = ['growth'];

export const SETTINGS: Setting[] = [
  // --- Plan -------------------------------------------------------------------------------------------
  {
    id: 'targetFrac', label: 'New residents to welcome (share of today)', panel: 'Plan', kind: 'num', min: -0.25, max: 2, step: 0.1, beyond: [3], // below 0 is the provocation (a shrinking city, #121)
    plans: ALL, ctl: 'slider:New residents to welcome', get: (p) => p.targetResidents, // read through defaultOf, which knows the city's population
    set: (p, v, pop) => { const s = targetStep(pop); p.targetResidents = Math.round(((v as number) * pop) / s) * s; },
  },
  // The two sliders under the target move residents who live here today: sprawl repair only (#116, #117).
  num('consolidation', 'Move outlying residents to centers (share)', 'Plan', CONSOLIDATION_MIN, CONSOLIDATION_MAX, 0.05, 'slider:Move outlying residents to centers', { plans: ALL, hiddenIn: ['clean', 'growth'] }),
  // One share for all three hazards. The per-hazard retreat entries below stay as the overrides.
  {
    id: 'retreat.all', label: 'Move people out of hazard zones (all three hazards)', panel: 'Plan', kind: 'num', min: -1, max: 1, step: 0.05,
    plans: ALL, hiddenIn: ['clean', 'growth'], ctl: 'slider:Move people out of hazard zones',
    // Below 0 the slider is the provocation: it relaxes the Step 2 exposure penalties instead (#121).
    get: (p) => (p.hazardInto > 0 ? -p.hazardInto : hazardMove(p.retreat).value),
    set: (p, v) => { p.hazardInto = (v as number) < 0 ? -(v as number) : 0; setHazardMove(p.retreat, Math.max(0, v as number)); },
  },
  cat('growthMode', 'Growth mode', 'Plan', ['target', 'buildout'], 'Growth', { plans: ['repair', 'clean'] }),

  // --- 2 preservation ---------------------------------------------------------------------------------------
  num('penalties.flood.weight', 'Floodplains: weight', '2', 0, 1, 0.05, 'pair:flood.w'),
  num('penalties.flood.buffer', 'Floodplains: offset from 100-yr floodplain', '2', 0, 200, 10, 'pair:flood.b', { beyond: [400] }),
  num('penalties.stream.weight', 'Creeks: weight', '2', 0, 1, 0.05, 'pair:stream.w'),
  num('penalties.stream.buffer', 'Creeks: riparian setback', '2', 0, 200, 5, 'pair:stream.b', { beyond: [400] }),
  num('penalties.lake.weight', 'Lakes: weight', '2', 0, 1, 0.05, 'pair:lake.w'),
  num('penalties.lake.buffer', 'Lakes: shoreline setback', '2', 0, 250, 5, 'pair:lake.b', { beyond: [500] }),
  num('penalties.slope.weight', 'Steep slopes: weight', '2', 0, 1, 0.05, 'pair:slope.w'),
  num('penalties.slope.buffer', 'Steep slopes: slope threshold', '2', 5, 30, 1, 'pair:slope.b', { beyond: [2, 45] }),
  num('penalties.hilltop.weight', 'Hilltops: weight (no control)', '2', 0, 1, 0.05, null, { hidden: true }),
  num('penalties.hilltop.buffer', 'Hilltops: prominence threshold', '2', 3, 40, 1, 'pair:hilltop.b', { beyond: [1, 80] }),
  num('penalties.quasi.weight', 'Hospitals and stations: weight', '2', 0, 1, 0.05, 'pair:quasi.w', { needs: hasQuasi }),
  num('penalties.quasi.buffer', 'Hospitals and stations: hospital buffer', '2', 0, 500, 25, 'pair:quasi.b', { needs: hasQuasi, beyond: [1000] }),
  num('penalties.school.weight', 'School grounds: weight', '2', 0, 1, 0.05, 'pair:school.w', { needs: hasSchools }),
  num('penalties.views.weight', 'View corridors: weight', '2', 0, 1, 0.05, 'pair:views.w', { needs: hasViews }),
  num('penalties.fire.weight', 'Avoid wildfire land', '6', 0, 1, 0.05, 'slider:Avoid wildfire land'),
  num('penalties.nuisance.weight', 'Avoid nuisance land', '6', 0, 1, 0.05, 'slider:Avoid nuisance land'),
  bool('blueLine.enabled', 'Blue Line: no development above', '2', 'Blue Line (', { needs: hasBlue }),
  num('viewParks', 'Public view parks (no control)', '2', 0, 20, 1, null, { beyond: [40], hidden: true }),
  bool('natural.floodway', 'Natural by default: regulatory floodways', '2', 'Regulatory floodways'),
  bool('natural.prominence', 'Natural by default: prominences above the threshold', '2', 'Prominences above the threshold'),

  // --- 3 centers ---------------------------------------------------------------------------------------------
  // One control sets the three counts through the balanced tier mix (web/src/sim/centerMix.ts). The three counts
  // responded alike (correlation 0.997 to 1.00), so the old per-tier entries are folded in here.
  num('centerCount', 'Number of centers', '3', 0, MAX_CENTERS, 1, 'slider:Number of centers', { beyond: [40], plans: repairOnly,
    get: (p) => totalOf(tiersOf(p)), set: (p, v) => setCenters(p, v as number, MIXES[1].ratio) }),
  cat('centerSiting', 'Site centers by', '3', ['activity', 'terrain', 'blend'], 'Site centers by', { needs: hasWalk, plans: repairOnly }),
  // Centers placed by hand (#162, "Edit centers on map"): swept as a count of town centers on a ring around the middle of the city.
  {
    id: 'addedCenters', label: 'Edit centers on map: centers placed by hand (count)', panel: '3', kind: 'num', min: 0, max: 4, step: 1, plans: ['repair', 'clean'],
    ctl: 'Edit centers on map', get: (p) => p.addedCenters.length,
    set: (p, v, _pop, d) => {
      const { nx, ny, cellSize } = d!.manifest;
      const n = Math.round(v as number);
      p.addedCenters = Array.from({ length: n }, (_, k) => ({
        x: (nx / 2 + 0.2 * nx * Math.cos((2 * Math.PI * k) / n)) * cellSize, y: (ny / 2 + 0.2 * ny * Math.sin((2 * Math.PI * k) / n)) * cellSize, tier: 'town' as const,
      }));
    },
  },

  // --- 4 transit (land-use side) -------------------------------------------------------------------------
  num('profile.transit', 'Transit emphasis', '4', 0.6, 1.6, 0.05, 'slider:Transit emphasis', { beyond: [0.3, 2.2] }),
  bool('clean.localBus', 'Neighborhood bus routes', '4', 'Neighborhood bus routes', { plans: cleanOnly }),
  num('clean.localStopSpacing', 'Local stop spacing (no control)', '4', 200, 800, 50, null, { plans: cleanOnly, beyond: [100, 1200], hidden: true }),

  // --- 5 targets and form -------------------------------------------------------------------------------
  num('profile.intensity', 'Intensity', 'Plan', 0.3, 1.3, 0.05, 'slider:Intensity', { beyond: [0.15, 2.2] }),
  num('maxStories', 'Height limit (stories)', '5', 2, 10, 1, 'slider:Height limit', { beyond: [1, 16, 24] }),
  // A drawing choice for the zoomed-in view (#119): it changes no model result, so a sweep should find no effect.
  num('concentration', 'Gather new buildings on fewer blocks (drawing, share)', '5', 0, 1, 0.05, 'slider:Gather new buildings on fewer blocks (drawing)', { plans: ALL }),
  num('parkingReform', 'Parking reform (share)', '5', 0, 1, 0.05, 'slider:Parking reform', { hiddenIn: ['clean', 'growth'] }),
  // --- Overlays (stackable frameworks on the seven steps; off by default) ----------------------------------
  // Right-sizing (#128): Step 5b. A sweep of its settings turns it on first, since they do nothing while it is off.
  bool('rightsize.on', 'Right-size the city (overlay)', 'Overlays', 'Right-size the city', { plans: ['repair', 'growth'], hiddenIn: ['clean'] }),
  num('rightsize.threshold', 'Right-sizing: share transformed', 'Overlays', 0.05, 0.6, 0.05, 'slider:Share transformed', {
    plans: ['repair', 'growth'], hiddenIn: ['clean'], context: (p) => { p.rightsize.on = true; }, contextNote: 'right-sizing on',
  }),
  cat('rightsize.reuse', 'Right-sizing: what freed land becomes', 'Overlays', ['green', 'water', 'productive', 'mixed'], 'Freed land becomes', {
    plans: ['repair', 'growth'], hiddenIn: ['clean'], context: (p) => { p.rightsize.on = true; }, contextNote: 'right-sizing on',
  }),
  num('profile.green', 'Green budget', '5', 0.5, 2, 0.05, 'slider:Green budget', { beyond: [0.25, 3] }),
  num('profile.streetConversion', 'Street conversion', '5', 0.6, 1.6, 0.05, 'slider:Street conversion', { beyond: [0.3, 2.2], hiddenIn: ['clean', 'growth'] }),
  num('profile.terrainSensitivity', 'Terrain sensitivity', '5', 0.5, 1.5, 0.05, 'slider:Terrain sensitivity', { beyond: [0.2, 2.5] }),
  cat('clean.pattern', 'Street pattern', '5', ['square', 'rotated', 'hex', 'triangular', 'voronoi', 'terrain', 'superblock'], 'Street pattern', { plans: streetPlans }),
  num('clean.blockHa', 'Block size', '5', 0.5, 2, 0.1, 'slider:Block size', { plans: streetPlans, beyond: [0.25, 4], context: (p) => { p.clean.pattern = 'hex'; }, contextNote: 'pattern = hexagonal' }),
  num('clean.bearing', 'Grid rotation (-46 = the city\u2019s own)', '5', -46, 45, 1, 'slider:Grid rotation', { plans: streetPlans, context: (p) => { p.clean.pattern = 'rotated'; }, contextNote: 'pattern = rotated grid',
    get: (p) => p.clean.bearing ?? -46, set: (p, v) => { p.clean.bearing = (v as number) < -45 ? null : (v as number); } }),
  num('clean.irregularity', 'Irregularity', '5', 0.05, 1, 0.05, 'slider:Irregularity', { plans: streetPlans, context: (p) => { p.clean.pattern = 'voronoi'; }, contextNote: 'pattern = organic (Voronoi)' }),
  num('clean.arterial', 'Arterial spacing', '5', 400, 800, 50, 'slider:Arterial spacing', { plans: streetPlans, beyond: [200, 1200], context: (p) => { p.clean.pattern = 'superblock'; }, contextNote: 'pattern = superblocks' }),

  // --- Overlays ----------------------------------------------------------------------------------------------
  // The 15-minute city (#129). The overlay's switch and settings change the centers (hubs, use mix) and the access
  // report; the hub budget acts in sprawl repair only. The five thresholds and choices sweep with the overlay on.
  bool('access.on', '15-minute city overlay', 'Overlays', '15-minute city'),
  num('access.minutes', 'Minutes to reach everything', 'Overlays', 10, 20, 1, 'slider:Minutes to reach everything', { context: onAccess, contextNote: 'overlay on' }),
  cat('access.mode', '15-minute city: travel by', 'Overlays', ['walk', 'bike'], 'Travel by', { context: onAccess, contextNote: 'overlay on' }),
  num('access.hubs', 'Access hubs (land budget)', 'Overlays', 0, 12, 1, 'slider:Access hubs', { plans: repairOnly, context: onAccess, contextNote: 'overlay on' }),
  ...(['living', 'working', 'commerce', 'health', 'education', 'recreation'] as const).map((c) =>
    bool(`access.categories.${c}`, `Functions that count: ${c === 'health' ? 'health care' : c}`, 'Overlays', 'ACCESS_CATEGORIES', { context: onAccess, contextNote: 'overlay on' })),
  // --- Overlays (issue #127): the water-led blue-green network. The settings act only while the switch is on. ---------------
  bool('water.on', 'Water-led overlay', 'Overlays', 'Water-led overlay'),
  num('water.corridorWidth', 'Water-led: corridor width (m)', 'Overlays', 20, 120, 10, 'slider:Corridor width', { context: (p) => { p.water.on = true; }, contextNote: 'water-led overlay on' }),
  num('water.capture', 'Water-led: storm capture (share)', 'Overlays', 0, 1, 0.05, 'slider:Storm capture', { context: (p) => { p.water.on = true; }, contextNote: 'water-led overlay on' }),
  num('water.depave', 'Water-led: depave along the network (share)', 'Overlays', 0, 1, 0.05, 'slider:Depave along the network', { context: (p) => { p.water.on = true; }, contextNote: 'water-led overlay on' }),
  // --- Overlays: stackable alternatives that run on the seven steps (all off by default) ------------------
  // Street space (#126): calm cells with modal filters and reclaimed interior street. It reads today's street
  // network, so it acts in sprawl repair; the clean slate and growth read the superblock pattern's own hierarchy.
  bool('street.on', 'Street space overlay', 'Overlays', 'Street space', { plans: repairOnly }),
  cat('street.mode', 'Street space mode', 'Overlays', ['filters', 'superblocks'], 'Street space mode', { plans: repairOnly, context: (p) => { p.street.on = true; }, contextNote: 'street space on' }),
  num('street.cellSize', 'Calm cell size', 'Overlays', 250, 600, 50, 'slider:Calm cell size', { plans: repairOnly, context: (p) => { p.street.on = true; }, contextNote: 'street space on' }),
  num('street.reclaim', 'Street space reclaimed', 'Overlays', 0, 1, 0.05, 'slider:Street space reclaimed', { plans: repairOnly, context: (p) => { p.street.on = true; }, contextNote: 'street space on' }),
  // Clustering (#163): always on; a pull of 0 is today, so the transit and reach settings sweep with a pull set first.
  num('cluster.pull', 'Clustering: spread out or cluster new development', 'Overlays', -1, 1, 0.05, 'slider:Spread out or cluster new development'),
  num('cluster.transit', 'Clustering: follow transit (share)', 'Overlays', 0, 1, 0.05, 'slider:Follow transit', { context: (p) => { p.cluster.pull = 0.5; }, contextNote: 'pull = +0.5' }),
  num('cluster.reach', 'Clustering: reach of the pull (m)', 'Overlays', 200, 2000, 100, 'slider:Reach of the pull', { context: (p) => { p.cluster.pull = 0.5; }, contextNote: 'pull = +0.5' }),

  // --- 6 retreat, mitigation, exposure ------------------------------------------------------------------
  retreat('flood', 'Retreat from flooding', 'Share who move'),
  retreat('fire', 'Retreat from wildfire', 'Share who move'),
  retreat('nuisance', 'Retreat from nuisances', 'Share who move'),
  cat('exposure.flood', 'Flood extent', '6', ['floodway', '100yr', '500yr'], 'Flood extent', { context: (p) => { p.retreat.flood = 0.5; }, contextNote: 'flood retreat = 50%' }),
  cat('exposure.fire', 'Wildfire extent', '6', ['wildland', 'exposed'], 'Wildfire extent', { context: (p) => { p.retreat.fire = 0.5; }, contextNote: 'wildfire retreat = 50%' }),
  num('exposure.fireBuffer', 'Fire buffer', '6', 0, 1500, 50, 'slider:Fire buffer', { beyond: [3000] }),
  num('exposure.nuisance.industry', 'Nuisance buffer: industry', '6', 0, 1000, 50, 'slider:Nuisance buffer', { beyond: [2000], context: (p) => { p.retreat.nuisance = 0.5; }, contextNote: 'nuisance retreat = 50%' }),
  num('exposure.nuisance.airport', 'Nuisance buffer: airport', '6', 0, 1000, 50, 'slider:Nuisance buffer', { beyond: [2000], context: (p) => { p.retreat.nuisance = 0.5; }, contextNote: 'nuisance retreat = 50%' }),
  num('exposure.nuisance.port', 'Nuisance buffer: port', '6', 0, 1000, 50, 'slider:Nuisance buffer', { beyond: [2000], needs: (d) => (d.manifest.hazards?.nuisances?.port?.count ?? 0) > 0 }),
  num('exposure.nuisance.landfill', 'Nuisance buffer: landfill', '6', 0, 1000, 50, 'slider:Nuisance buffer', { beyond: [2000], context: (p) => { p.retreat.nuisance = 0.5; }, contextNote: 'nuisance retreat = 50%' }),
  num('exposure.nuisance.wastewater', 'Nuisance buffer: wastewater', '6', 0, 1000, 50, 'slider:Nuisance buffer', { beyond: [2000], context: (p) => { p.retreat.nuisance = 0.5; }, contextNote: 'nuisance retreat = 50%' }),
  num('exposure.nuisance.power', 'Nuisance buffer: power plant', '6', 0, 1000, 50, 'slider:Nuisance buffer', { beyond: [2000], context: (p) => { p.retreat.nuisance = 0.5; }, contextNote: 'nuisance retreat = 50%' }),
  // Provocation (#154): the facility itself leaves. Each switch lifts its kind's buffer and footprint; sprawl repair and the clean slate lift the footprint too.
  bool('relocate.airport', 'Relocate the airport', '6', 'Relocate the airport'),
  bool('relocate.landfill', 'Relocate landfills', '6', 'Relocate landfills', { needs: (d) => (d.manifest.hazards?.nuisances?.landfill?.count ?? 0) > 0 }),
  bool('relocate.wastewater', 'Relocate wastewater plants', '6', 'Relocate wastewater plants', { needs: (d) => (d.manifest.hazards?.nuisances?.wastewater?.count ?? 0) > 0 }),
  bool('relocate.power', 'Relocate power plants', '6', 'Relocate power plants', { needs: (d) => (d.manifest.hazards?.nuisances?.power?.count ?? 0) > 0 }),
  cat('exposure.noise', 'Aviation noise at or above (dB)', '6', [0, 45, 50, 55, 60, 70, 80], 'Aviation noise at or above', { context: (p) => { p.retreat.nuisance = 0.5; }, contextNote: 'nuisance retreat = 50%' }),
  cat('mitigation.measure', 'Flood mitigation: measure', '6', ['channel', 'levee', 'detention', 'fill', 'restoration'], 'Measure', { context: mitCtx(), contextNote: 'reduction = 50%' }),
  num('mitigation.reduction', 'Flood mitigation: floodplain reduction', '6', 0, 1, 0.05, 'Floodplain reduction'),
  num('mitigation.penalty', 'Residual-risk penalty', '6', 0, 1, 0.05, 'slider:Residual-risk penalty', { context: mitCtx(), contextNote: 'channel at 50%' }),
  bool('mitigation.leveeFails', 'Levee fails (no control)', '6', null, { context: mitCtx('levee'), contextNote: 'levee at 50%', hidden: true }),
  cat('mitigation.fillOrder', 'Which land to raise (fill, no control)', '6', ['populated', 'farthest'], null, { context: mitCtx('fill'), contextNote: 'fill at 50%', hidden: true }),
  bool('clean.keepInfrastructure', 'Keep airports and seaports', '6', 'Keep airports and seaports', { plans: cleanOnly }),
  num('clean.jobsPerHome', 'Jobs to plan (0.7 = today\u2019s jobs)', '6', 0.7, 2, 0.1, 'slider:Jobs to plan', { plans: cleanOnly, beyond: [3],
    get: (p) => p.clean.jobsPerHome ?? 0.7, set: (p, v) => { p.clean.jobsPerHome = (v as number) < 0.75 ? null : Math.round((v as number) * 10) / 10; } }),

  // --- Growth plan -----------------------------------------------------------------------------------------
  cat('growth.model', 'Growth model', 'Growth', ['aggregation', 'annealing', 'gravity'], 'Growth model', { plans: growthOnly }),
  num('growth.seeds', 'Seeds', 'Growth', 1, 8, 1, 'num:seeds', { plans: growthOnly, beyond: [12] }),
  // The headless sweeps run one seed at a time (runSimulation), so this averaging control has no effect there.
  num('growth.runs', 'Runs to average', 'Growth', 1, 8, 1, 'num:runs', { plans: growthOnly }),
  num('growth.directedness', 'Directedness (aggregation)', 'Growth', 0, 1, 0.05, 'num:directedness', { plans: growthOnly }),
  num('growth.stick', 'Sticking probability (aggregation)', 'Growth', 0, 1, 0.05, 'num:stick', { plans: growthOnly }),
  num('growth.coupling', 'Agglomeration J (annealing)', 'Growth', 0, 2, 0.1, 'num:coupling', { plans: growthOnly, beyond: [3], context: (p) => { p.growth.model = 'annealing'; }, contextNote: 'model = annealing' }),
  num('growth.temperature', 'Temperature T (annealing)', 'Growth', 0.05, 1.5, 0.05, 'num:temperature', { plans: growthOnly, beyond: [2.5], context: (p) => { p.growth.model = 'annealing'; }, contextNote: 'model = annealing' }),
  num('growth.gravity', 'Gravity (gravity and springs)', 'Growth', 0, 1, 0.05, 'num:gravity', { plans: growthOnly, context: (p) => { p.growth.model = 'gravity'; }, contextNote: 'model = gravity and springs' }),
  num('growth.spring', 'Spring stiffness (gravity and springs)', 'Growth', 0, 1, 0.05, 'num:spring', { plans: growthOnly, context: (p) => { p.growth.model = 'gravity'; }, contextNote: 'model = gravity and springs' }),

  // --- Transit network (separate layer on top of a plan) ---------------------------------------------
  cat('network.generator', 'Network design', 'Network', ['fourstep', 'slime', 'ot'], 'Network design', { layer: 'network' }),
  num('network.decay', 'Distance decay (\u03b3), four-step', 'Network', 0.5, 3, 0.1, 'num:decay', { layer: 'network', beyond: [0.1, 5], context: (p) => { p.network.generator = 'fourstep'; }, contextNote: 'generator = four-step' }),
  num('network.budgetKm', 'Line budget, four-step (km)', 'Network', 10, 300, 5, 'num:budgetKm', { layer: 'network', beyond: [5, 600], context: (p) => { p.network.generator = 'fourstep'; }, contextNote: 'generator = four-step' }),
  num('network.proximity', 'Neighbors joined (p), slime mold (no control)', 'Network', 1, 5, 1, null, { layer: 'network', hidden: true, beyond: [8], context: (p) => { p.network.generator = 'slime'; }, contextNote: 'generator = slime mold' }),
  cat('network.attractors', 'Attractors, slime mold', 'Network', ['centers', 'density'], 'Attractors', { layer: 'network', context: (p) => { p.network.generator = 'slime'; }, contextNote: 'generator = slime mold' }),
  num('network.beta', 'Economy of scale (\u03b2), optimal transport', 'Network', 1, 1.95, 0.05, 'num:beta', { layer: 'network', beyond: [1.99], context: (p) => { p.network.generator = 'ot'; }, contextNote: 'generator = optimal transport' }),
  cat('network.od', 'Trips from, optimal transport', 'Network', ['centers', 'distributed'], 'Trips from', { layer: 'network', context: (p) => { p.network.generator = 'ot'; }, contextNote: 'generator = optimal transport' }),
  num('network.topology', 'Topology', 'Network', 0, 1, 0.05, 'num:topology', { layer: 'network' }),
  // Today's frequent transit as a scaffold (#160): off by default, in sprawl repair on a bundle with frequent lines. The prior has no control.
  num('scaffold.siting', 'Favor frequent transit (center siting)', '3', 0, 0.5, 0.05, 'slider:Favor frequent transit', { beyond: [1], plans: repairOnly, needs: hasFrequent }),
  num('scaffold.prior', 'Scaffold: generators drawn to frequent lines (no control)', 'Network', 0, 1, 0.05, null, { layer: 'network', hidden: true, plans: repairOnly, needs: hasFrequent }),
  bool('scaffold.keep', 'Keep today\'s frequent network', '4', 'frequent network', { layer: 'network', plans: repairOnly, needs: hasFrequent }),
];

export const landSettings = () => SETTINGS.filter((s) => (s.layer ?? 'land') === 'land');
export const networkSettings = () => SETTINGS.filter((s) => s.layer === 'network');

/** The default value of a setting for a given base parameter set (control units). */
export function defaultOf(s: Setting, base: Params, pop: number): Val {
  if (s.id === 'targetFrac') return Math.round((base.targetResidents / pop) * 20) / 20;
  return s.get(base);
}

/** Round to the control's step so swept values are ones the slider can reach. */
export function snap(s: Setting, v: number): number {
  const step = s.step ?? 0;
  if (!step) return v;
  const lo = s.min ?? 0;
  const q = Math.round((v - lo) / step) * step + lo;
  return Math.round(q * 1e6) / 1e6;
}

/** `n` in-range values across [min, max] (snapped), plus values beyond the range and the default. */
export function sweepValues(s: Setting, base: Params, pop: number, n: number, withBeyond = true): { v: Val; zone: 'in' | 'below' | 'above' | 'default' }[] {
  const def = defaultOf(s, base, pop);
  const out: { v: Val; zone: 'in' | 'below' | 'above' | 'default' }[] = [];
  if (s.kind !== 'num') {
    for (const v of s.levels!) out.push({ v, zone: v === def ? 'default' : 'in' });
    return out;
  }
  const seen = new Set<number>();
  const add = (v: number, zone: 'in' | 'below' | 'above' | 'default') => { const k = Math.round(v * 1e6); if (!seen.has(k)) { seen.add(k); out.push({ v, zone }); } };
  for (let i = 0; i < n; i++) add(snap(s, s.min! + ((s.max! - s.min!) * i) / (n - 1)), 'in');
  if (withBeyond) for (const b of s.beyond ?? []) add(b, b < s.min! ? 'below' : 'above');
  add(def as number, 'default');
  out.sort((a, b) => (a.v as number) - (b.v as number));
  for (const o of out) if (o.v === def) o.zone = 'default';
  return out;
}
