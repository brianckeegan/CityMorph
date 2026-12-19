import { describe, expect, it } from 'vitest';
import { PARKING_BUILT_SHARE, PARKING_RECOVERABLE, runSimulation } from '../src/sim/model';
import { clampParams, defaultParams } from '../src/sim/presets';
import { SETTINGS } from '../src/share';
import { siteScore } from '../src/scene/redevelop';
import { HELP } from '../src/ui/help';
import { params, town } from './fixtures';

const sum = (a: ArrayLike<number>) => {
  let s = 0;
  for (let i = 0; i < a.length; i++) s += a[i];
  return s;
};

describe('parking reform (#130)', () => {
  it('is a 0-1 setting, off by default, with a share key and help', () => {
    const p = defaultParams(null, 100_000);
    expect(p.parkingReform).toBe(0);
    p.parkingReform = 3;
    expect(clampParams(p).parkingReform).toBe(1);
    p.parkingReform = -1;
    expect(clampParams(p).parkingReform).toBe(0);
    expect(SETTINGS.parkingReform).toMatchObject({ t: 'num', min: 0, max: 1 });
    expect(HELP.parkingReform.text).toMatch(/parking/i);
  });

  it('gives bit-identical results at 0', () => {
    const d = town();
    const a = runSimulation(d, params((p) => { p.targetResidents = 2000; }));
    const b = runSimulation(d, params((p) => { p.targetResidents = 2000; p.parkingReform = 0; }));
    expect(b.proposed).toEqual(a.proposed);
    expect(b.baseline).toEqual(a.baseline);
    for (const k of ['newFloor', 'suitability', 'residents', 'zone', 'height'] as const) expect(Array.from(b[k])).toEqual(Array.from(a[k]));
    expect(b.parkingRecoveredHa).toBeUndefined();
  });

  it('recovers parking land at 1, and splits it between building and green land', () => {
    const d = town();
    const r = runSimulation(d, params((p) => { p.targetResidents = 2000; p.parkingReform = 1; }));
    expect(r.parkingRecoveredHa!).toBeGreaterThan(0);
    expect(r.parkingToBuildHa! + r.parkingToGreenHa!).toBeCloseTo(r.parkingRecoveredHa!, 6);
    expect(r.parkingToBuildHa!).toBeLessThanOrEqual(r.parkingRecoveredHa! * PARKING_BUILT_SHARE + 1e-9);
    // At most the recoverable share of the parking there is.
    const ha = (d.manifest.cellSize ** 2) / 10_000;
    let parking = 0;
    for (let i = 0; i < d.n; i++) parking += d.fields.parking[i] * d.fields.city[i] * ha;
    expect(r.parkingRecoveredHa!).toBeLessThanOrEqual(parking * PARKING_RECOVERABLE + 1e-6);
  });

  it('raises capacity and green space with the setting', () => {
    const d = town();
    const run = (v: number) => runSimulation(d, params((p) => { p.growthMode = 'buildout'; p.parkingReform = v; }));
    const off = run(0), half = run(0.5), full = run(1);
    expect(sum(full.newFloor)).toBeGreaterThan(sum(off.newFloor));
    expect(sum(half.newFloor)).toBeGreaterThanOrEqual(sum(off.newFloor));
    expect(sum(full.newFloor)).toBeGreaterThanOrEqual(sum(half.newFloor));
    expect(full.proposed.greenHa).toBeGreaterThan(off.proposed.greenHa);
    expect(full.proposed.imperviousShare ?? 0).toBeLessThanOrEqual(off.proposed.imperviousShare ?? 1);
    // The same people are housed in a fixed-target plan; parking just changes where.
    const t = (v: number) => runSimulation(d, params((p) => { p.targetResidents = 2000; p.parkingReform = v; }));
    expect(t(1).placedResidents).toBeGreaterThanOrEqual(t(0).placedResidents);
  });

  it('marks recovered parking per cell and ranks parking sites higher in the block-scale score', () => {
    const d = town();
    const r = runSimulation(d, params((p) => { p.targetResidents = 2000; p.parkingReform = 1; }));
    expect(r.parkingRecovered).toBeDefined();
    for (let i = 0; i < d.n; i++) expect(r.parkingRecovered![i]).toBeCloseTo(PARKING_RECOVERABLE * d.fields.parking[i], 5);
    expect(siteScore(0.4, 0.2, 5, 0, 1)).toBeGreaterThan(siteScore(0.4, 0.2, 5, 0, 0));
    expect(siteScore(0.4, 0.2, 5, 0, 0)).toBe(siteScore(0.4, 0.2, 5, 0));
  });
});
