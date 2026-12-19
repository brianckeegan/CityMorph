import { describe, expect, it } from 'vitest';
import { BLOCK, fractalDimension, prng, runGrowth } from '../src/sim/growth';
import { runSimulation } from '../src/sim/model';
import { params, town } from './fixtures';

const grow = (over: Parameters<typeof params>[0] = () => {}) =>
  runSimulation(town(), params((p) => { p.plan = 'growth'; p.targetResidents = 5000; over(p); }));

/** Open, flat country with nobody in it yet: room for growth to take its own shape. */
function plain(size: number) {
  const d = town(size);
  const f = d.fields;
  for (let i = 0; i < d.n; i++) {
    f.pop0[i] = 0;
    f.jobs0[i] = 0;
    f.flood_fw[i] = f.flood_100[i] = 0;
    f.d_flood_min[i] = f.d_stream_min[i] = 5000;
    f.d_flood_max[i] = f.d_stream_max[i] = 5100;
    f.tpi[i] = 0;
    f.elev[i] = 1600;
  }
  return d;
}

describe('growth by aggregation', () => {
  it('is repeatable for a given run, and differs between runs', () => {
    const a = grow(), b = grow(), c = grow((p) => { p.growth.seed = 2; });
    expect(Array.from(a.residents)).toEqual(Array.from(b.residents));
    expect(Array.from(c.residents)).not.toEqual(Array.from(a.residents));
    expect(a.plan).toBe('growth');
  });

  it('houses everyone and today\u2019s jobs when the land allows', () => {
    const r = grow();
    expect(r.shortfall).toBe(0);
    expect(r.growth!.jobsShortfall).toBe(0);
    expect(r.proposed.population).toBeCloseTo(r.baseline.population + 5000, -1);
    expect(r.growth!.cells).toBeGreaterThan(0);
  });

  it('never builds on the floodway, on prominences or above the Blue Line', () => {
    const d = town();
    const r = runSimulation(d, params((p) => { p.plan = 'growth'; p.targetResidents = 20_000; }));
    const { nx } = d.manifest;
    for (let i = 0; i < d.n; i++) {
      const c = i % nx, row = (i / nx) | 0;
      if (c === 5) expect(r.newFloor[i], `floodway cell ${i}`).toBe(0);
      if (c < 6 && row > 23) expect(r.newFloor[i], `hill cell ${i}`).toBe(0);
    }
  });

  it('grows compact with a low sticking probability and branching with a high one', () => {
    const d = plain(200);
    const run = (stick: number) => {
      let D = 0, land = 0;
      for (const seed of [1, 2, 3]) {
        const r = runGrowth(d, params((p) => {
          p.plan = 'growth'; p.targetResidents = 200_000; p.growth = { stick, seeds: 1, seed };
        }));
        expect(r.growth!.infillCells).toBe(0); // open country: walkers always get through
        D += r.growth!.fractalDim / 3;
        land += r.proposed.developedHa / 3;
      }
      return { D, land };
    };
    const compact = run(0.05), branching = run(1);
    expect(compact.D).toBeGreaterThan(branching.D + 0.1);
    expect(compact.land).toBeLessThan(branching.land);
  });

  it('measures fractal dimension by box counting', () => {
    const N = 64;
    const filled = new Uint8Array(N * N).fill(1);
    const line = new Uint8Array(N * N);
    for (let x = 0; x < N; x++) line[32 * N + x] = 1;
    expect(fractalDimension(filled, N)).toBeCloseTo(2, 1);
    expect(fractalDimension(line, N)).toBeCloseTo(1, 1);
  });

  it('uses a seeded random generator', () => {
    const a = prng(7), b = prng(7);
    const xs = Array.from({ length: 5 }, a);
    expect(Array.from({ length: 5 }, b)).toEqual(xs);
    for (const x of xs) {
      expect(x).toBeGreaterThanOrEqual(0);
      expect(x).toBeLessThan(1);
    }
    expect(BLOCK).toBe(2);
  });
});
