import { describe, expect, it } from 'vitest';
import { BLOCK, correlatedField, fft, fractalDimension, prng, resolveSeeds, runGrowth, seedGround, snapSeed } from '../src/sim/growth';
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
          p.plan = 'growth'; p.targetResidents = 200_000; p.growth = { ...p.growth, stick, seeds: 1, seed };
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

describe('other growth models', () => {
  const run = (d: ReturnType<typeof plain>, over: (p: ReturnType<typeof params>) => void) =>
    runGrowth(d, params((p) => { p.plan = 'growth'; p.targetResidents = 150_000; p.growth = { ...p.growth, seeds: 1, seed: 1 }; over(p); }));

  it('dielectric breakdown grows compact at eta = 0 and branching as eta rises', () => {
    const d = plain(200);
    const eden = run(d, (p) => { p.growth.model = 'dbm'; p.growth.eta = 0; });
    const spark = run(d, (p) => { p.growth.model = 'dbm'; p.growth.eta = 2; });
    expect(eden.growth!.model).toBe('dbm');
    expect(eden.shortfall).toBe(0);
    expect(eden.growth!.fractalDim).toBeGreaterThan(spark.growth!.fractalDim + 0.15);
    expect(eden.proposed.developedHa).toBeLessThan(spark.proposed.developedHa);
  });

  it('correlated percolation packs the city closer to its core as lambda shortens', () => {
    const d = plain(200);
    const { nx, cellSize } = d.manifest;
    const nearCore = (r: ReturnType<typeof runGrowth>) => {
      const core = r.centers[0];
      let near = 0, all = 0;
      for (let i = 0; i < d.n; i++) {
        if (!r.residents[i]) continue;
        const x = ((i % nx) + 0.5) * cellSize, y = (Math.floor(i / nx) + 0.5) * cellSize;
        all += r.residents[i];
        if (Math.hypot(x - core.x, y - core.y) <= 3000) near += r.residents[i];
      }
      return near / all;
    };
    const tight = run(d, (p) => { p.growth.model = 'percolation'; p.growth.lambda = 1; });
    const loose = run(d, (p) => { p.growth.model = 'percolation'; p.growth.lambda = 8; });
    expect(tight.shortfall).toBe(0);
    expect(nearCore(tight)).toBeGreaterThan(nearCore(loose) + 0.1);
  });

  it('every model is repeatable and keeps off the floodway and the hill', () => {
    for (const model of ['dla', 'dbm', 'percolation', 'ballistic', 'condensation', 'reaction', 'annealing'] as const) {
      const a = grow((p) => { p.growth.model = model; }), b = grow((p) => { p.growth.model = model; });
      expect(Array.from(a.residents), model).toEqual(Array.from(b.residents));
      const { nx } = town().manifest;
      for (let i = 0; i < a.newFloor.length; i++) {
        const c = i % nx, row = (i / nx) | 0;
        if (c === 5 || (c < 6 && row > 23)) expect(a.newFloor[i], `${model} ${i}`).toBe(0);
      }
    }
  });

  it('annealing settles into fewer, bigger pieces when cold than when warm', () => {
    const d = plain(200);
    const cold = run(d, (p) => { p.growth.model = 'annealing'; p.growth.temperature = 0.1; });
    const warm = run(d, (p) => { p.growth.model = 'annealing'; p.growth.temperature = 1.2; });
    expect(cold.shortfall).toBe(0);
    expect(warm.shortfall).toBe(0);
    expect(cold.growth!.clusters).toBeLessThan(warm.growth!.clusters);
  });

  it('reaction-diffusion spots form several towns, and fewer as their spacing grows', () => {
    const d = plain(200);
    const close = run(d, (p) => { p.growth.model = 'reaction'; p.growth.pattern = 'spots'; p.growth.spacing = 2; });
    const wide = run(d, (p) => { p.growth.model = 'reaction'; p.growth.pattern = 'spots'; p.growth.spacing = 4; });
    expect(close.shortfall).toBe(0);
    expect(close.centers.length).toBeGreaterThan(2);
    expect(close.growth!.clusters).toBeGreaterThan(wide.growth!.clusters);
  });

  it('condensation gathers scattered homes into a few towns', () => {
    const d = plain(200);
    // Scatter today's residents thinly over the plain, as sprawl.
    for (let i = 0; i < d.n; i++) d.fields.pop0[i] = (i * 7919) % 13 === 0 ? 40 : 0;
    const r = run(d, (p) => { p.growth.model = 'condensation'; p.growth.seeds = 3; });
    expect(r.shortfall).toBe(0);
    expect(r.centers.length).toBeGreaterThanOrEqual(1);
    expect(r.growth!.largestShare).toBeGreaterThan(0.2);
  });

  it('ballistic aggregation houses everyone and grows denser than aggregation', () => {
    const d = plain(200);
    const ball = run(d, (p) => { p.growth.model = 'ballistic'; p.growth.stick = 1; });
    const dla = run(d, (p) => { p.growth.model = 'dla'; p.growth.stick = 1; });
    expect(ball.shortfall).toBe(0);
    expect(ball.growth!.walkers).toBeGreaterThan(0);
    expect(ball.growth!.fractalDim).toBeGreaterThan(dla.growth!.fractalDim);
  });

  it('filters white noise into a correlated field', () => {
    const smooth = correlatedField(64, 64, 0.3, prng(1)), rough = correlatedField(64, 64, 1.9, prng(1));
    // Neighbor correlation: high for a smooth field, near zero for nearly white noise.
    const corr = (f: Float64Array) => {
      let s = 0;
      for (let y = 0; y < 64; y++) for (let x = 0; x < 63; x++) s += f[y * 64 + x] * f[y * 64 + x + 1];
      return s / (64 * 63);
    };
    expect(corr(smooth)).toBeGreaterThan(0.5);
    expect(corr(rough)).toBeLessThan(0.3);
  });

  it('computes an FFT that inverts', () => {
    const re = Float64Array.from({ length: 16 }, (_, i) => Math.sin(i) + i / 7), im = new Float64Array(16);
    const orig = re.slice();
    fft(re, im);
    fft(re, im, true);
    for (let i = 0; i < 16; i++) expect(re[i] / 16).toBeCloseTo(orig[i], 9);
  });
});

