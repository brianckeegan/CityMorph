/**
 * Experience levels (issue #78): Beginner, Intermediate and Advanced set how much of the interface shows.
 * A level only hides or shows controls. It never changes the plan, so switching is lossless.
 *
 * The assignment of controls to levels is the single table below (CONTROL_LEVELS), plus the tour
 * targets (TOUR_TARGETS). Each control is tagged in the DOM with `data-level="<lowest level that
 * shows it>"`, and the stylesheet hides it below that level. To move a control to another level,
 * change one line here. The sensitivity analysis (issue #82) will inform which sliders belong at
 * which level; revise this table from its ranking.
 *
 * First visit: the welcome asks for a level with Beginner preselected, and until a choice is made the
 * app behaves as Beginner (Esc in the welcome picks Beginner). A returning visitor, one with any
 * `citymorph.*` setting already stored, starts at Advanced so nothing they relied on disappears.
 */
import { returningVisitor } from '../storage';

export type Level = 'beginner' | 'intermediate' | 'advanced';

export const LEVELS: Level[] = ['beginner', 'intermediate', 'advanced'];

export const LEVEL_INFO: Record<Level, { label: string; blurb: string }> = {
  beginner: {
    label: 'Beginner',
    blurb: 'Pick one of three ways to repair today\u2019s city, choose how many new neighbors to welcome, and read the results in plain words.',
  },
  intermediate: {
    label: 'Intermediate',
    blurb: 'All ten repair scenarios and the main settings: hazard extents and buffers, how strongly hazards and terrain repel building, and flood, fire and nuisance retreat as simple on and off choices.',
  },
  advanced: {
    label: 'Advanced',
    blurb: 'Everything: every weight and offset, a clean slate and growth plans, transit design, mitigation, street patterns and the full tables.',
  },
};

