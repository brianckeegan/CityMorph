import { describe, expect, it } from 'vitest';
import { MAX_RUNS, SEED_STRIDE, EnsembleAccumulator, ensembleSeeds, growthRuns, runGrowthEnsemble } from '../src/sim/ensemble';
import { runGrowth } from '../src/sim/growth';
import { runSimulation } from '../src/sim/model';
import { MIN_HOMES, MIN_RESIDENTS, ratio } from '../src/sim/ratio';
import { growthFitNote } from '../src/ui/fit';
import { hazardTown, params, town } from './fixtures';
import type { CellData, Params } from '../src/types';

const growth = (runs: number, over: (p: Params) => void = () => {}) => params((p) => {
  p.plan = 'growth'; p.targetResidents = 5000; p.growth.runs = runs; over(p);
});

/** The hazard town with wildfire land nearly everywhere: almost no room is left for anyone. */
function squeezed(): CellData {
  const d = hazardTown();
  const { nx } = d.manifest;
  for (let i = 0; i < d.n; i++) if ((i % nx) > 3 || ((i / nx) | 0) > 3) d.fields.fire_wild[i] = d.fields.fire_direct[i] = 1;
  return d;
}
const closed = (p: Params) => { p.exposure.fire = 'exposed'; p.penalties.fire.weight = 1; p.retreat.fire = 1; };

describe('growth with almost no room (issue #100)', () => {
  it('reports no negative residents placed, and a shortfall of at most the target', () => {
    const d = squeezed();
    const r = runSimulation(d, growth(1, closed));
    expect(r.baseline.population).toBeGreaterThan(r.proposed.population + 1000); // today's residents do not all fit
    expect(r.placedResidents).toBe(0);
    expect(r.shortfall).toBeLessThanOrEqual(5000);
    expect(r.shortfall).toBe(5000);
    expect(r.growth!.displaced).toBeGreaterThan(0);
    expect(r.growth!.displaced + r.proposed.population).toBeCloseTo(r.growth!.todayResidents, 0);
  });

  it('warns in the fit note, with the residents who fit', () => {
    const r = runSimulation(squeezed(), growth(1, closed));
    expect(growthFitNote(r)).toMatch(/almost no room: only [\d,]+ of today\u2019s [\d,]+ residents fit/);
  });

  it('says nothing of the kind when the city fits', () => {
    const r = runSimulation(town(), growth(1));
    expect(r.growth!.displaced).toBe(0);
    expect(growthFitNote(r)).not.toMatch(/almost no room/);
    expect(r.placedResidents).toBeGreaterThan(0);
  });

  it('keeps every ratio finite when the plan places almost nobody', () => {
    const d = town();
    for (let i = 0; i < d.n; i++) d.fields.flood_fw[i] = 1; // everything is floodway: no new homes anywhere
    const r = runSimulation(d, growth(1, (p) => { p.targetResidents = 100; }));
    for (const v of Object.values(r.proposed)) if (typeof v === 'number') expect(Number.isFinite(v)).toBe(true);
    expect(r.placedResidents).toBeGreaterThanOrEqual(0);
  });
});

describe('ratios over a near-zero denominator', () => {
  it('read 0 below the floor and the quotient above it', () => {
    expect(ratio(5000, 0)).toBe(0);
    expect(ratio(5000, MIN_RESIDENTS - 1)).toBe(0);
    expect(ratio(5000, MIN_RESIDENTS)).toBe(5000 / MIN_RESIDENTS);
    expect(ratio(10, 5, MIN_HOMES)).toBe(0);
    expect(ratio(NaN, 100)).toBe(0);
  });

  it('keep green per resident from blowing up on a handful of residents', () => {
    const d = town();
    for (let i = 0; i < d.n; i++) d.fields.pop0[i] = i === 0 ? 3 : 0; // three residents today
    const r = runSimulation(d, growth(1, (p) => { p.targetResidents = 0; }));
    expect(r.baseline.population).toBeLessThan(MIN_RESIDENTS);
    expect(r.baseline.greenPerResident).toBe(0);
    expect(r.proposed.greenPerResident).toBe(0);
  });
});

describe('green share in the growth plan (issue #100, direction check)', () => {
  // More green inside each lot leaves less floor per built cell, so the same residents spread over more
  // cells; those cells give up unbuilt land, which counts in full as green space. Green per resident
  // can therefore fall as the green setting rises: a feature of the measure, not a bug.
  it('spreads the same residents over more built cells as the green share rises', () => {
    const d = town(40);
    const built = (green: number) => {
      const r = runSimulation(d, growth(1, (p) => { p.targetResidents = 6000; p.profile.green = green; p.profile.intensity = 1.5; }));
      let cells = 0;
      for (let i = 0; i < r.newFloor.length; i++) if (r.newFloor[i] > 0) cells++;
      return { cells, pop: r.proposed.population, green: r.proposed.greenHa };
    };
    const lo = built(0), hi = built(2);
    expect(hi.pop).toBeCloseTo(lo.pop, -1);
    expect(hi.cells).toBeGreaterThanOrEqual(lo.cells);
  });
});

