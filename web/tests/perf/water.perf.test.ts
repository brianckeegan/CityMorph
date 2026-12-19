/**
 * Speed budgets for the water-led overlay (#127) on the largest city: the D8 flow accumulation (priority-flood on the
 * whole grid) and the whole network (lines, corridors, storage selection), then what a run costs with the overlay on. Wall-clock
 * budgets only mean something when nothing else is competing for the CPU, so these run on their own after the main
 * suite (`npm run test:perf`, vitest.perf.config.ts).
 */
import { describe, expect, it } from 'vitest';
import { loadCity } from '../../../analysis/sensitivity/lib/load';
import { runSimulation } from '../../src/sim/model';
import { WATER_DEFAULTS, flowOver, waterNetwork } from '../../src/sim/overlays/water';
import { defaultParams } from '../../src/sim/presets';

/** Wall-clock time of the fastest of `runs` calls: the code's own speed, not momentary noise. */
function fastest(f: () => unknown, runs = 3): number {
  let best = Infinity;
  for (let k = 0; k < runs; k++) { const t = performance.now(); f(); best = Math.min(best, performance.now() - t); }
  return best;
}

// Madison is the largest bundle: 318 x 230 cells, 100 m each.
const NX = 318, NY = 230;

describe('water-led overlay speed on the largest city', () => {
  it('accumulates flow over the whole grid within budget', () => {
    const elev = new Float32Array(NX * NY);
    for (let i = 0; i < elev.length; i++) elev[i] = 250 + 120 * Math.sin((i % NX) / 12) + 80 * Math.cos(Math.floor(i / NX) / 9) + ((i * 2654435761) % 1000) / 500;
    const ms = fastest(() => flowOver(elev, undefined, NX, NY));
    expect(ms).toBeLessThan(400);
  }, 60_000);

  it('builds the network on Madison within budget, then serves it from the cache', () => {
    const d = loadCity('madison');
    const w = { ...WATER_DEFAULTS, on: true };
    const cold = performance.now();
    waterNetwork(d, w);
    expect(performance.now() - cold).toBeLessThan(900);
    expect(fastest(() => waterNetwork(d, w))).toBeLessThan(5);
  }, 60_000);

  it('adds little to a whole run', () => {
    const d = loadCity('madison');
    const p = defaultParams(d.manifest.blueLine, d.manifest.baseline.population);
    const off = fastest(() => runSimulation(d, p));
    p.water.on = true;
    runSimulation(d, p); // the first run builds and caches the network
    const on = fastest(() => runSimulation(d, p));
    expect(on).toBeLessThan(off + 250);
  }, 60_000);
});
