// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { MAX_CENTERS, MIXES, TIER_CAPS, mixOf, spread, tiersOf, totalOf, type Tiers } from '../src/sim/centerMix';
import { PROFILES, defaultParams } from '../src/sim/presets';
import type { Manifest } from '../src/types';
import { ControlPanel } from '../src/ui/controls';
import { setUnits } from '../src/ui/units';

const manifest = JSON.parse(readFileSync(resolve(process.cwd(), 'public/data/boulder/manifest.json'), 'utf8')) as Manifest;

describe('spreading a total over the three tiers', () => {
  it('adds up, within the caps, for every total and mix', () => {
    for (const m of MIXES)
      for (let n = 0; n <= MAX_CENTERS; n++) {
        const t = spread(n, m.ratio);
        expect(totalOf(t), `${m.id} ${n}`).toBe(n);
        t.forEach((v, k) => { expect(v).toBeGreaterThanOrEqual(0); expect(v).toBeLessThanOrEqual(TIER_CAPS[k]); });
      }
  });

  it('gives a profile back its own counts', () => {
    for (const [key, prof] of Object.entries(PROFILES)) {
      const d = defaultParams(null);
      const t: Tiers = [prof.tweak.regionalCores ?? d.regionalCores, prof.tweak.townCenters ?? d.townCenters, prof.tweak.neighborhoodCenters ?? d.neighborhoodCenters];
      expect(spread(totalOf(t), t), key).toEqual(t);
    }
  });

  it('keeps the default total of 12 as one core, three towns and eight neighborhoods', () => {
    expect(spread(12, MIXES[1].ratio)).toEqual([1, 3, 8]);
    expect(mixOf([1, 3, 8])?.id).toBe('balanced');
    expect(mixOf([0, 6, 16])).toBeNull(); // a profile's own mix is not one of the three
  });

  it('is capped at the 24 centers the tiers hold', () => {
    expect(spread(99, MIXES[0].ratio)).toEqual(TIER_CAPS);
  });
});

describe('the Number of centers control', () => {
  let params = defaultParams(manifest.blueLine ?? null, manifest.baseline.population);
  let panel: ControlPanel;
  beforeEach(() => {
    setUnits('metric');
    params = defaultParams(manifest.blueLine ?? null, manifest.baseline.population);
    panel = new ControlPanel(params, manifest, () => {}, () => {});
    document.body.append(panel.root);
  });
  afterEach(() => { document.body.innerHTML = ''; });
  const total = () => [...panel.root.querySelectorAll('label')].find((x) => x.textContent === 'Number of centers')!.closest('.slider')!.querySelector('input')!;
  const move = (v: number) => { const i = total(); i.value = String(v); i.dispatchEvent(new Event('input')); };

  it('replaces the three sliders', () => {
    const labels = [...panel.root.querySelectorAll('label')].map((l) => l.textContent);
    expect(labels).toContain('Number of centers');
    for (const old of ['Regional urban cores', 'Town centers', 'Neighborhood centers']) expect(labels).not.toContain(old);
  });

  it('starts at the profile\u2019s total, and its max is what the city has', () => {
    expect(total().value).toBe('12');
    expect(Number(total().max)).toBe(Math.min(MAX_CENTERS, manifest.centers.length));
  });

  it('sets the three counts, and returns to the same counts at the same total', () => {
    move(4);
    expect(totalOf(tiersOf(params))).toBe(4);
    move(12);
    expect(tiersOf(params)).toEqual([1, 3, 8]);
    move(Number(total().max));
    expect(totalOf(tiersOf(params))).toBe(Number(total().max));
  });

  it('a tier mix keeps the total and changes the kinds', () => {
    const buttons = [...panel.root.querySelectorAll<HTMLButtonElement>('.segmented[aria-label="Tier mix"] button')];
    expect(buttons.map((b) => b.textContent)).toEqual(MIXES.map((m) => m.label));
    buttons[2].click();
    expect(totalOf(tiersOf(params))).toBe(12);
    expect(params.regionalCores).toBe(0);
    expect(params.neighborhoodCenters).toBeGreaterThan(8);
    expect(buttons[2].classList.contains('on')).toBe(true);
    move(6);
    expect(params.regionalCores).toBe(0); // the chosen mix is kept as the total moves
  });

  it('follows a profile with its own mix', () => {
    const select = panel.root.querySelector<HTMLSelectElement>('#profile')!;
    select.value = 'fifteen_minute_city'; // 0 cores, 6 towns, 16 neighborhoods
    select.dispatchEvent(new Event('change'));
    expect(tiersOf(params)).toEqual([0, 6, 16]);
    expect(total().value).toBe(String(Math.min(22, Number(total().max))));
  });
});
