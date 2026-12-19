// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { defaultParams } from '../src/sim/presets';
import { NUISANCES, type Manifest } from '../src/types';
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

const buffer = () => [...panel.root.querySelectorAll('label')].find((x) => x.textContent === 'Nuisance buffer')!.closest('.slider')!;
const kind = () => panel.root.querySelector<HTMLSelectElement>('#nuisance-kind')!;
const set = (v: number) => { const i = buffer().querySelector('input')!; i.value = String(v / 50); i.dispatchEvent(new Event('input')); };

describe('the nuisance buffer (#104)', () => {
  it('is one slider and a kind picker, not one slider per kind', () => {
    const labels = [...panel.root.querySelectorAll('label')].map((l) => l.textContent ?? '');
    expect(labels.filter((l) => /buffer$/.test(l) && !/Hospital|Fire|Nuisance/.test(l))).toEqual([]);
    expect(labels.filter((l) => l === 'Nuisance buffer')).toHaveLength(1);
  });

  it('offers the kinds this city has, industry first and off by default', () => {
    const found = manifest.hazards!.nuisances!;
    const expected = NUISANCES.filter((k) => found[k]?.count > 0);
    expect([...kind().options].map((o) => o.value)).toEqual(expected);
    expect(kind().value).toBe('industry');
    expect(buffer().querySelector('output')!.textContent).toBe('off');
    expect(params.exposure.nuisance.industry).toBe(0);
  });

  it('writes the picked kind, and leaves the others at their own distances', () => {
    set(400);
    expect(params.exposure.nuisance.industry).toBe(400);
    const before = { ...params.exposure.nuisance };
    const other = [...kind().options].map((o) => o.value).find((k) => k !== 'industry')!;
    kind().value = other;
    kind().dispatchEvent(new Event('change'));
    expect(Number(buffer().querySelector('input')!.value) * 50).toBe(params.exposure.nuisance[other as keyof typeof before]);
    set(150);
    expect(params.exposure.nuisance[other as keyof typeof before]).toBe(150);
    expect(params.exposure.nuisance.industry).toBe(400);
  });

  it('follows a profile', () => {
    const select = panel.root.querySelector<HTMLSelectElement>('#profile')!;
    params.exposure.nuisance.industry = 700;
    select.value = 'safe_ground';
    select.dispatchEvent(new Event('change'));
    expect(params.exposure.nuisance.industry).toBe(0);
    expect(Number(buffer().querySelector('input')!.value)).toBe(0);
  });
});