/** The lowest level that shows each control. Keys are used by `lv()` in the panels. */
export const CONTROL_LEVELS = {
  // ---- scenario block ----
  'note.level': 'beginner', // the "some settings are hidden" note
  scenarios: 'beginner', // the three scenario cards (Beginner only: replaced by the profile list above it)
  plan: 'advanced', // sprawl repair / clean slate / growth
  growth: 'advanced', // growth model, its settings and seeds
  profile: 'intermediate', // all ten repair profiles
  growthMode: 'intermediate', // build to a target / build out the zoning
  target: 'beginner', // new residents to welcome
  consolidation: 'beginner', // residents of outlying low-density areas who move toward the centers (#116)
  hazardMove: 'beginner', // residents of flood, fire and nuisance zones who move out of them (#117); the per-hazard switches and shares stay at Intermediate and Advanced
  calibrate: 'intermediate', // calibrate to the Census
  // ---- step panels ----
  'step.1': 'advanced', // repair domains
  'step.2': 'intermediate', // preservation and reservation
  'step.3': 'beginner', // centers: the panel opens at every level for "Edit centers on map" (#162); its counts and list stay Advanced (the counts moved only a few percent of cells in the sweeps)
  'step.4': 'intermediate', // transit
  'step.5': 'intermediate', // targets and form
  'step.6': 'intermediate', // retreat and mitigation
  'step.7': 'advanced', // sector map
  'overlay.card': 'beginner', // each overlay's card: its switch shows at Beginner
  'water.more': 'intermediate', // the water-led overlay's settings (#127)
  // ---- step 2: landscape weights and offsets ----
  'flood.w': 'intermediate', 'flood.b': 'intermediate',
  'stream.w': 'advanced', 'stream.b': 'advanced',
  'lake.w': 'advanced', 'lake.b': 'advanced',
  'slope.w': 'advanced', 'slope.b': 'advanced',
  'hilltop.w': 'advanced', 'hilltop.b': 'advanced',
  'quasi.w': 'advanced', 'quasi.b': 'advanced',
  'school.w': 'advanced',
  'views.w': 'advanced',
  blueLine: 'advanced', // Boulder only, and it changes under 0.1% of cells
  natural: 'advanced',
  // ---- step 3: centers ----
  siting: 'advanced',
  sitingFrequent: 'advanced', // pull centers toward today's frequent stops (#160); only where the city has frequent lines
  centerCount: 'advanced', // one number of centers, over the regional, town and neighborhood counts
  centerMix: 'advanced', // how the total splits among the three kinds
  centerList: 'advanced',
  editCenters: 'beginner', // add, move, retier and remove centers on the map, in every plan: the only way to add one (#162)
  // ---- step 4: transit ----
  transit: 'intermediate', // transit emphasis
  localBus: 'advanced', // clean slate only
  keepFrequent: 'intermediate', // the designed network adds to today's frequent lines (#160); only where the city has them
  network: 'advanced', // the three network generators and their settings
  // ---- step 5: targets and form ----
  intensity: 'intermediate', maxStories: 'intermediate', green: 'intermediate', streets: 'advanced',
  terrain: 'intermediate', // how much slope, creeks and hilltops repel building
  streetPattern: 'advanced',
  parkingReform: 'intermediate', // surface parking redeveloped and minimums relaxed (#130)
  concentration: 'intermediate', // zoomed-in drawing only: spread new buildings over every block, or concentrate them on the fewest (#119)
  // ---- overlays on the seven steps (a switch for each at Beginner, its controls from Intermediate) ----
  overlays: 'beginner', 'overlay.rightsize': 'beginner', 'overlay.rightsize.more': 'intermediate',
  'access.on': 'beginner', 'access.more': 'intermediate',
  'overlay.street': 'beginner', 'overlay.street.more': 'intermediate',
  'cluster.pull': 'beginner', 'cluster.transit': 'intermediate', 'cluster.note': 'intermediate', 'cluster.reach': 'advanced', // the clustering overlay (#163)
  // ---- step 6: hazards, retreat, mitigation ----
  'retreat.flood.on': 'intermediate', 'retreat.fire.on': 'intermediate', 'retreat.nuisance.on': 'intermediate',
  'retreat.flood.more': 'advanced', 'retreat.fire.more': 'advanced', 'retreat.nuisance.more': 'advanced', // the shares of residents who move
  'extent.flood': 'intermediate', 'extent.fire': 'intermediate', 'buffer.fire': 'intermediate', // what counts as exposed
  noise: 'advanced', // aviation noise band
  'nuisance.buffer': 'intermediate', // the buffer distance, with a picker for the kind of nuisance
  'nuisance.relocate': 'advanced', // provocation: the facility itself leaves (#154)
  'fire.w': 'intermediate', 'nuisance.w': 'intermediate', // how strongly wildfire and nuisance land repel new homes
  mitigation: 'intermediate', 'mitigation.penalty': 'advanced',
  showHazards: 'intermediate',
  keepInfrastructure: 'advanced', cleanJobs: 'advanced',
  // ---- metrics panel ----
  'metrics.hero': 'beginner',
  'metrics.homes': 'beginner', 'metrics.jobs': 'beginner', 'metrics.greenHa': 'beginner',
  'metrics.greenPerResident': 'intermediate', 'metrics.densityDuAc': 'intermediate', 'metrics.imperviousShare': 'intermediate',
  'metrics.developedHa': 'intermediate', 'metrics.jobsPerHome': 'intermediate',
  'metrics.access': 'beginner', // the "Access" meters: two at Beginner (near a bus stop, near green space), three from Intermediate
  'metrics.transitShare': 'beginner', 'metrics.frequentShare': 'intermediate', 'metrics.nearGreenShare': 'beginner', 'metrics.walkShedShare': 'intermediate', // the walk-to-a-center meter
  'metrics.fifteen': 'beginner', 'metrics.fifteenMore': 'intermediate', // the 15-minute city: the one headline meter, then each function (#129)
  'metrics.transitLine': 'intermediate',
  'metrics.network': 'advanced',
  'metrics.streets': 'advanced',
  'metrics.street': 'beginner', // the street-space overlay's group: benefits and costs, only while the overlay is on
  'metrics.risks': 'intermediate',
  'metrics.water': 'beginner', // the water-led overlay's group (#127)
  'metrics.retreated': 'intermediate',
  'metrics.relocated': 'advanced', // the relocation provocation's numbers (#154), shown only while a facility is relocated
  'metrics.who': 'intermediate', // who the retreats move: renters, rent burden and income (#153)
  'metrics.rightsize': 'intermediate', // the right-sizing overlay's numbers (#128)
  'metrics.compare': 'advanced',
  'metrics.footnote': 'beginner',
  // ---- toolbar, legend, view cluster ----
  epoch: 'beginner',
  mapColors: 'intermediate',
  layers: 'intermediate',
  legend: 'intermediate',
  view: 'intermediate',
  'view.tilt': 'advanced',
  'view.relief': 'advanced',
} as const satisfies Record<string, Level>;

export type ControlId = keyof typeof CONTROL_LEVELS;

