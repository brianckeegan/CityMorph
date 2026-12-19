// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { runSimulation } from '../src/sim/model';
import { defaultParams } from '../src/sim/presets';
import type { Manifest, Params } from '../src/types';
import { ControlPanel } from '../src/ui/controls';
import { HELP } from '../src/ui/help';
import { LEVELS, type Level, rank, setLevel } from '../src/ui/levels';
import { renderLegend } from '../src/ui/legend';
import { MetricsPanel } from '../src/ui/metrics';
import { setUnits } from '../src/ui/units';
import { params as townParams, town } from './fixtures';

const manifest = {
  name: 'Testville', place: 'Testville', slug: 'testville', crs: 'EPSG:26913', extent: [0, 0, 1000, 1000], cellSize: 100, nx: 10, ny: 10,
  fields: [], heightmap: { w: 2, h: 2, res: 1, min: 0, scale: 1 }, centers: [], blueLine: 1800, backdropElevation: 0,
  assumptions: { m2PerResident: {}, m2PerJob: 45, floorHeight: 3.5, baselineNote: '' },
  baseline: { population: 100_000, jobs: 50_000, buildings: 1 }, viewTargets: 1, walkGraph: { nodes: 1, arcs: 1 },
  hazards: { quasiNuisances: { hospital: { count: 2 } }, nuisances: {} }, schools: { count: 1, names: [] },
} as unknown as Manifest;

function shownAt(e: Element, level: Level): boolean {
  for (let n: Element | null = e; n; n = n.parentElement) {
    const need = (n as HTMLElement).dataset?.level as Level | undefined;
    if (need && rank(need) > rank(level)) return false;
  }
  return true;
}

let params: Params;
let controls: ControlPanel;
let changes = 0;
beforeEach(() => {
  localStorage.clear();
  setUnits('metric');
  params = defaultParams(1800, 100_000);
  changes = 0;
  controls = new ControlPanel(params, manifest, () => { changes++; }, () => {});
  document.body.append(controls.root);
  setLevel('beginner');
});
afterEach(() => { document.body.innerHTML = ''; });

const card = () => controls.root.querySelector<HTMLElement>('.overlay-card[data-overlay="street"]')!;

describe('the Overlays section and the street-space card', () => {
  it('is its own section, after the seven steps, off by default', () => {
    const section = controls.root.querySelector('details.overlays-section')!;
    expect(section).toBeTruthy();
    expect(controls.root.lastElementChild).toBe(section);
    expect(section.querySelector('summary .step-title')!.textContent).toBe('Overlays');
    expect(section.contains(card())).toBe(true);
    expect(params.street.on).toBe(false);
    expect(card().querySelector<HTMLInputElement>('input[type=checkbox]')!.checked).toBe(false);
  });

  it('shows a switch at Beginner, and the mode and two sliders from Intermediate', () => {
    const controlsOf = () => [...card().querySelectorAll('input, button')].filter((e) => !e.closest('.info') && !e.classList.contains('info'));
    const at = (l: Level) => controlsOf().filter((e) => shownAt(e, l));
    expect(at('beginner').map((e) => (e as HTMLInputElement).type)).toEqual(['checkbox']);
    expect(at('intermediate').filter((e) => (e as HTMLInputElement).type === 'range')).toHaveLength(2);
    expect(at('intermediate').filter((e) => e.getAttribute('role') === 'radio')).toHaveLength(2);
    expect(at('advanced')).toHaveLength(at('intermediate').length);
    for (const l of LEVELS) expect(shownAt(controls.root.querySelector('details.overlays')!, l)).toBe(true);
  });

  it('changes the settings and reruns the plan, and the controls dim while it is off', () => {
    const box = card().querySelector<HTMLInputElement>('input[type=checkbox]')!;
    const sliders = () => [...card().querySelectorAll<HTMLInputElement>('input[type=range]')];
    expect(sliders().every((s) => s.disabled)).toBe(true);
    box.checked = true;
    box.dispatchEvent(new Event('change'));
    expect(params.street.on).toBe(true);
    expect(changes).toBe(1);
    expect(sliders().some((s) => s.disabled)).toBe(false);
    const modes = [...card().querySelectorAll<HTMLButtonElement>('button[role=radio]')];
    modes.find((b) => b.textContent === 'Superblocks')!.click();
    expect(params.street.mode).toBe('superblocks');
    expect(modes.find((b) => b.textContent === 'Superblocks')!.getAttribute('aria-checked')).toBe('true');
    const reclaim = sliders()[1];
    reclaim.value = '0.25';
    reclaim.dispatchEvent(new Event('input'));
    expect(params.street.reclaim).toBeCloseTo(0.25, 6);
  });

  it('follows the settings when a link or a profile sets them', () => {
    params.street = { on: true, mode: 'superblocks', cellSize: 500, reclaim: 0.3 };
    controls.sync();
    expect(card().querySelector<HTMLInputElement>('input[type=checkbox]')!.checked).toBe(true);
    expect(card().querySelector('button.on')!.textContent).toBe('Superblocks');
    const [size, reclaim] = [...card().querySelectorAll('output')].map((o) => o.textContent);
    expect(size).toBe('500 m');
    expect(reclaim).toBe('30%');
  });

  it('has help for every control and metric it shows, in plain American sentences', () => {
    for (const key of ['overlay.street', 'street.mode', 'street.cellSize', 'street.reclaim', 'ss.calmShare', 'ss.cells', 'ss.reclaimed', 'ss.through', 'ss.detour', 'ss.traffic'] as const) {
      expect(HELP[key].text, key).toMatch(/[.)]$/);
      expect(HELP[key].text, key).not.toMatch(/\bkm\b|\bha\b/);
    }
    expect(HELP['overlay.street'].beginner).toBeTruthy();
  });
});

