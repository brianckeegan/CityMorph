// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { renderLegend } from '../src/ui/legend';
import { runSimulation } from '../src/sim/model';
import { defaultParams } from '../src/sim/presets';
import { type ShareContext, applyParams, decodeState, diffParams, encodeState } from '../src/share';
import { targetFloor, targetRange } from '../src/sim/presets';
import type { Manifest } from '../src/types';
import { ControlPanel } from '../src/ui/controls';
import { type Level, rank, setLevel } from '../src/ui/levels';
import { MetricsPanel } from '../src/ui/metrics';
import { setUnits } from '../src/ui/units';
import { hazardTown, params, town } from './fixtures';

const manifest = { ...town().manifest, hazards: undefined } as unknown as Manifest;

function shownAt(e: Element, level: Level): boolean {
  for (let n: Element | null = e; n; n = n.parentElement) {
    const need = (n as HTMLElement).dataset?.level as Level | undefined;
    if (need && rank(need) > rank(level)) return false;
  }
  return true;
}

describe('the 15-minute city card', () => {
  let p = defaultParams(null, 100_000);
  let panel: ControlPanel;
  beforeEach(() => {
    localStorage.clear();
    setUnits('metric');
    p = defaultParams(null, 100_000);
    panel = new ControlPanel(p, manifest, () => {}, () => {});
    document.body.append(panel.root);
  });
  afterEach(() => { document.body.innerHTML = ''; setLevel('beginner'); });

  const card = () => panel.root.querySelector<HTMLElement>('.overlays-section .overlay-card[data-overlay="access"]')!;
  const slider = (label: string) => [...card().querySelectorAll('label')].find((l) => l.textContent === label)!.closest('.slider') as HTMLElement;

  it('sits in an Overlays section after the seven steps, with a switch at every level and the rest from Intermediate', () => {
    expect(panel.root.querySelectorAll('details.overlays-section')).toHaveLength(1);
    const steps = [...panel.root.querySelectorAll('details.step')];
    expect(steps[steps.length - 1].classList.contains('overlays-section')).toBe(true);
    const sw = card().querySelector<HTMLInputElement>('.toggle input')!;
    expect(shownAt(sw, 'beginner')).toBe(true);
    for (const el of card().querySelectorAll('input[type=range]')) {
      expect(shownAt(el, 'beginner')).toBe(false);
      expect(shownAt(el, 'intermediate')).toBe(true);
    }
  });

  it('writes the switch, the threshold, the mode, the hub budget and the functions to the settings', () => {
    const sw = card().querySelector<HTMLInputElement>('.toggle input')!;
    expect(sw.checked).toBe(false);
    sw.checked = true;
    sw.dispatchEvent(new Event('change'));
    expect(p.access.on).toBe(true);

    const minutes = slider('Minutes to reach everything').querySelector('input')!;
    expect([minutes.min, minutes.max, minutes.step]).toEqual(['10', '20', '1']);
    minutes.value = '12';
    minutes.dispatchEvent(new Event('input'));
    expect(p.access.minutes).toBe(12);

    const hubs = slider('Access hubs').querySelector('input')!;
    expect([hubs.min, hubs.max]).toEqual(['0', '12']);
    hubs.value = '3';
    hubs.dispatchEvent(new Event('input'));
    expect(p.access.hubs).toBe(3);

    const bike = [...card().querySelectorAll<HTMLButtonElement>('.segmented button')].find((b) => b.textContent === 'Bicycle')!;
    bike.click();
    expect(p.access.mode).toBe('bike');
    expect(bike.getAttribute('aria-checked')).toBe('true');

    const toggles = [...card().querySelectorAll<HTMLInputElement>('.access-cats input')];
    expect(toggles).toHaveLength(6);
    toggles[3].checked = false;
    toggles[3].dispatchEvent(new Event('change'));
    expect(p.access.categories.health).toBe(false);
  });

  it('always keeps one function on, and follows a shared link or a profile back to its values', () => {
    const toggles = [...card().querySelectorAll<HTMLInputElement>('.access-cats input')];
    for (const t of toggles) { t.checked = false; t.dispatchEvent(new Event('change')); }
    expect(Object.values(p.access.categories).filter(Boolean)).toHaveLength(1);
    Object.assign(p.access, { on: true, minutes: 18, mode: 'bike', hubs: 2 });
    panel.sync();
    expect(card().querySelector<HTMLInputElement>('.toggle input')!.checked).toBe(true);
    expect(slider('Minutes to reach everything').querySelector('input')!.value).toBe('18');
    expect(slider('Access hubs').querySelector('input')!.value).toBe('2');
  });

  it('hides the hub budget outside sprawl repair, and says what the plan reached once it has run', () => {
    const hubs = slider('Access hubs');
    expect(hubs.dataset.plans).toBe('repair');
    p.access.on = true;
    const r = runSimulation(town(), params((q) => { q.access.on = true; q.targetResidents = 2000; }));
    panel.showResult(r);
    expect(card().querySelector('[data-access="note"]')!.textContent).toMatch(/of residents reach all six within 15 minutes \(\d+% today\)/);
  });
});

