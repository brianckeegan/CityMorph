// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { PROFILES, defaultParams } from '../src/sim/presets';
import type { Manifest } from '../src/types';
import { ControlPanel } from '../src/ui/controls';
import { CONTROL_LEVELS } from '../src/ui/levels';
import { setUnits } from '../src/ui/units';

const manifest = JSON.parse(readFileSync(resolve(process.cwd(), 'public/data/boulder/manifest.json'), 'utf8')) as Manifest;

let params = defaultParams(manifest.blueLine ?? null, manifest.baseline.population);
let panel: ControlPanel;
beforeEach(() => {
  setUnits('metric');
  params = defaultParams(manifest.blueLine ?? null, manifest.baseline.population);
  panel = new ControlPanel(params, manifest, () => {}, () => {});
  document.body.append(panel.root);
});
afterEach(() => { document.body.innerHTML = ''; });

const slider = (label: string) => {
  const l = [...panel.root.querySelectorAll('label')].find((x) => x.textContent === label)!;
  const root = l.closest('.slider')!;
  return { input: root.querySelector('input')!, out: root.querySelector('output')!.textContent, root };
};

describe('hazard avoidance weights (#102)', () => {
  it('are controls at Intermediate, each with help', () => {
    for (const label of ['Avoid wildfire land', 'Avoid nuisance land']) {
      const s = slider(label);
      expect((s.root.closest('[data-level]') as HTMLElement).dataset.level).toBe('intermediate');
      expect(s.root.querySelector('.explain')!.textContent!.length).toBeGreaterThan(40);
    }
    expect(CONTROL_LEVELS['fire.w']).toBe('intermediate');
    expect(CONTROL_LEVELS['nuisance.w']).toBe('intermediate');
  });

  it('start at the default profile\u2019s values, so nothing changes', () => {
    expect(params.penalties.fire.weight).toBe(0.6);
    expect(params.penalties.nuisance.weight).toBe(0.6);
    expect(slider('Avoid wildfire land').input.value).toBe('0.6');
    expect(slider('Avoid nuisance land').input.value).toBe('0.6');
  });

  it('follow a profile that sets them, and write the parameters when moved', () => {
    const select = panel.root.querySelector<HTMLSelectElement>('#profile')!;
    select.value = 'safe_ground';
    select.dispatchEvent(new Event('change'));
    expect(PROFILES.safe_ground.tweak.penalties?.fire?.weight).toBe(1);
    expect(slider('Avoid wildfire land').input.value).toBe('1');
    expect(slider('Avoid nuisance land').out).toBe('prohibit');
    const s = slider('Avoid wildfire land');
    s.input.value = '0.3';
    s.input.dispatchEvent(new Event('input'));
    expect(params.penalties.fire.weight).toBeCloseTo(0.3);
  });
});
