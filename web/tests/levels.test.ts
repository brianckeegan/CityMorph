// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PROFILES, PROFILE_GROUPS, applyProfile, defaultParams } from '../src/sim/presets';
import type { Manifest } from '../src/types';
import { ControlPanel } from '../src/ui/controls';
import { CONTROL_LEVELS, LEVELS, type Level, TOUR_TARGETS, rank, setLevel, getLevel, hasLevelTag } from '../src/ui/levels';
import { HELP } from '../src/ui/help';
import { MetricsPanel } from '../src/ui/metrics';
import { BEGINNER_SCENARIOS, PROFILE_CARDS } from '../src/ui/scenarios';
import { startTour, stopTour, targetsOf } from '../src/ui/tour';
import { TOURS } from '../src/ui/tours';

const sources = import.meta.glob('../src/**/*.ts', { query: '?raw', import: 'default', eager: true }) as Record<string, string>;
const indexHtml = Object.values(import.meta.glob('../index.html', { query: '?raw', import: 'default', eager: true }))[0] as string;

const manifest = {
  name: 'Testville', place: 'Testville', slug: 'testville', crs: 'EPSG:26913', extent: [0, 0, 1000, 1000], cellSize: 100, nx: 10, ny: 10,
  fields: [], heightmap: { w: 2, h: 2, res: 1, min: 0, scale: 1 }, centers: [], blueLine: 1800, backdropElevation: 0,
  assumptions: { m2PerResident: {}, m2PerJob: 45, floorHeight: 3.5, baselineNote: '' },
  baseline: { population: 100_000, jobs: 50_000, buildings: 1 }, viewTargets: 1, walkGraph: { nodes: 1, arcs: 1 },
  hazards: { quasiNuisances: { hospital: { count: 2 } }, nuisances: {} }, schools: { count: 1, names: [] },
} as unknown as Manifest;

/** Whether an element is hidden at `level` by a data-level tag on it or on any ancestor. */
function shownAt(e: Element, level: Level): boolean {
  for (let n: Element | null = e; n; n = n.parentElement) {
    const need = (n as HTMLElement).dataset?.level as Level | undefined;
    if (need && rank(need) > rank(level)) return false;
    if (level !== 'beginner' && n.classList.contains('beginner-only')) return false;
    if (level !== 'intermediate' && n.classList.contains('intermediate-only')) return false;
    if (level === 'intermediate' && n.classList.contains('profile-list')) return false;
  }
  return true;
}
const shown = (root: ParentNode, sel: string, level: Level) => [...root.querySelectorAll(sel)].filter((e) => shownAt(e, level));

let controls: ControlPanel;
let params = defaultParams(1800, 100_000);
beforeEach(() => {
  localStorage.clear();
  params = defaultParams(1800, 100_000);
  controls = new ControlPanel(params, manifest, () => {}, () => {});
  document.body.append(controls.root);
  setLevel('beginner');
});
afterEach(() => {
  stopTour();
  document.body.innerHTML = '';
});

describe('level table', () => {
  it('assigns every entry a known level', () => {
    for (const l of Object.values(CONTROL_LEVELS)) expect(LEVELS).toContain(l);
    for (const l of Object.values(TOUR_TARGETS)) expect(LEVELS).toContain(l);
  });

  it('tags every control in the plan & settings panel', () => {
    const untagged = [...controls.root.querySelectorAll('input, select, button, summary')]
      .filter((e) => !e.closest('.info') && !(e as HTMLElement).classList.contains('info'))
      .filter((e) => !hasLevelTag(e as HTMLElement));
    expect(untagged.map((e) => e.outerHTML.slice(0, 80))).toEqual([]);
  });

  it('tags every section of the metrics panel', () => {
    const metrics = new MetricsPanel('');
    const untagged = [...metrics.root.children].filter((e) => !(e as HTMLElement).dataset.level);
    expect(untagged.map((e) => e.outerHTML.slice(0, 80))).toEqual([]);
  });
});

