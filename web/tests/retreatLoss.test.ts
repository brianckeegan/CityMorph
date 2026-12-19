import { describe, expect, it } from 'vitest';
import { lossShare } from '../src/sim/loss';
import { runSimulation } from '../src/sim/model';
import { FLAG_FIRE, FLAG_NUISANCE, FLAG_RETREAT } from '../src/types';
import { hazardTown, params } from './fixtures';

const total = (a: ArrayLike<number>) => {
  let s = 0;
  for (let i = 0; i < a.length; i++) s += a[i];
  return s;
};

describe('per-cell retreat loss', () => {
  const d = hazardTown();
  const on = (p: ReturnType<typeof params>) => { p.retreat.nuisance = 0.5; p.retreat.fire = 0.5; p.exposure.nuisance.airport = 0; };

  it('adds up to the residents retreated', () => {
    const r = runSimulation(d, params(on));
    expect(r.retreatedResidents).toBeGreaterThan(0);
    expect(total(r.lostResidents)).toBeCloseTo(r.retreatedResidents, 1);
    expect(total(r.lostFloor)).toBeGreaterThan(0);
  });

  it('is zero everywhere when retreat is off', () => {
    const r = runSimulation(d, params());
    expect(total(r.lostResidents)).toBe(0);
    expect(total(r.lostFloor)).toBe(0);
    for (let i = 0; i < d.n; i++) expect(lossShare(d.fields, r, i)).toBe(0);
  });

  it('marks only retreat cells, with a reason, and keeps the share within 0-1', () => {
    const r = runSimulation(d, params(on));
    let cells = 0;
    for (let i = 0; i < d.n; i++) {
      const lost = r.lostResidents[i] > 0;
      expect(lost).toBe((r.flags[i] & FLAG_RETREAT) !== 0);
      if (!lost) continue;
      cells++;
      expect(r.flags[i] & (FLAG_FIRE | FLAG_NUISANCE)).not.toBe(0);
      const s = lossShare(d.fields, r, i);
      expect(s).toBeGreaterThan(0);
      expect(s).toBeLessThanOrEqual(1);
      expect(r.residents[i]).toBeLessThan(d.fields.pop0[i] + 1e-3);
    }
    expect(cells).toBeGreaterThan(0);
  });

  it('deepens with a larger retreat share', () => {
    const lost = (share: number) => total(runSimulation(d, params((p) => { p.retreat.fire = share; })).lostResidents);
    expect(lost(1)).toBeGreaterThan(lost(0.25));
  });
});