describe('seeds placed by hand', () => {
  const run = (manual: { x: number; y: number; core: boolean }[] | null, over: Parameters<typeof params>[0] = () => {}) =>
    runGrowth(town(), params((p) => {
      p.plan = 'growth'; p.targetResidents = 3000; p.growth = { ...p.growth, seeds: 3, manual }; over(p);
    }));
  const at = (c: number, r: number, core = false) => ({ x: (c + 0.5) * 100, y: (r + 0.5) * 100, core });

  it('replace the automatic seeds, the core first', () => {
    const auto = run(null);
    const r = run([at(20, 5), at(10, 12, true)]);
    expect(r.centers).toHaveLength(2);
    expect(r.centers[0]).toMatchObject({ tier: 'core', x: 1050, y: 1250 });
    expect(r.centers[1]).toMatchObject({ tier: 'town', x: 2050, y: 550 });
    expect(auto.centers.length).toBeGreaterThan(0);
    expect(r.centers.map((c) => [c.x, c.y])).not.toEqual(auto.centers.map((c) => [c.x, c.y]));
  });

  it('snap to buildable ground and drop what cannot be built on', () => {
    const d = town();
    const ground = seedGround(d, params((p) => { p.plan = 'growth'; }));
    // Beside the floodway (column 5): moves to the nearest buildable cell within 200 m.
    const i = snapSeed(d, ground, 5.5 * 100, 15.5 * 100);
    expect(i).toBeGreaterThanOrEqual(0);
    expect(ground[i]).toBe(1);
    expect(Math.hypot(((i % 30) + 0.5) * 100 - 550, (Math.floor(i / 30) + 0.5) * 100 - 1550)).toBeLessThanOrEqual(200);
    // Out in the hills, and off the map: refused.
    expect(snapSeed(d, ground, 250, 2750)).toBe(-1);
    expect(snapSeed(d, ground, -500, -500)).toBe(-1);
    const r = run([at(20, 10), at(0, 28), at(5, 3)]);
    expect(r.growth!.droppedSeeds).toBeGreaterThanOrEqual(1);
    for (const c of r.centers) expect(ground[Math.floor(c.y / 100) * 30 + Math.floor(c.x / 100)]).toBe(1);
  });

  it('keep exactly one core, and ignore repeats', () => {
    const d = town();
    const ground = seedGround(d, params((p) => { p.plan = 'growth'; }));
    const { cells } = resolveSeeds(d, ground, [at(20, 5), at(10, 12, true), at(15, 20, true), at(20, 5)]);
    expect(cells).toHaveLength(3);
    expect(cells[0]).toBe(12 * 30 + 10);
    const r = run([at(20, 5), at(10, 12, true), at(15, 20, true)]);
    expect(r.centers.filter((c) => c.tier === 'core')).toHaveLength(1);
  });

  it('grow the same city for the same seeds and run, and a different one for another run', () => {
    const m = [at(20, 5, true), at(10, 12)];
    const a = run(m), b = run(m), c = run(m, (p) => { p.growth.seed = 2; });
    expect(Array.from(a.residents)).toEqual(Array.from(b.residents));
    expect(Array.from(c.residents)).not.toEqual(Array.from(a.residents));
  });

  it('are ignored by the seedless models, and fall back to automatic seeds when none can be built on', () => {
    const a = run(null, (p) => { p.growth.model = 'reaction'; });
    const b = run([at(20, 5, true)], (p) => { p.growth.model = 'reaction'; });
    expect(Array.from(b.residents)).toEqual(Array.from(a.residents));
    const c = run([at(0, 28, true)]);
    expect(c.centers.length).toBe(run(null).centers.length);
  });
});
