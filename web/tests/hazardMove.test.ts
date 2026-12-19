// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { hazardMove, hazardNames, setHazardMove } from '../src/sim/hazardMove';
import { runSimulation } from '../src/sim/model';
import { PROFILES, applyProfile, defaultParams } from '../src/sim/presets';
import type { Manifest } from '../src/types';
import { ControlPanel } from '../src/ui/controls';
import { movesNote } from '../src/ui/fit';
import { CONTROL_LEVELS } from '../src/ui/levels';
import { shownInPlan } from '../src/ui/plans';
import { setUnits } from '../src/ui/units';
import { hazardTown, params } from './fixtures';

const total = (a: ArrayLike<number>) => {
  let s = 0;
  for (let i = 0; i < a.length; i++) s += a[i];
  return s;
};

describe('the hazard slider as one control over three shares (#117)', () => {
  it('reads the common share, and the largest one when they differ', () => {
    expect(hazardMove({ flood: 0, fire: 0, nuisance: 0 })).toEqual({ value: 0, custom: false });
    expect(hazardMove({ flood: 0.4, fire: 0.4, nuisance: 0.4 })).toEqual({ value: 0.4, custom: false });
    expect(hazardMove({ flood: 0.25, fire: 0, nuisance: 0 })).toEqual({ value: 0.25, custom: true });
    expect(hazardMove({ flood: 0.5, fire: 1, nuisance: 0.75 })).toEqual({ value: 1, custom: true });
  });

  it('writes one share into all three, within 0-1, and round-trips', () => {
    const r = { flood: 0.25, fire: 0, nuisance: 0.8 };
    setHazardMove(r, 0.6);
    expect(r).toEqual({ flood: 0.6, fire: 0.6, nuisance: 0.6 });
    expect(hazardMove(r)).toEqual({ value: 0.6, custom: false });
    setHazardMove(r, 7);
    expect(r).toEqual({ flood: 1, fire: 1, nuisance: 1 });
    setHazardMove(r, -1);
    expect(r).toEqual({ flood: 0, fire: 0, nuisance: 0 });
    expect(hazardNames(r)).toEqual([]);
    expect(hazardNames({ flood: 0.2, fire: 0, nuisance: 0.1 })).toEqual(['flood', 'nuisance']);
  });

  it('the profiles that set per-hazard shares read as custom, and the plain ones do not', () => {
    const base = defaultParams(null, 100_000);
    const safe = applyProfile(base, 'safe_ground', 100_000);
    expect(PROFILES.safe_ground.tweak.retreat).toBeTruthy();
    expect(hazardMove(safe.retreat).custom).toBe(true);
    setHazardMove(safe.retreat, hazardMove(safe.retreat).value);
    expect(hazardMove(safe.retreat).custom).toBe(false);
  });
});

describe('what the shares do in the model', () => {
  const d = hazardTown();
  const run = (share: number, over: (p: ReturnType<typeof params>) => void = () => {}) =>
    runSimulation(d, params((p) => { p.targetResidents = 2000; p.exposure.nuisance.airport = 300; setHazardMove(p.retreat, share); over(p); }));

  it('0 on all three is no retreat, exactly', () => {
    const off = runSimulation(d, params((p) => { p.targetResidents = 2000; }));
    const zero = run(0);
    expect(zero.retreatedResidents).toBe(0);
    expect(zero.proposed).toEqual(off.proposed);
    expect(Array.from(zero.newFloor)).toEqual(Array.from(off.newFloor));
    expect(Array.from(zero.lostResidents)).toEqual(Array.from(off.lostResidents));
  });

  it('moves more people out as the share rises, from all three hazards, with the population conserved', () => {
    const a = run(0.25), b = run(0.75);
    expect(b.retreatedResidents).toBeGreaterThan(a.retreatedResidents);
    expect(b.retreat.flood).toBeGreaterThan(0);
    expect(b.retreat.fire).toBeGreaterThan(0);
    expect(b.retreat.nuisance).toBeGreaterThan(0);
    for (const r of [a, b]) {
      expect(r.shortfall).toBe(0);
      expect(r.proposed.population).toBeCloseTo(r.baseline.population + 2000, 0);
      expect(total(r.lostResidents)).toBeCloseTo(r.retreatedResidents, 3);
    }
  });

  it('together with consolidation, each resident moves once and both counts are told apart', () => {
    const r = run(0.5, (p) => { p.consolidation = 0.4; });
    expect(r.retreatedResidents).toBeGreaterThan(0);
    expect(r.consolidatedResidents).toBeGreaterThan(0);
    for (let i = 0; i < d.n; i++) expect(r.lostResidents[i]).toBeLessThanOrEqual(d.fields.pop0[i] + 1e-3);
    expect(total(r.lostResidents)).toBeCloseTo(r.retreatedResidents + r.consolidatedResidents, 3);
    expect(r.proposed.population).toBeCloseTo(r.baseline.population + 2000, 0);
    expect(movesNote(r)).toMatch(/move out of hazard zones, .* move from outlying areas/);
  });
});