describe('what each level shows', () => {
  it('Beginner: three scenario cards, four sliders (the target, the two that move people and the clustering pull), one step panel (centers, for editing them on the map)', () => {
    expect(shown(controls.root, '.scenario-card', 'beginner')).toHaveLength(3);
    // Step 3 opens at every level for "Edit centers on map" (#162), the only way to add a center; its counts and list stay Advanced.
    expect(shown(controls.root, 'details.step:not(.overlays-section)', 'beginner')).toHaveLength(1);
    expect(shown(controls.root, '.seed-editor input[type=checkbox]', 'beginner')).toHaveLength(1);
    expect(shown(controls.root, '.center-list', 'beginner')).toHaveLength(0);
    expect(shown(controls.root, 'input[type=range]', 'beginner')).toHaveLength(4);
    expect(shown(controls.root, '#profile', 'beginner')).toHaveLength(0);
    expect(shown(controls.root, '.plan-switch', 'beginner')).toHaveLength(0);
  });

  it('the three cards are distinct profiles that exist', () => {
    const ids = BEGINNER_SCENARIOS.map((s) => s.id);
    expect(new Set(ids).size).toBe(3);
    for (const id of ids) expect(PROFILES[id]).toBeTruthy();
    expect(controls.root.querySelectorAll('.scenario-card')).toHaveLength(3);
  });

  it('Intermediate: all ten profiles, the main step panels, no plan switch or growth', () => {
    expect(shown(controls.root, '.scenario-card', 'intermediate')).toHaveLength(0);
    expect(shown(controls.root, '.profile-card', 'intermediate')).toHaveLength(10);
    expect(shown(controls.root, '#profile', 'intermediate')).toHaveLength(0); // the list is Advanced only
    expect(shown(controls.root, '#profile', 'advanced')).toHaveLength(1);
    expect(shown(controls.root, '.profile-card', 'advanced')).toHaveLength(0);
    expect(controls.root.querySelectorAll('#profile option')).toHaveLength(10);
    expect(shown(controls.root, 'details.step:not(.overlays-section)', 'intermediate')).toHaveLength(5); // steps 2, 3 (centers: the edit toggle only, #162), 4, 5 and 6
    expect(shown(controls.root, '.plan-switch', 'intermediate')).toHaveLength(0);
    expect(shown(controls.root, '#growth-model', 'intermediate')).toHaveLength(0);
    // The main sliders only: fewer than Advanced shows.
    expect(shown(controls.root, 'input[type=range]', 'intermediate').length).toBeLessThan(shown(controls.root, 'input[type=range]', 'advanced').length);
  });

  it('shows the Overlays section at every level: the switch at Beginner, the rest from Intermediate (#128, #129)', () => {
    const switches = (level: Level) => shown(controls.root, '.overlay-card > .toggle-row, .overlay-card > .toggle', level);
    expect(shown(controls.root, 'details.overlays-section', 'beginner')).toHaveLength(1);
    // One switch per overlay card (right-sizing hides itself only in a clean slate).
    // The clustering overlay (#163) has no switch: its pull slider is the one control at Beginner.
    expect(switches('beginner')).toHaveLength(controls.root.querySelectorAll('.overlay-card:not([data-overlay="cluster"])').length);
    expect(switches('beginner').length).toBeGreaterThanOrEqual(2);
    expect(shown(controls.root, '.overlay-card input[type=range]', 'beginner')).toHaveLength(1);
    expect(shown(controls.root, '.overlay-card[data-overlay="cluster"] input[type=range]', 'beginner')).toHaveLength(1);
    expect(shown(controls.root, '.overlay-card input[type=range]', 'intermediate').length).toBeGreaterThan(0);
  });

  it('the clustering card: the pull at Beginner, Follow transit and the note from Intermediate, the reach at Advanced (#163)', () => {
    const sliders = (level: Level) => shown(controls.root, '.overlay-card[data-overlay="cluster"] .slider label', level).map((l) => l.textContent);
    expect(sliders('beginner')).toEqual(['Spread out or cluster new development']);
    expect(sliders('intermediate')).toEqual(['Spread out or cluster new development', 'Follow transit']);
    expect(sliders('advanced')).toEqual(['Spread out or cluster new development', 'Follow transit', 'Reach of the pull']);
    expect(shown(controls.root, '.overlay-card[data-overlay="cluster"] .cluster-note', 'beginner')).toHaveLength(0);
    expect(shown(controls.root, '.overlay-card[data-overlay="cluster"] .cluster-note', 'intermediate')).toHaveLength(1);
    // The end labels, with the middle marked.
    expect(shown(controls.root, '.overlay-card[data-overlay="cluster"] .slider-ends span', 'beginner').map((s) => s.textContent)).toEqual(['Spread out', 'As today', 'Clustered on transit']);
  });

  it('Advanced: every control', () => {
    const all = [...controls.root.querySelectorAll('input, select, button')].filter((e) => !e.closest('.beginner-only, .intermediate-only'));
    expect(shown(controls.root, 'details.step:not(.overlays-section)', 'advanced')).toHaveLength(7);
    expect(all.filter((e) => !shownAt(e, 'advanced'))).toEqual([]);
    expect(shown(controls.root, '.plan-switch', 'advanced')).toHaveLength(1);
    expect(shown(controls.root, '#growth-model', 'advanced')).toHaveLength(1);
  });
});

