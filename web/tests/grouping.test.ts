// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { defaultParams } from '../src/sim/presets';
import type { Manifest } from '../src/types';
import { ControlPanel } from '../src/ui/controls';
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

const feature = (name: string) => [...panel.root.querySelectorAll('.feature')].find((f) => f.querySelector(':scope > .feature-name')?.textContent?.startsWith(name))!;
const labels = (root: Element) => [...root.querySelectorAll('label')].map((l) => l.textContent);

describe('settings that act together sit together (#107)', () => {
  it('puts each weight beside its distance', () => {
    for (const name of ['Floodplains', 'Creeks', 'Steep slopes']) {
      const f = feature(name);
      expect(f.classList.contains('pair-grid'), name).toBe(true);
      expect(f.querySelectorAll('input[type=range]')).toHaveLength(2);
      expect(labels(f)[0]).toBe('Weight');
    }
  });

  it('shows the hilltop threshold alone (its weight has no control)', () => {
    expect(labels(feature('Hilltops'))).toEqual(['Prominence threshold']);
  });

  it('puts the growth-model pairs side by side', () => {
    const groups = [...panel.root.querySelectorAll('.gen-settings.pair-grid')];
    expect(groups.map((g) => labels(g))).toEqual([
      ['Directedness', 'Sticking probability'], ['Agglomeration (J)', 'Temperature (T)'], ['Gravity', 'Spring stiffness'],
    ]);
  });

  it('puts the two moving sliders directly under the target, then intensity', () => {
    const scenario = panel.root.querySelector('.scenario')!;
    const kids = [...scenario.children];
    const t = kids.findIndex((k) => k.classList.contains('target-field'));
    const label = (k: number) => kids[t + k].querySelector('label')?.textContent;
    expect(label(1)).toBe('Move outlying residents to centers');
    expect(label(2)).toBe('Move people out of hazard zones');
    expect(label(3)).toBe('Intensity');
    expect(kids[t + 3].querySelector('label')?.closest('[data-level]')).not.toBeNull();
  });

  it('dims the mitigation measure until a reduction is on', () => {
    const box = feature('Flood mitigation');
    const measure = box.querySelector('.segmented[aria-label="Measure"]')!.parentElement!;
    expect(measure.classList.contains('measure-off')).toBe(true);
    const sw = box.querySelector<HTMLInputElement>('input[type=checkbox]')!;
    sw.checked = true;
    sw.dispatchEvent(new Event('change', { bubbles: true }));
    expect(params.mitigation.reduction).toBeGreaterThan(0);
    expect(measure.classList.contains('measure-off')).toBe(false);
  });
});
