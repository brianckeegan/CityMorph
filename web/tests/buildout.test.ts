import { describe, expect, it } from 'vitest';
import { runCleanSlate } from '../src/sim/cleanSlate';
import { runSimulation } from '../src/sim/model';
import { defaultTarget, targetRange } from '../src/sim/presets';
import { HELP, targetHelp } from '../src/ui/help';
import { FLAG_NO_HOMES, FLAG_RETREAT, FLAG_VIEW_PARK, type SimResult } from '../src/types';
import { hazardTown, params, town } from './fixtures';

const homes = (r: SimResult) => r.proposed.homes;
const forbidden = (r: SimResult, i: number) => (r.flags[i] & (FLAG_NO_HOMES | FLAG_RETREAT | FLAG_VIEW_PARK)) !== 0;

describe('growth mode: build out the zoning', () => {
  const cities = [['town', town()], ['hazard town', hazardTown()]] as const;

  for (const [name, d] of cities) {
    it(`sprawl repair on the ${name}: build-out holds at least any target result`, () => {
      const max = targetRange(d.manifest.baseline.population).max;
      const target = runSimulation(d, params((p) => { p.targetResidents = max; }));
      const out = runSimulation(d, params((p) => { p.growthMode = 'buildout'; p.targetResidents = 1; }));
      expect(out.shortfall).toBe(0);
      expect(out.proposed.population).toBeGreaterThanOrEqual(target.proposed.population - 1e-6);
      expect(homes(out)).toBeGreaterThanOrEqual(homes(target) - 1e-6);
      expect(out.proposed.jobs).toBeGreaterThanOrEqual(target.proposed.jobs - 1e-6);
      // Build-out ignores the target slider.
      const again = runSimulation(d, params((p) => { p.growthMode = 'buildout'; p.targetResidents = 50_000; }));
      expect(again.proposed.population).toBeCloseTo(out.proposed.population, 3);
      // Never homes where target mode forbids them.
      const wide = runSimulation(d, params((p) => { p.targetResidents = 1e9; }));
      for (let i = 0; i < d.n; i++) {
        if (forbidden(out, i)) expect(out.newFloor[i]).toBe(0);
        // Only build-out uses poor sites: a target passes over them.
        if (wide.newFloor[i] === 0 && out.suitability[i] > 0.05) expect(out.newFloor[i]).toBeCloseTo(0, 3);
      }
      // Build-out holds what a target larger than the city can, and the poor sites a target passes over.
      expect(out.proposed.population).toBeGreaterThanOrEqual(wide.proposed.population - 1e-3);
    });

    it(`clean slate on the ${name}: build-out holds at least any target result and keeps homes off barred land`, () => {
      const d2 = d;
      const out = runCleanSlate(d2, params((p) => { p.plan = 'clean'; p.growthMode = 'buildout'; }));
      expect(out.shortfall).toBe(0);
      expect(out.cleanFit!.intensity).toEqual({ hi: 1, lo: 1 });
      // Build-out fills the plan as drawn; target mode only beats it by intensifying past the plan or adding infill.
      const max = targetRange(d2.manifest.baseline.population).max;
      for (const t of [0, defaultTarget(d2.manifest.baseline.population), max]) {
        const target = runCleanSlate(d2, params((p) => { p.plan = 'clean'; p.targetResidents = t; }));
        const asDrawn = target.cleanFit!.infillCenters === 0 && target.cleanFit!.intensity.hi === 1 && target.cleanFit!.intensity.lo === 1;
        if (asDrawn) expect(out.proposed.population).toBeGreaterThanOrEqual(target.proposed.population - 1e-6);
      }
      const small = runCleanSlate(d2, params((p) => { p.plan = 'clean'; p.targetResidents = 0; }));
      expect(out.proposed.population).toBeGreaterThanOrEqual(small.proposed.population - 1e-6);
      for (let i = 0; i < d2.n; i++) {
        if (out.flags[i] & FLAG_NO_HOMES) expect(out.residents[i]).toBe(0);
      }
    });
  }

  it('target mode is unchanged and the default', () => {
    const d = town();
    expect(params().growthMode).toBe('target');
    const a = runSimulation(d, params((p) => { p.targetResidents = 3000; }));
    const b = runSimulation(d, params((p) => { p.targetResidents = 3000; p.growthMode = 'target'; }));
    expect(b.placedResidents).toBe(a.placedResidents);
    expect(b.proposed.population).toBe(a.proposed.population);
    expect(a.placedResidents).toBeCloseTo(3000, 0);
  });

  it('is explained in plain words', () => {
    expect(HELP.growthMode.text).toMatch(/Build out the zoning/);
    expect(targetHelp('repair', 100_000).text).toBeTruthy();
  });
});

describe('clean-slate build-out keeps the jobs goal', () => {
  it('makes room for today\u2019s jobs in mixed-use blocks instead of filling them all with homes', () => {
    const d = town();
    const out = runCleanSlate(d, params((p) => { p.plan = 'clean'; p.growthMode = 'buildout'; }));
    const today = out.baseline.jobs;
    expect(out.proposed.jobs).toBeGreaterThanOrEqual(today * 0.99);
    expect(out.proposed.homes).toBeGreaterThan(0);
  });
});