describe('the metrics group and the map key', () => {
  it('shows the benefits and, next to them, the costs, only while the overlay is on', () => {
    const d = town();
    const panel = new MetricsPanel('');
    document.body.append(panel.root);
    const group = () => [...panel.root.querySelectorAll('.street-space tr')].map((r) => r.textContent ?? '');
    const off = runSimulation(d, townParams((p) => { p.plan = 'clean'; p.clean.pattern = 'superblock'; }));
    panel.update(off);
    expect(panel.root.querySelector<HTMLElement>('.street-space')!.hidden).toBe(true);
    const on = runSimulation(d, townParams((p) => { p.plan = 'clean'; p.clean.pattern = 'superblock'; p.street = { on: true, mode: 'superblocks', cellSize: 400, reclaim: 0.5 }; }));
    panel.update(on);
    expect(panel.root.querySelector<HTMLElement>('.street-space')!.hidden).toBe(false);
    const rows = group();
    expect(rows.some((t) => /Benefits/.test(t))).toBe(true);
    expect(rows.some((t) => /Costs/.test(t))).toBe(true);
    expect(rows.some((t) => /Residents in a calm cell/.test(t))).toBe(true);
    expect(rows.some((t) => /Street given back/.test(t))).toBe(true);
    expect(rows.some((t) => /Trips moved to the perimeter roads/.test(t))).toBe(true);
    expect(rows.findIndex((t) => /Costs/.test(t))).toBeGreaterThan(rows.findIndex((t) => /Benefits/.test(t)));
    // Units follow the setting.
    expect(rows.join(' ')).toMatch(/per kilometer/);
    setUnits('imperial');
    panel.update(on);
    expect(group().join(' ')).toMatch(/per mile/);
    expect(group().join(' ')).not.toMatch(/per kilometer| ha\b/);
    // The group sits at every level (it has a data-level tag).
    expect((panel.root.querySelector('.street-space')!.closest('[data-level]') as HTMLElement).dataset.level).toBe('beginner');
  });

  it('explains the street-space map in the legend', () => {
    const host = document.createElement('div');
    renderLegend(host, 'street', false);
    expect(host.textContent).toMatch(/Street space/);
    expect(host.textContent).toMatch(/Modal filter/);
    expect(host.textContent).toMatch(/Perimeter/);
  });
});
