/**
 * Speed budgets for the street patterns on the largest city. Wall-clock budgets only mean something
 * when nothing else is competing for the CPU, so these run on their own, one file at a time, after
 * the main suite (`npm run test:perf`, vitest.perf.config.ts), not alongside it.
 */
import { describe, expect, it } from 'vitest';
import { buildNetwork, terrainField } from '../../src/sim/streets';
import type { StreetPattern } from '../../src/types';

/** Wall-clock time of the fastest of `runs` calls: the code's own speed, not momentary noise. */
function fastest(f: () => unknown, runs = 3): number {
  let best = Infinity;
  for (let k = 0; k < runs; k++) { const t = performance.now(); f(); best = Math.min(best, performance.now() - t); }
  return best;
}

// Madison is the largest bundle: 318 x 230 cells, 100 m each; about 30% of it built.
const NX = 318, NY = 230;
const built = (i: number) => (i * 7) % 10 < 3 && i % NX > 40;

describe('street pattern speed on the largest city', () => {
  it('builds every tessellation end to end within budget', () => {
    for (const pattern of ['rotated', 'hex', 'triangular', 'voronoi'] as StreetPattern[]) {
      const ms = fastest(() => buildNetwork(pattern, 0.2, 0.6, NX, NY, 100, built));
      expect(ms, pattern).toBeLessThan(800);
    }
  }, 60_000);

  it('builds the terrain and superblock patterns within budget', () => {
    const big = new Float32Array(NX * NY);
    for (let i = 0; i < big.length; i++) big[i] = 120 * Math.sin((i % NX) / 12) + 80 * Math.cos(Math.floor(i / NX) / 9); // foothill slopes, up to about 10 percent
    for (const pattern of ['terrain', 'superblock', 'hex'] as const) {
      const ms = fastest(() => buildNetwork(pattern, 0.2, 0.6, NX, NY, 100, built, { terrain: terrainField(big, NX, NY, 100) }));
      expect(ms, pattern).toBeLessThan(900);
    }
  }, 60_000);
});
