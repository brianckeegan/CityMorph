/**
 * The guided tours (issue #78), as data: each level has a list of steps, and adding a step is one more
 * entry. A step points at an element by its `data-tour` id (set with `tour()` in the panels, listed in
 * TOUR_TARGETS in levels.ts with the lowest level that shows it). A step whose element is hidden at the
 * current level, or not on screen, is skipped.
 */
import type { Level, TourTarget } from './levels';
import type { PanelKey } from './panels';

export interface TourStep {
  target: TourTarget;
  title: string;
  /** What it is and what to try, in plain words. */
  text: string;
  /** Wait for the action the step describes: the step advances when one of `events` fires inside `within`
   *  (default: the target). Next stays available. */
  advanceOn?: { events: string[]; within?: string; hint: string };
  /** A dock panel to open before pointing at the target. */
  panel?: PanelKey;
}

const MAP: TourStep = {
  target: 'map', title: 'The map',
  text: 'This is the city. Drag to move around, scroll or pinch to zoom, and rotate with a right-click drag or by twisting two fingers. Green is what the plan builds, and red is what it removes.',
  advanceOn: { events: ['pointerdown'], hint: 'Try it: drag the map.' },
};

export const TOURS: Record<Level, TourStep[]> = {
  beginner: [
    MAP,
    {
      target: 'epoch', title: 'Today or repaired',
      text: 'Flip between the city as it is today and the city after the repair, to see what changes.',
      advanceOn: { events: ['click'], hint: 'Try it: tap Today, then Repaired.' },
      panel: 'toolbar',
    },
    {
      target: 'scenarios', title: 'Pick a scenario',
      text: 'Three ways to repair the city, each with a different goal. Choose one and the map and numbers update.',
      advanceOn: { events: ['click'], within: '.scenario-card', hint: 'Try it: pick a scenario.' },
    },
    {
      target: 'target', title: 'New residents to welcome',
      text: 'How many new neighbors the city should make room for. Slide it up to see where the homes go. The two sliders under it move people who live here today: out of outlying car-dependent areas and out of flood, fire and nuisance zones, into the walkable centers.',
      advanceOn: { events: ['input'], hint: 'Try it: move the slider.' },
    },
    {
      target: 'headline', title: 'What it adds up to',
      text: 'The population, the homes, and how many people live near a bus stop or a park, compared with today.',
      panel: 'metrics',
    },
    {
      target: 'overlays', title: 'A different plan',
      text: 'Overlays change the plan itself. Street space quiets the side streets between the main roads and gives some of the street back as green space. Switch it on and watch the numbers, including what it costs the main roads.',
      advanceOn: { events: ['change'], hint: 'Try it: switch on Street space.' },
    },
    {
      target: 'help', title: 'Help is one tap away',
      text: 'Press ? to explain every setting and number in plain words. The small i buttons explain one at a time.',
    },
    {
      target: 'levels', title: 'More when you want it',
      text: 'Switch to Intermediate for all ten scenarios and the main settings. Your plan stays exactly as it is.',
    },
  ],
  intermediate: [
    {
      target: 'profile', title: 'All ten scenarios',
      text: 'Each scenario sets many details at once, grouped by what it aims for. Pick one, then fine-tune below.',
      advanceOn: { events: ['change'], hint: 'Try it: choose another scenario.' },
    },
    {
      target: 'steps', title: 'The plan, step by step',
      text: 'The repair runs in steps: which land to protect, where the centers go, transit, how tall and green, and hazards. Open a step to change it.',
    },
    {
      target: 'flood-weight', title: 'A setting you can try',
      text: 'Weight is how strongly the plan avoids this kind of land. Slide it up to keep homes off floodplains, and watch the map.',
      advanceOn: { events: ['input'], hint: 'Try it: drag the weight.' },
    },
    {
      target: 'layers', title: 'Layers and colors',
      text: 'Choose what the map colors show, and turn streets, flood zones and other layers on or off.',
      advanceOn: { events: ['change'], within: 'select', hint: 'Try it: change the map colors.' },
      panel: 'toolbar',
    },
    {
      target: 'legend', title: 'The legend',
      text: 'Says what each color on the map means. It follows the map colors you pick.',
      panel: 'legend',
    },
    {
      target: 'map', title: 'Look at one spot',
      text: 'Hover over any spot on the map (or tap it on a touch screen) to see what is there today, what the plan puts there and why. The i beside a figure lists the settings behind it.',
      advanceOn: { events: ['pointermove', 'pointerdown'], hint: 'Try it: point at the map.' },
    },
    {
      target: 'view-panel', title: 'Turn the view',
      text: 'Rotate, go back to north, look straight down with Plan view, or reset to the starting view.',
      panel: 'view',
    },
  ],
  advanced: [
    {
      target: 'plan', title: 'Three plans',
      text: 'Sprawl repair retrofits today\u2019s city. A clean slate lays out a new city for the same people on the same land. Growth lets a city grow by a simple physical rule.',
    },
    {
      target: 'growth-model', title: 'Growth models',
      text: 'With the Growth plan chosen, pick the rule the city grows by and adjust its settings. To place seeds by hand, turn on Edit centers on map in Step 3: click open land to add one, click a seed for its options.',
    },
    {
      target: 'transit-network', title: 'Transit design',
      text: 'Three ways to design a bus network for the plan, each with its own settings. Switch between them to compare.',
    },
    {
      target: 'transit-table', title: 'Compare the networks',
      text: 'How each design does on the same plan: line length, stops, residents near a stop and how fast a trip is. Click a column to use it.',
      panel: 'metrics',
    },
    {
      target: 'retreat', title: 'Hazards and retreat',
      text: 'Floods, wildfire and nuisances: how far each reaches and what share of the people living there move to safer centers.',
    },
    {
      target: 'mitigation', title: 'Flood mitigation',
      text: 'An alternative to retreat: remove land from the floodplain with a channel, levee, detention basins, fill or stream restoration, and compare the two in the table.',
    },
    {
      target: 'view-relief', title: 'Tilt and terrain relief',
      text: 'Tilt the view, and raise or flatten the terrain to see how the land shapes the plan.',
      panel: 'view',
    },
    {
      target: 'city', title: 'Another city',
      text: 'Switch to another prebuilt city, or load any US city and build it in your browser.',
    },
  ],
};
