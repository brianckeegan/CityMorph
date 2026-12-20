/**
 * Speed budget for the clustering overlay (issue #163) on the largest city (`npm run test:perf`, on its own, so nothing else
 * competes for the CPU). Madison has 73,000 cells and 111,000 walk-graph nodes.
 */
import { describe, expect, it } from 'vitest';
import { runSimulation } from '../../src/sim/model';
import { defaultParams } from '../../src/sim/presets';
import type { PlanMode } from '../../src/types';
import { realCity } from '../realCity';

function fastest(f: () => unknown, runs = 3): number {
  let best = Infinity;
  for (let k = 0; k < runs; k++) { const t = performance.now(); f(); best = Math.min(best, performance.now() - t); }
  return best;
}

describe('the clustering overlay on the largest city', () => {
  const d = realCity('madison');
  const run = (plan: PlanMode, pull: number, transit = 0.7) => {
    const p = defaultParams(d.manifest.blueLine, d.manifest.baseline.population);
    p.plan = plan;
    p.cluster = { pull, transit, reach: 800 };
    return runSimulation(d, p);
  };

  for (const plan of ['repair', 'clean', 'growth'] as const) {
    it(`${plan}: a pull of 0 costs nothing, and a pull of +1 or -1 adds under budget (route network cached after the first run)`, () => {
      run(plan, 1); // warms the per-city route network and kernel
      const base = fastest(() => run(plan, 0));
      const hi = fastest(() => run(plan, 1));
      const lo = fastest(() => run(plan, -1));
      console.info(`madison ${plan}: pull 0 ${base.toFixed(0)} ms, +1 ${hi.toFixed(0)} ms, -1 ${lo.toFixed(0)} ms`);
      expect(hi - base).toBeLessThan(plan === 'repair' ? 500 : 400);
      expect(lo - base).toBeLessThan(plan === 'repair' ? 500 : 400);
    }, 120_000);
  }

  it('the first run, which builds the route network of today\u2019s transit, stays within budget', () => {
    const t = performance.now();
    run('repair', 1, 1);
    expect(performance.now() - t).toBeLessThan(4000);
  }, 60_000);
});
