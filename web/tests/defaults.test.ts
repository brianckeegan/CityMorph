import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { runSimulation } from '../src/sim/model';
import { defaultParams } from '../src/sim/presets';
import type { PlanMode } from '../src/types';
import { realCity } from './realCity';

/**
 * The results of the default plans, recorded. A change that means to move them re-records the file, so the pull request shows what moved:
 *
 *   UPDATE_GOLDEN=1 npx vitest run tests/defaults.test.ts
 *
 * `analysis/spec/fingerprint.ts` compares every city, with more settings.
 */
const FILE = resolve(process.cwd(), 'tests/golden/defaults.json');
const golden = JSON.parse(readFileSync(FILE, 'utf8')) as Record<string, unknown>;

function fnv(a: ArrayBufferView): string {
  const u = new Uint8Array(a.buffer, a.byteOffset, a.byteLength);
  let h = 0x811c9dc5;
  for (let i = 0; i < u.length; i++) { h ^= u[i]; h = Math.imul(h, 0x01000193) >>> 0; }
  return h.toString(16);
}

describe('the default plans give the recorded results', () => {
  for (const slug of ['boulder', 'tempe', 'madison']) for (const plan of ['repair', 'clean', 'growth'] as PlanMode[])
    it(`${slug}, ${plan}: every figure, center and result array`, () => {
      const d = realCity(slug);
      const p = defaultParams(d.manifest.blueLine, d.manifest.baseline.population);
      p.plan = plan;
      const r = runSimulation(d, p);
      const got = {
        proposed: r.proposed, baseline: r.baseline, placed: r.placedResidents, shortfall: r.shortfall,
        centers: r.centers.map((c) => [c.id, c.tier, Math.round(c.x), Math.round(c.y)]),
        hash: {
          zone: fnv(r.zone), newFloor: fnv(r.newFloor), residents: fnv(r.residents), suitability: fnv(r.suitability), height: fnv(r.height), centerDist: fnv(r.centerDist),
        },
      };
      if (process.env.UPDATE_GOLDEN) {
        golden[`${slug}/${plan}`] = JSON.parse(JSON.stringify(got));
        writeFileSync(FILE, `${JSON.stringify(golden, null, 1)}\n`);
      }
      expect(got).toEqual(golden[`${slug}/${plan}`]);
      expect(r.access?.hubs ?? []).toEqual([]);
    }, 60_000);
});