describe('the hazard slider in the panel', () => {
  const manifest = JSON.parse(readFileSync(resolve(process.cwd(), 'public/data/boulder/manifest.json'), 'utf8')) as Manifest;
  let panel: ControlPanel;
  let p = defaultParams(manifest.blueLine ?? null, manifest.baseline.population);
  let changes = 0;
  beforeEach(() => {
    localStorage.clear();
    setUnits('metric');
    p = defaultParams(manifest.blueLine ?? null, manifest.baseline.population);
    changes = 0;
    panel = new ControlPanel(p, manifest, () => { changes++; }, () => {});
    document.body.append(panel.root);
  });
  afterEach(() => { document.body.innerHTML = ''; });

  const top = () => [...panel.root.querySelectorAll('label')].find((l) => l.textContent === 'Move people out of hazard zones')!.closest('.slider') as HTMLElement;
  const topInput = () => top().querySelector('input')!;
  const topValue = () => top().querySelector('output')!.textContent;
  const drag = (el: HTMLInputElement, v: number) => { el.value = String(v); el.dispatchEvent(new Event('input')); };
  const switchFor = (label: string) => [...panel.root.querySelectorAll<HTMLInputElement>('label.toggle')].find((l) => l.textContent?.includes(label))!.querySelector('input')!;
  const shareFor = (feature: string) => {
    const box = [...panel.root.querySelectorAll('.retreat-block')].find((b) => b.querySelector('.feature-name')?.textContent?.startsWith(feature))!;
    return [...box.querySelectorAll<HTMLInputElement>('input[type=range]')].find((i) => i.closest('.slider')!.querySelector('label')!.textContent === 'Share who move')!;
  };

  it('is a Beginner control, with Beginner help, shown in sprawl repair only', () => {
    expect(CONTROL_LEVELS.hazardMove).toBe('beginner');
    expect((top().closest('[data-level]') as HTMLElement).dataset.level).toBe('beginner');
    expect(shownInPlan(top(), 'repair')).toBe(true);
    expect(shownInPlan(top(), 'clean')).toBe(false);
    expect(shownInPlan(top(), 'growth')).toBe(false);
    expect(top().querySelector('.explain')!.textContent!.length).toBeGreaterThan(40);
  });

  it('keeps the per-hazard switches at Intermediate and the shares at Advanced', () => {
    expect(CONTROL_LEVELS['retreat.flood.on']).toBe('intermediate');
    expect(CONTROL_LEVELS['retreat.fire.on']).toBe('intermediate');
    expect(CONTROL_LEVELS['retreat.nuisance.on']).toBe('intermediate');
    expect(CONTROL_LEVELS['retreat.flood.more']).toBe('advanced');
    expect(CONTROL_LEVELS['retreat.nuisance.more']).toBe('advanced');
  });

  it('starts as the default shares: flood only, so it reads custom', () => {
    expect(p.retreat).toEqual({ flood: 0.25, fire: 0, nuisance: 0 });
    expect(topInput().value).toBe('0.25');
    expect(topValue()).toMatch(/^Custom, up to 25%/);
    expect(top().querySelector('.move-note')!.textContent).toMatch(/own share/);
  });

  it('sets all three shares when moved, and turns every switch on', () => {
    drag(topInput(), 0.6);
    expect(p.retreat).toEqual({ flood: 0.6, fire: 0.6, nuisance: 0.6 });
    expect(topValue()).toBe('60%');
    expect(switchFor('Retreat from flooding').checked).toBe(true);
    expect(switchFor('Retreat from wildfire').checked).toBe(true);
    expect(switchFor('Retreat from nuisances').checked).toBe(true);
    expect(shareFor('Wildfire').value).toBe('0.6');
    expect(changes).toBeGreaterThan(0);
  });

  it('turns every switch off at none, and back on at the last share', () => {
    drag(topInput(), 0);
    expect(p.retreat).toEqual({ flood: 0, fire: 0, nuisance: 0 });
    expect(topValue()).toBe('None');
    expect(switchFor('Retreat from flooding').checked).toBe(false);
    expect(switchFor('Retreat from nuisances').checked).toBe(false);
  });

  it('follows a per-hazard switch or share, and reads custom when they differ', () => {
    drag(topInput(), 0.5);
    const fire = switchFor('Retreat from wildfire');
    fire.checked = false;
    fire.dispatchEvent(new Event('change', { bubbles: true }));
    expect(p.retreat.fire).toBe(0);
    expect(topInput().value).toBe('0.5');
    expect(topValue()).toMatch(/^Custom, up to 50%/);
    // Turning it back on restores the share it had, so the three agree again.
    fire.checked = true;
    fire.dispatchEvent(new Event('change', { bubbles: true }));
    expect(p.retreat).toEqual({ flood: 0.5, fire: 0.5, nuisance: 0.5 });
    expect(topValue()).toBe('50%');
    // A share moved on its own pulls the top slider to the largest.
    drag(shareFor('Floodplains'), 0.9);
    expect(p.retreat).toEqual({ flood: 0.9, fire: 0.5, nuisance: 0.5 });
    expect(topInput().value).toBe('0.9');
    expect(topValue()).toMatch(/^Custom, up to 90%/);
    // Moving the top slider replaces all three.
    drag(topInput(), 0.3);
    expect(p.retreat).toEqual({ flood: 0.3, fire: 0.3, nuisance: 0.3 });
    expect(topValue()).toBe('30%');
  });

  it('follows a profile', () => {
    const select = panel.root.querySelector<HTMLSelectElement>('#profile')!;
    select.value = 'safe_ground';
    select.dispatchEvent(new Event('change'));
    expect(hazardMove(p.retreat).custom).toBe(true);
    expect(topInput().value).toBe(String(hazardMove(p.retreat).value));
  });

  it('shows how many move once the model has run', () => {
    drag(topInput(), 0.5);
    const d = hazardTown();
    const r = runSimulation(d, params((q) => { q.targetResidents = 1000; setHazardMove(q.retreat, 0.5); }));
    panel.showResult(r);
    expect(top().querySelector('.move-note')!.textContent).toMatch(/residents move out of .*zones/);
    expect(topValue()).toBe('50%');
  });
});
