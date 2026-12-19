/**
 * Speed budgets for the 15-minute city overlay on the largest city (`npm run test:perf`, one file at a time, so nothing
 * else competes for the CPU). Madison has 111,000 walk-graph nodes and 73,000 cells.
 */
import { describe, expect, it } from 'vitest';
import { runSimulation } from '../../src/sim/model';
import { defaultParams } from '../../src/sim/presets';
import { loadBundle } from '../bundle';

/** Wall-clock time of the fastest of `runs` calls: the code's own speed, not momentary noise. */
function fastest(f: () => unknown, runs = 3): number {
  let best = Infinity;
  for (let k = 0; k < runs; k++) { const t = performance.now(); f(); best = Math.min(best, performance.now() - t); }
  return best;
}

describe('the access overlay on the largest city', () => {
  const d = loadBundle('madison');
  const params = (on: boolean, mode: 'walk' | 'bike') => {
    const p = defaultParams(d.manifest.blueLine, d.manifest.baseline.population);
    p.access.on = on;
    p.access.mode = mode;
    return p;
  };

  it('measures access in a plan run with the overlay off within budget (today\u2019s distances cached after the first run)', () => {
    const first = fastest(() => runSimulation(d, params(false, 'walk')), 1);
    const warm = fastest(() => runSimulation(d, params(false, 'walk')));
    expect(first).toBeLessThan(2500);
    expect(warm).toBeLessThan(900);
  }, 60_000);

  it('places the hubs within budget', () => {
    expect(fastest(() => runSimulation(d, params(true, 'walk')))).toBeLessThan(1500);
  }, 60_000);

  it('rides a bicycle (a longer search) within budget', () => {
    expect(fastest(() => runSimulation(d, params(true, 'bike')))).toBeLessThan(2500);
  }, 60_000);
});