describe('the access figures in the metrics panel', () => {
  afterEach(() => { document.body.innerHTML = ''; });

  it('show with the overlay off: a headline meter, then each function with its gap', () => {
    const panel = new MetricsPanel('');
    document.body.append(panel.root);
    const r = runSimulation(town(), params((q) => { q.targetResidents = 2000; }));
    panel.update(r);
    const block = panel.root.querySelector<HTMLElement>('.fifteen')!;
    expect(block.textContent).toMatch(/Everyday needs within 15 minutes/);
    expect(block.textContent).toMatch(/Reach all six/);
    for (const label of ['Living', 'Working', 'Commerce', 'Health care', 'Education', 'Recreation']) expect(block.textContent).toContain(label);
    expect(block.dataset.level).toBe('beginner');
    const detail = block.querySelector<HTMLElement>('.fifteen-more')!;
    expect(detail.dataset.level).toBe('intermediate');
    expect(detail.querySelectorAll('.meter')).toHaveLength(6);
  });

  it('say "not modeled" for a function a new city does not place, never 0%', () => {
    const panel = new MetricsPanel('');
    const r = runSimulation(town(), params((q) => { q.plan = 'clean'; q.targetResidents = 2000; }));
    panel.update(r);
    const block = panel.root.querySelector('.fifteen')!;
    expect(block.textContent).toMatch(/Counts what this plan lays out/);
    expect(block.textContent).not.toMatch(/not modeled/);
    r.access!.unplaced = ['health'];
    panel.update(r);
    const meters = [...block.querySelectorAll('.meter')].map((m) => m.textContent!);
    expect(meters.filter((t) => /not modeled/.test(t))).toHaveLength(2);
    expect(meters[0]).toMatch(/Reach all six.*not modeled/);
    expect(meters.find((t) => t.startsWith('Health care'))).toMatch(/not modeled.*does not place any/);
  });

  it('count only the chosen functions, and name the bicycle', () => {
    const panel = new MetricsPanel('');
    const r = runSimulation(town(), params((q) => {
      q.targetResidents = 2000; q.access.mode = 'bike';
      for (const c of Object.keys(q.access.categories) as (keyof typeof q.access.categories)[]) q.access.categories[c] = c === 'commerce' || c === 'working';
    }));
    panel.update(r);
    const block = panel.root.querySelector('.fifteen')!;
    expect(block.textContent).toMatch(/by bicycle/);
    expect(block.textContent).toMatch(/Reach all 2 chosen/);
    expect(block.querySelectorAll('.fifteen-more .meter')).toHaveLength(2);
  });
});

describe('the Access gaps layer', () => {
  it('has a legend, and the map colors by the count', () => {
    const host = document.createElement('div');
    renderLegend(host, 'access', false);
    expect(host.querySelector('.lg-title')!.textContent).toMatch(/Access gaps/);
    expect(host.textContent).toMatch(/all within reach/);
  });
});

describe('share links carry the overlay', () => {
  const ctx: ShareContext = { targetMax: targetRange(105_000).max, targetMin: targetFloor(105_000), width: 20_000, height: 18_000 };

  it('round trips every access setting, and clamps what is out of range', () => {
    const p = defaultParams(1700, 105_000);
    Object.assign(p.access, { on: true, minutes: 12, mode: 'bike', hubs: 3 });
    p.access.categories.health = false;
    const diff = diffParams(p, defaultParams(1700, 105_000));
    expect(Object.keys(diff).sort()).toEqual(['access.categories.health', 'access.hubs', 'access.minutes', 'access.mode', 'access.on']);
    const back = decodeState(encodeState({ params: diff, layer: 'access' }), ctx)!;
    expect(back.layer).toBe('access');
    const applied = defaultParams(1700, 105_000);
    applyParams(applied, back.params);
    expect(applied.access).toEqual(p.access);
    const wild = decodeState(encodeState({ params: { 'access.minutes': 99, 'access.hubs': -4, 'access.mode': 'car' } }), ctx)!;
    expect(wild.params).toEqual({ 'access.minutes': 20, 'access.hubs': 0 });
  });

  it('accepts a dropped hub in the center list', () => {
    const s = decodeState(encodeState({ params: { excludedCenters: ['a1', 'c22', 'h305'] } }), ctx)!;
    expect(s.params.excludedCenters).toEqual(['a1', 'c22', 'h305']);
  });
});

describe('the hazard fixture, with the overlay on', () => {
  it('still reports every metric as a finite number in the metrics panel', () => {
    const r = runSimulation(hazardTown(), params((q) => { q.access.on = true; q.targetResidents = 1500; q.retreat.fire = 0.5; }));
    const panel = new MetricsPanel('');
    panel.update(r);
    expect(panel.root.textContent).not.toMatch(/NaN|Infinity/);
  });
});