describe('today\u2019s frequent transit in the plan (#160)', () => {
  const summary = (routes: number) => ({ ...manifest, transit: { routes, source: 'gtfs' } }) as unknown as Manifest;
  const panel = (m: Manifest, on: () => void = () => {}) => {
    document.body.innerHTML = '';
    const c = new ControlPanel(params, m, on, () => {});
    document.body.append(c.root);
    return c;
  };
  const keep = (c: ControlPanel) => [...c.root.querySelectorAll<HTMLElement>('.toggle')].find((e) => /frequent network/.test(e.textContent!));
  const near = (c: ControlPanel) => [...c.root.querySelectorAll<HTMLElement>('.slider')].find((e) => /Favor frequent transit/.test(e.textContent!));
  const net = (scaffold: object | undefined, settings = '2|80|0|scaffold:0k') =>
    ({ settings, scaffold, metrics: { km: 100, stops: 10, coverage: 0.5 } }) as unknown as Parameters<ControlPanel['showNetwork']>[0];

  it('has no control where the city has no frequent line, or no transit data', () => {
    for (const c of [panel(manifest), panel(summary(0))]) {
      expect(keep(c)).toBeUndefined();
      expect(near(c)).toBeUndefined();
    }
  });

  it('shows the switch from Intermediate and the slider at Advanced, in sprawl repair only', () => {
    const c = panel(summary(4));
    const at = (e: Element) => LEVELS.filter((l) => shownAt(e, l));
    expect(at(keep(c)!)).toEqual(['intermediate', 'advanced']);
    expect(at(near(c)!)).toEqual(['advanced']);
    const hidden = (e: Element) => !!e.closest('.plan-off, [hidden]');
    expect([hidden(keep(c)!), hidden(near(c)!)]).toEqual([false, false]);
    for (const plan of ['clean', 'growth'] as const) {
      params.plan = plan;
      c.sync();
      expect([hidden(keep(c)!), hidden(near(c)!)], plan).toEqual([true, true]);
    }
  });

  it('the switch redesigns the network only, the slider reruns the plan, and both follow the settings', () => {
    const run = vi.fn(), redesign = vi.fn();
    const c = panel(summary(4), run);
    c.onNetworkChange = redesign;
    keep(c)!.querySelector('input')!.click();
    expect(params.scaffold.keep).toBe(true);
    expect([run.mock.calls.length, redesign.mock.calls.length]).toEqual([0, 1]);
    params.scaffold = { siting: 0.25, prior: 0, keep: false };
    c.sync();
    expect(keep(c)!.querySelector('input')!.checked).toBe(false);
    expect(near(c)!.querySelector('input')!.value).toBe('0.25');
  });

  it('says how much is new and how much is kept, and when a kept line meets nothing', () => {
    params.scaffold.keep = true;
    const c = panel(summary(4));
    const note = () => keep(c)!.closest('.lvg')!.querySelector('.move-note')!;
    c.showNetwork(net(undefined, '2|80|0')); // the network from before the switch
    expect(note().textContent).toMatch(/Designing/);
    c.showNetwork(net({ reusedKm: 60, newKm: 40, frequentKm: 50, looseKm: 0 }));
    expect(note().textContent).toMatch(/follows today.*is new\.$/);
    c.showNetwork(net({ reusedKm: 60, newKm: 40, frequentKm: 50, looseKm: 3 }));
    expect(note().textContent).toMatch(/does not meet the new ones/);
    params.scaffold.keep = false;
    c.sync();
    expect((note() as HTMLElement).hidden).toBe(true);
  });
});