describe('growth averaged over several runs (issue #108)', () => {
  const d = town();
  const avg = (runs: number, over: (p: Params) => void = () => {}) => runGrowthEnsemble(d, growth(runs, over)) as Promise<ReturnType<typeof runSimulation>>;

  it('one run is today\u2019s single run, with no ensemble', async () => {
    const one = await avg(1), plain = runSimulation(d, growth(1));
    expect(one.growth!.ensemble).toBeUndefined();
    expect(Array.from(one.residents)).toEqual(Array.from(plain.residents));
    expect(Array.from(one.zone)).toEqual(Array.from(plain.zone));
    expect(one.proposed).toEqual(plain.proposed);
    expect(one.placedResidents).toBe(plain.placedResidents);
    expect(one.shortfall).toBe(plain.shortfall);
  });

  it('reports everyday needs as the mean of the single runs, and keeps the street overlay (#178)', async () => {
    const singles = ensembleSeeds(growth(4)).map((seed) => runSimulation(d, growth(1, (p) => { p.growth.seed = seed; })).access!.proposed);
    const mean = (f: (a: (typeof singles)[0]) => number) => singles.reduce((s, a) => s + f(a), 0) / 4;
    const got = (await avg(4)).access!;
    expect(got.proposed.all).toBeCloseTo(mean((a) => a.all), 9);
    expect(got.proposed.byCategory.health).toBeCloseTo(mean((a) => a.byCategory.health), 9);
    expect(got.proposed.missingHa.commerce).toBeCloseTo(mean((a) => a.missingHa.commerce), 6);
    const street = (p: Params) => { p.clean.pattern = 'superblock'; p.street.on = true; };
    expect(runSimulation(d, growth(1, street)).street).toBeDefined();
    expect((await avg(2, street)).street).toBeDefined();
  });

  it('is repeatable for a given set of seeds, and a new set for another seed', async () => {
    const a = await avg(4), b = await avg(4), c = await avg(4, (p) => { p.growth.seed = 2; });
    const ea = a.growth!.ensemble!;
    expect(Array.from(ea.probability)).toEqual(Array.from(b.growth!.ensemble!.probability));
    expect(ea.range).toEqual(b.growth!.ensemble!.range);
    expect(Array.from(a.residents)).toEqual(Array.from(b.residents));
    expect(a.proposed).toEqual(b.proposed);
    expect(Array.from(c.growth!.ensemble!.probability)).not.toEqual(Array.from(ea.probability));
    expect(ea.seeds).toEqual([1, 1 + SEED_STRIDE, 1 + 2 * SEED_STRIDE, 1 + 3 * SEED_STRIDE]);
  });

  it('keeps every probability in [0, 1], in steps of one over the runs', async () => {
    const e = (await avg(5)).growth!.ensemble!;
    expect(e.probability).toHaveLength(d.n);
    let some = false, partial = false;
    for (const v of e.probability) {
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThanOrEqual(1);
      expect(Math.abs(v * 5 - Math.round(v * 5))).toBeLessThan(1e-5);
      if (v > 0) some = true;
      if (v > 0 && v < 1) partial = true;
    }
    expect(some).toBe(true);
    expect(partial).toBe(true); // the runs differ
  });

  it('reports the mean of each metric with its range, and the median run\u2019s map', async () => {
    const runs = 4;
    const r = await avg(runs);
    const e = r.growth!.ensemble!;
    expect(e.runs).toBe(runs);
    expect(e.done).toBe(runs);
    const singles = ensembleSeeds(growth(runs)).map((seed) => runGrowth(d, growth(runs, (p) => { p.growth.seed = seed; })));
    const pops = singles.map((s) => s.proposed.population);
    expect(r.proposed.population).toBeCloseTo(pops.reduce((a, b) => a + b, 0) / runs, 6);
    const green = singles.map((s) => s.proposed.greenHa);
    expect(e.range.greenHa[0]).toBeCloseTo(Math.min(...green), 8);
    expect(e.range.greenHa[1]).toBeCloseTo(Math.max(...green), 8);
    expect(r.proposed.greenHa).toBeGreaterThanOrEqual(e.range.greenHa[0] - 1e-9);
    expect(r.proposed.greenHa).toBeLessThanOrEqual(e.range.greenHa[1] + 1e-9);
    // The arrays are exactly one run's.
    const m = singles[e.median];
    expect(Array.from(r.residents)).toEqual(Array.from(m.residents));
    expect(r.placedResidents).toBeGreaterThanOrEqual(e.range.placedResidents[0] - 1e-9);
    expect(r.centers.map((c) => c.id)).toEqual(m.centers.map((c) => c.id));
  });

  it('picks the run closest to the consensus footprint', () => {
    const acc = new EnsembleAccumulator(4);
    const run = (cells: number[]) => ({ newFloor: Float32Array.from(cells), proposed: { population: 1 }, placedResidents: 0, shortfall: 0, growth: { cells: 0, intensity: { hi: 1, lo: 1 } } } as never);
    acc.add(run([1, 1, 0, 0]));
    acc.add(run([1, 1, 1, 0]));
    acc.add(run([1, 1, 0, 1]));
    expect(Array.from(acc.probability()).map((v) => +v.toFixed(2))).toEqual([1, 1, 0.33, 0.33]);
    expect(acc.median()).toBe(0); // consensus is [1, 1, 0, 0]
  });

  it('asks for 1 to 8 runs, however the setting is written', () => {
    const at = (v: number | undefined) => growthRuns(growth(1, (p) => { p.growth.runs = v as number; }));
    expect([at(0), at(1), at(3.6), at(99), at(NaN)]).toEqual([1, 1, 4, MAX_RUNS, 1]);
    expect(at(undefined)).toBe(4);
  });

  it('stops between runs when told to, and reports the first run at once', async () => {
    let first = 0, seen = 0;
    const out = await runGrowthEnsemble(d, growth(4), {
      first: () => { first++; },
      progress: () => { seen++; },
      proceed: async () => seen < 2,
    });
    expect(out).toBeNull();
    expect(first).toBe(1);
    expect(seen).toBe(2);
  });

  it('leaves other plans alone', async () => {
    const r = await runGrowthEnsemble(d, params((p) => { p.plan = 'clean'; p.targetResidents = 2000; p.growth.runs = 4; }));
    expect(r!.plan).toBe('clean');
    expect(r!.growth).toBeUndefined();
  });
});
