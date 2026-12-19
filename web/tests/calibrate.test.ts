import { describe, expect, it } from 'vitest';
import { calibratedCells, calibratesByDefault, calibrationScale, sumTodayPop, todayPopulation } from '../src/sim/calibrate';
import { runSimulation } from '../src/sim/model';
import type { CellData, PlanMode } from '../src/types';
import { params, town } from './fixtures';

/** The fixture with its census count set, and a rim of cells exactly on the city boundary. */
function withCensus(factor: number): CellData {
  const d = town();
  d.manifest.census2020 = Math.round(d.manifest.baseline.population * factor);
  return d;
}

/** A ring of boundary cells (city share 0.5) with residents the "today" total must leave out. */
function withBoundary(): CellData {
  const d = town();
  for (let c = 0; c < d.manifest.nx; c++) {
    const i = c; // southern row
    d.fields.city[i] = 0.5;
    d.fields.pop0[i] = 40;
  }
  d.manifest.baseline.population = Math.round(sumTodayPop(d));
  return d;
}

describe('one definition of today\u2019s population', () => {
  it('counts only cells with a city share above one half, like the manifest', () => {
    const d = withBoundary();
    let strict = 0;
    for (let i = 0; i < d.n; i++) if (d.fields.city[i] > 0.5) strict += d.fields.pop0[i];
    expect(sumTodayPop(d)).toBe(strict);
    expect(sumTodayPop(d)).toBeLessThan(sumTodayPop(town()) + 30 * 40);
  });

  for (const plan of ['repair', 'clean', 'growth'] as PlanMode[]) {
    it(`the ${plan} plan's baseline metric equals the manifest value`, () => {
      for (const d of [town(), withBoundary()]) {
        const r = runSimulation(d, params((p) => { p.plan = plan; p.targetResidents = 1000; }));
        expect(Math.round(r.baseline.population)).toBe(d.manifest.baseline.population);
      }
    });
  }
});

describe('Census calibration', () => {
  it('leaves the inputs and the results alone when it is off', () => {
    const d = withCensus(1.2);
    const before = d.fields.pop0.slice();
    expect(calibrationScale(d, params())).toBe(1);
    expect(calibratedCells(d, params())).toBe(d);
    const off = runSimulation(d, params((p) => (p.targetResidents = 1500)));
    const plain = runSimulation(town(), params((p) => (p.targetResidents = 1500)));
    expect(off.baseline.population).toBe(plain.baseline.population);
    expect(off.proposed.population).toBe(plain.proposed.population);
    expect(d.fields.pop0).toEqual(before);
  });

  for (const plan of ['repair', 'clean', 'growth'] as PlanMode[]) {
    it(`makes the ${plan} plan's baseline equal the Census count`, () => {
      const d = withCensus(1.2);
      const before = d.fields.pop0.slice();
      const p = params((q) => { q.plan = plan; q.targetResidents = 1000; q.calibrateCensus = true; });
      const r = runSimulation(d, p);
      expect(r.baseline.population).toBeCloseTo(d.manifest.census2020 as number, 0);
      expect(r.placedResidents).toBeCloseTo(1000, -1);
      expect(d.fields.pop0).toEqual(before); // shared arrays are never written to
      expect(todayPopulation(d.manifest, p)).toBe(d.manifest.census2020);
    });
  }

  it('does nothing for a city without a Census count', () => {
    const d = town();
    const p = params((q) => (q.calibrateCensus = true));
    expect(calibrationScale(d, p)).toBe(1);
    expect(todayPopulation(d.manifest, p)).toBe(d.manifest.baseline.population);
  });
});

describe('calibration by default', () => {
  it('turns on only for a city the pipeline flagged and that has a Census count', () => {
    expect(calibratesByDefault({ census2020: 134023, calibrateByDefault: true })).toBe(true);
    expect(calibratesByDefault({ census2020: 134023, calibrateByDefault: false })).toBe(false);
    expect(calibratesByDefault({ census2020: 134023 })).toBe(false); // older bundles carry no flag
    expect(calibratesByDefault({ census2020: null, calibrateByDefault: true })).toBe(false);
  });

  it('reads today\u2019s population from the Census when the default is on', () => {
    const d = town();
    d.manifest.census2020 = d.manifest.baseline.population * 3;
    d.manifest.calibrateByDefault = true;
    const on = calibratesByDefault(d.manifest);
    expect(todayPopulation(d.manifest, { calibrateCensus: on })).toBe(d.manifest.census2020);
    expect(calibrationScale(d, { calibrateCensus: on })).toBeCloseTo(3, 1);
  });
});