describe('switching levels', () => {
  it('never changes the params', () => {
    params.plan = 'growth';
    params.targetResidents = 12_345;
    params.penalties.flood.weight = 0.7;
    const before = JSON.stringify(params);
    for (const l of [...LEVELS, 'intermediate', 'beginner'] as Level[]) setLevel(l);
    expect(JSON.stringify(params)).toBe(before);
  });

  it('says so when the plan uses settings the level hides', () => {
    params.plan = 'clean';
    controls.sync();
    setLevel('intermediate');
    const note = controls.root.querySelector('.level-note')!;
    expect(note.textContent).toMatch(/clean slate/);
    setLevel('advanced');
    // Advanced shows the plan's settings, so there is nothing to say once the next change repaints the note.
    controls.sync();
    expect(controls.root.querySelector('.level-note')!.textContent).toBe('');
  });

  it('picking a card applies its profile', () => {
    const card = controls.root.querySelector<HTMLButtonElement>('.scenario-card[data-profile="safe_ground"]')!;
    card.click();
    expect(params.retreat.flood).toBe(1);
    expect(card.getAttribute('aria-checked')).toBe('true');
  });
});

describe('profile cards (#111)', () => {
  it('every profile has a card and every card is a profile', () => {
    expect(Object.keys(PROFILE_CARDS).sort()).toEqual(Object.keys(PROFILES).sort());
    for (const [id, c] of Object.entries(PROFILE_CARDS)) {
      expect(c.id).toBe(id);
      expect(c.text.length).toBeGreaterThan(20);
    }
    expect(BEGINNER_SCENARIOS.map((c) => c.id)).toHaveLength(3);
  });

  it('each art string is a decorative SVG in the shared frame', () => {
    for (const c of Object.values(PROFILE_CARDS)) {
      const doc = new DOMParser().parseFromString(c.art, 'image/svg+xml');
      expect(doc.querySelector('parsererror')).toBeNull();
      const svg = doc.documentElement;
      expect(svg.tagName).toBe('svg');
      expect(svg.getAttribute('viewBox')).toBe('0 0 96 56');
      expect(svg.getAttribute('role')).toBe('presentation');
      expect(svg.querySelector('rect[fill="#efeadf"]')).not.toBeNull();
    }
  });

  it('Intermediate groups the ten cards under the four headings', () => {
    setLevel('intermediate');
    const heads = [...controls.root.querySelectorAll('.profile-group')].map((e) => e.textContent);
    expect(heads).toEqual(PROFILE_GROUPS);
    expect(controls.root.querySelectorAll('.profile-card')).toHaveLength(10);
    for (const b of controls.root.querySelectorAll('.profile-card')) expect(b.getAttribute('aria-label')).toBeTruthy();
  });

  it('picking a card applies the profile exactly as the list did', () => {
    setLevel('intermediate');
    const viaList = defaultParams(1800, 100_000);
    const viaCard = params;
    for (const key of Object.keys(PROFILES)) {
      const listPanel = new ControlPanel(viaList, manifest, () => {}, () => {});
      const sel = listPanel.root.querySelector<HTMLSelectElement>('#profile')!;
      sel.value = key;
      sel.dispatchEvent(new Event('change'));
      controls.root.querySelector<HTMLButtonElement>(`.profile-card[data-profile="${key}"]`)!.click();
      expect(JSON.parse(JSON.stringify(viaCard))).toEqual(JSON.parse(JSON.stringify(viaList)));
      expect(controls.profileKey).toBe(key);
      expect(controls.root.querySelector(`.profile-card[data-profile="${key}"]`)!.getAttribute('aria-checked')).toBe('true');
      expect(controls.root.querySelectorAll('.profile-card[aria-checked="true"]')).toHaveLength(1);
    }
    expect(applyProfile).toBeTypeOf('function');
  });

  it('a profile chosen elsewhere (a shared link) marks its card', () => {
    controls.showProfile('park_city');
    expect(controls.root.querySelector('.profile-card[data-profile="park_city"]')!.getAttribute('aria-checked')).toBe('true');
  });
});