/** Elements a tour can point at (`data-tour`), and the lowest level at which each is on screen. */
export const TOUR_TARGETS = {
  map: 'beginner',
  epoch: 'beginner',
  scenarios: 'beginner',
  target: 'beginner',
  headline: 'beginner', // population, homes and the two access meters
  help: 'beginner',
  profile: 'intermediate',
  steps: 'intermediate',
  'flood-weight': 'intermediate',
  layers: 'intermediate',
  legend: 'intermediate',
  plan: 'advanced',
  'growth-model': 'advanced', // only while the Growth plan is selected
  'transit-network': 'advanced',
  'transit-table': 'advanced',
  retreat: 'advanced',
  mitigation: 'intermediate',
  overlays: 'beginner', // the Overlays section: stackable alternative plans on the seven steps
  'view-panel': 'intermediate',
  'view-relief': 'advanced',
  city: 'beginner',
  levels: 'beginner',
} as const satisfies Record<string, Level>;

export type TourTarget = keyof typeof TOUR_TARGETS;

export const rank = (l: Level): number => LEVELS.indexOf(l);

/** Tag a control with its level from the table. */
export function lv<T extends HTMLElement>(id: ControlId, node: T): T {
  node.dataset.level = CONTROL_LEVELS[id];
  return node;
}

/** Tag a container with the lowest level of any control inside it. */
export function lvMin<T extends HTMLElement>(node: T, ...ids: ControlId[]): T {
  node.dataset.level = ids.map((i) => CONTROL_LEVELS[i]).sort((a, b) => rank(a) - rank(b))[0];
  return node;
}

/** Whether an element, or an ancestor, carries a level tag. */
export function hasLevelTag(node: HTMLElement): boolean {
  return node.closest('[data-level]') !== null;
}

/** Mark an element as a tour target. */
export function tour<T extends HTMLElement>(id: TourTarget, node: T): T {
  node.dataset.tour = id;
  return node;
}

// ------------------------------------------------------------------------------ current level

const KEY = 'citymorph.level';
const TOUR_KEY = (l: Level) => `citymorph.tour.${l}`;

function read(key: string): string | null {
  try { return localStorage.getItem(key); } catch { return null; }
}
function write(key: string, value: string): void {
  try { localStorage.setItem(key, value); } catch { /* no storage: the choice just won't persist */ }
}

export const isLevel = (v: unknown): v is Level => LEVELS.includes(v as Level);

let current: Level = 'beginner';
let chosen = false;
const listeners: ((l: Level) => void)[] = [];

function paintBody(): void {
  if (typeof document !== 'undefined' && document.body) document.body.dataset.level = current;
}

/** Read the stored level, or pick the default for a first-time or returning visitor. */
export function initLevel(): void {
  const stored = read(KEY);
  if (isLevel(stored)) {
    current = stored;
    chosen = true;
  } else if (returningVisitor) {
    // Existing settings: keep everything available, and don't greet them with a welcome or a tour.
    current = 'advanced';
    chosen = true;
    write(KEY, current);
    for (const l of LEVELS) write(TOUR_KEY(l), '1');
  } else {
    current = 'beginner';
    chosen = false;
  }
  paintBody();
}

export const getLevel = (): Level => current;

/**
 * The map colors a level opens on (#133). Beginner opens on the change map ("Where growth goes"): it is
 * the one map that already follows the app's color rule (green is new development, red is removal), so
 * the first picture a newcomer sees says what the plan adds and takes away. The transect zones, an
 * intensity ramp that is neither green nor red, are the working map for the levels that read zones.
 */
export const defaultMapMode = (l: Level): 'change' | 'zones' => (l === 'beginner' ? 'change' : 'zones');
/** Whether a level was ever chosen (false until the first visitor leaves the welcome). */
export const levelChosen = (): boolean => chosen;

/** Switch level. `persist` false (a shared link, issue #92) uses the level for this visit only and leaves the stored choice alone. */
export function setLevel(l: Level, persist = true): void {
  chosen = true;
  if (persist) write(KEY, l);
  if (l === current) return paintBody();
  current = l;
  paintBody();
  for (const fn of listeners) fn(l);
}

export function onLevel(fn: (l: Level) => void): void {
  listeners.push(fn);
}

export const tourSeen = (l: Level): boolean => read(TOUR_KEY(l)) === '1';
export const markTourSeen = (l: Level): void => write(TOUR_KEY(l), '1');

initLevel();
