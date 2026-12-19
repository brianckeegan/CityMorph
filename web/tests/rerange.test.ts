// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { FIRE_BUFFER_MAX, INTENSITY_RANGE, NOISE_BANDS, PROFILES, STORIES_RANGE, clampParams, defaultParams, snapNoise } from '../src/sim/presets';
import { SETTINGS } from '../src/share';
import type { Manifest } from '../src/types';
import { ControlPanel } from '../src/ui/controls';
import { setUnits } from '../src/ui/units';

const manifest = JSON.parse(readFileSync(resolve(process.cwd(), 'public/data/boulder/manifest.json'), 'utf8')) as Manifest;

describe('re-ranged settings (#105)', () => {
  it('defaults and every scenario sit inside the new ranges', () => {
    const d = defaultParams(null);
    expect(d.profile.intensity).toBeGreaterThanOrEqual(INTENSITY_RANGE.min);
    expect(d.profile.intensity).toBeLessThanOrEqual(INTENSITY_RANGE.max);
    expect(NOISE_BANDS).toContain(d.exposure.noise);
    for (const [k, prof] of Object.entries(PROFILES)) {
      expect(prof.scalars.intensity, k).toBeLessThanOrEqual(INTENSITY_RANGE.max);
      expect(prof.tweak.maxStories ?? d.maxStories, k).toBeLessThanOrEqual(STORIES_RANGE.max);
    }
  });

  it('clamps stored values that fall outside a range, and leaves the rest alone', () => {
    const p = defaultParams(null);
    p.maxStories = 12; p.profile.intensity = 1.6; p.exposure.fireBuffer = 2000; p.exposure.noise = 65;
    clampParams(p);
    expect([p.maxStories, p.profile.intensity, p.exposure.fireBuffer, p.exposure.noise]).toEqual([10, 1.3, FIRE_BUFFER_MAX, 70]);
    p.profile.intensity = 0.4; p.maxStories = 3; p.exposure.fireBuffer = 450;
    const before = JSON.stringify(p);
    expect(JSON.stringify(clampParams(p))).toBe(before);
  });

  it('snaps a noise level up to the band that exposes the same land', () => {
    expect([0, 10, 45, 46, 55, 61, 65, 75, 90].map(snapNoise)).toEqual([0, 45, 45, 50, 55, 70, 70, 80, 80]);
  });

  it('links clamp to the same ranges', () => {
    expect(SETTINGS.maxStories).toMatchObject({ min: 2, max: 10 });
    expect(SETTINGS['profile.intensity']).toMatchObject({ min: 0.3, max: 1.3 });
    expect(SETTINGS['exposure.fireBuffer']).toMatchObject({ min: 0, max: 1500 });
  });

  describe('in the panel', () => {
    let params = defaultParams(manifest.blueLine ?? null, manifest.baseline.population);
    let panel: ControlPanel;
    beforeEach(() => {
      setUnits('metric');
      params = defaultParams(manifest.blueLine ?? null, manifest.baseline.population);
      params.maxStories = 12;
      params.exposure.noise = 65;
      panel = new ControlPanel(params, manifest, () => {}, () => {});
      document.body.append(panel.root);
    });
    afterEach(() => { document.body.innerHTML = ''; });
    const slider = (label: string) => [...panel.root.querySelectorAll('label')].find((l) => l.textContent === label)!.closest('.slider')!.querySelector('input')!;

    it('clamps on load and shows the new ranges', () => {
      expect(params.maxStories).toBe(10);
      expect([slider('Height limit').min, slider('Height limit').max]).toEqual(['2', '10']);
      expect([slider('Intensity').min, slider('Intensity').max]).toEqual(['0.3', '1.3']);
      expect(Number(slider('Fire buffer').max)).toBeGreaterThan(0);
      expect(params.exposure.noise).toBe(70);
    });

    it('offers noise as discrete bands', () => {
      const sel = panel.root.querySelector<HTMLSelectElement>('select[aria-label="Aviation noise at or above"]')!;
      expect([...sel.options].map((o) => o.textContent)).toEqual(['Off', '45 dB', '50 dB', '55 dB', '60 dB', '70 dB', '80 dB']);
      expect(panel.root.querySelectorAll('input[type=range][id]').length).toBeGreaterThan(5);
      sel.value = '55';
      sel.dispatchEvent(new Event('change'));
      expect(params.exposure.noise).toBe(55);
    });
  });
});