describe('Beginner scenario cards and the plan (#88)', () => {
  it('picking a card from a clean slate or growth plan returns to the sprawl repair plan', () => {
    for (const plan of ['clean', 'growth'] as const) {
      params.plan = plan;
      controls.sync();
      expect(controls.root.querySelector('.level-note')!.textContent).toBe('');
      setLevel('intermediate');
      setLevel('beginner');
      const note = controls.root.querySelector('.level-note')!.textContent!;
      expect(note).toMatch(/Pick a scenario/);
      const card = controls.root.querySelector<HTMLButtonElement>('.scenario-card[data-profile="transit_corridor_city"]')!;
      expect(card.getAttribute('aria-checked')).toBe('false');
      card.click();
      expect(params.plan).toBe('repair');
      expect(controls.root.classList.contains('plan-clean')).toBe(false);
      expect(card.getAttribute('aria-checked')).toBe('true');
      expect(controls.root.querySelector('.level-note')!.textContent).toBe('');
    }
  });
});

describe('plain Beginner wording (#88)', () => {
  it('the access, green space and headline tooltips have Beginner versions without thresholds or units', () => {
    for (const k of ['transitShare', 'nearGreenShare', 'population', 'homes', 'jobs', 'greenHa'] as const) {
      const h = HELP[k] as { beginner?: string };
      expect(h.beginner, k).toBeTruthy();
      expect(h.beginner!, k).not.toMatch(/\{|\d|retreat|footprint/);
    }
  });

  it('Beginner shows two access meters, Intermediate three', () => {
    const meters = ['metrics.walkShedShare', 'metrics.transitShare', 'metrics.nearGreenShare'] as const;
    expect(meters.filter((m) => CONTROL_LEVELS[m] === 'beginner')).toHaveLength(2);
    expect(meters.filter((m) => rank(CONTROL_LEVELS[m]) <= rank('intermediate'))).toHaveLength(3);
  });
});

describe('persistence and first visit', () => {
  it('stores the chosen level and reads it back', async () => {
    setLevel('intermediate');
    expect(localStorage.getItem('citymorph.level')).toBe('intermediate');
    vi.resetModules();
    const fresh = await import('../src/ui/levels');
    expect(fresh.getLevel()).toBe('intermediate');
    expect(fresh.levelChosen()).toBe(true);
  });

  it('a first-time visitor has no level chosen and behaves as Beginner', async () => {
    localStorage.clear();
    vi.resetModules();
    const fresh = await import('../src/ui/levels');
    expect(fresh.levelChosen()).toBe(false);
    expect(fresh.getLevel()).toBe('beginner');
    expect(localStorage.getItem('citymorph.level')).toBeNull();
  });

  it('a returning visitor with other settings starts at Advanced and skips the tours', async () => {
    localStorage.clear();
    localStorage.setItem('citymorph.units', 'imperial');
    vi.resetModules();
    const fresh = await import('../src/ui/levels');
    expect(fresh.getLevel()).toBe('advanced');
    expect(fresh.levelChosen()).toBe(true);
    expect(fresh.tourSeen('beginner')).toBe(true);
  });
});

describe('tour data', () => {
  const pointedAt = (() => {
    const ids = new Set<string>();
    for (const src of Object.values(sources)) for (const m of src.matchAll(/\btour\(\s*'([\w-]+)'/g)) ids.add(m[1]);
    for (const m of indexHtml.matchAll(/data-tour="([\w-]+)"/g)) ids.add(m[1]);
    return ids;
  })();

  it('every step points at a known element that exists in the app at its level', () => {
    for (const level of LEVELS) {
      expect(TOURS[level].length).toBeGreaterThanOrEqual(5);
      expect(TOURS[level].length).toBeLessThanOrEqual(8);
      for (const s of TOURS[level]) {
        expect(TOUR_TARGETS[s.target], `${level}: ${s.target}`).toBeTruthy();
        expect(rank(TOUR_TARGETS[s.target]), `${level}: ${s.target} is not shown at ${level}`).toBeLessThanOrEqual(rank(level));
        expect(pointedAt.has(s.target), `${s.target} is tagged somewhere in src`).toBe(true);
        expect(s.title.length).toBeGreaterThan(0);
      }
    }
  });

  it('the plan panel\u2019s tour targets are found there and respect the level', () => {
    expect(targetsOf('scenarios', 'beginner', controls.root)).toHaveLength(1);
    expect(targetsOf('scenarios', 'intermediate', controls.root)).toHaveLength(1); // present, but hidden by .beginner-only
    expect(targetsOf('profile', 'beginner', controls.root)).toHaveLength(0);
    expect(targetsOf('profile', 'intermediate', controls.root)).toHaveLength(1);
    expect(targetsOf('plan', 'intermediate', controls.root)).toHaveLength(0);
    expect(targetsOf('plan', 'advanced', controls.root)).toHaveLength(1);
    expect(targetsOf('flood-weight', 'intermediate', controls.root)).toHaveLength(1);
    expect(targetsOf('flood-weight', 'beginner', controls.root)).toHaveLength(0);
    expect(targetsOf('target', 'beginner', controls.root)).toHaveLength(1);
  });
});

describe('tour engine', () => {
  const rect = { x: 20, y: 20, left: 20, top: 20, right: 220, bottom: 60, width: 200, height: 40, toJSON: () => ({}) } as DOMRect;
  const host = { openPanel: vi.fn() };
  let stage: HTMLElement;
  let help: HTMLElement;

  beforeEach(() => {
    vi.useFakeTimers();
    Element.prototype.getBoundingClientRect = () => rect;
    Element.prototype.scrollIntoView = () => {};
    stage = document.createElement('main');
    stage.id = 'stage';
    stage.dataset.tour = 'map';
    help = document.createElement('button');
    help.dataset.tour = 'help';
    const levels = document.createElement('div');
    levels.dataset.tour = 'levels';
    const headline = new MetricsPanel('');
    document.body.append(stage, help, levels, headline.root);
    setLevel('beginner');
  });
  afterEach(() => vi.useRealTimers());

  const callout = () => document.querySelector<HTMLElement>('.tour-callout');
  const title = () => callout()?.querySelector('.tour-title')?.textContent;
  const button = (name: string) => [...callout()!.querySelectorAll('button')].find((b) => b.textContent === name)!;

  it('spotlights a step and walks forward and back', () => {
    startTour('beginner', host);
    expect(callout()?.getAttribute('role')).toBe('dialog');
    expect(callout()?.getAttribute('aria-labelledby')).toBe('tour-title');
    expect(document.activeElement).toBe(callout());
    expect(document.querySelector('.tour-spot')).toBeTruthy();
    expect(title()).toBe('The map');
    expect((button('Back') as HTMLButtonElement).disabled).toBe(true);
    button('Next').click();
    expect(title()).not.toBe('The map');
    button('Back').click();
    expect(title()).toBe('The map');
  });

  it('skips steps whose element is not there at this level, and counts only the rest', () => {
    startTour('beginner', host);
    const seen: string[] = [];
    for (let k = 0; k < 12 && callout(); k++) {
      seen.push(title()!);
      const n = callout()!.querySelector('.tour-count')!.textContent!;
      expect(n).toContain(`step ${k + 1} of`);
      button(button('Done') ? 'Done' : 'Next').click();
    }
    // The toolbar (Today / Repaired) was never added to this page, so that step is skipped.
    expect(seen).not.toContain('Today or repaired');
    expect(seen).toContain('Pick a scenario');
    expect(callout()).toBeNull();
  });

  it('closes on Skip and on Esc, and records the level\u2019s tour as seen', () => {
    startTour('beginner', host);
    expect(localStorage.getItem('citymorph.tour.beginner')).toBe('1');
    button('Skip tour').click();
    expect(callout()).toBeNull();
    expect(document.querySelector('.tour-spot')).toBeNull();
    startTour('beginner', host);
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    expect(callout()).toBeNull();
  });

  it('an interactive step advances on its action', () => {
    startTour('beginner', host);
    expect(title()).toBe('The map');
    stage.dispatchEvent(new Event('pointerdown', { bubbles: true }));
    vi.advanceTimersByTime(1000);
    expect(title()).not.toBe('The map');
  });

  it('skips a step whose element is hidden at the current level', () => {
    setLevel('intermediate');
    startTour('intermediate', host);
    const titles: string[] = [];
    for (let k = 0; k < 12 && callout(); k++) { titles.push(title()!); button(button('Done') ? 'Done' : 'Next').click(); }
    expect(titles).not.toContain('Three plans');
  });

  it('opens the dock panel a step needs', () => {
    startTour('beginner', host);
    expect(host.openPanel).toHaveBeenCalledWith('metrics');
    expect(getLevel()).toBe('beginner');
  });
});
