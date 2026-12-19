/**
 * Speed budget for the street-space overlay (issue #126) on the largest city. Wall-clock budgets only mean
 * something when nothing else is competing for the CPU, so this runs on its own (`npm run test:perf`).
 */
import { describe, expect, it } from 'vitest';
import { streetCells } from '../../src/sim/overlays/street';
import { realCity } from '../realCity';

function fastest(f: () => unknown, runs = 3): number {
  let best = Infinity;
  for (let k = 0; k < runs; k++) { const t = performance.now(); f(); best = Math.min(best, performance.now() - t); }
  return best;
}

describe('street space speed on the largest city', () => {
  const d = realCity('madison');
  for (const mode of ['filters', 'superblocks'] as const)
    it(`finds the calm cells, filters and detour in ${mode} mode within budget`, () => {
      const ms = fastest(() => streetCells(d, { on: true, mode, cellSize: 400, reclaim: 0.5 }));
      expect(ms).toBeLessThan(1500);
    }, 60_000);
});
