import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { sumTodayPop } from '../src/sim/today';
import { runSimulation } from '../src/sim/model';
import type { CellData, PlanMode } from '../src/types';
import { loadBundle as loadCity } from './bundle';
import { params, town } from './fixtures';

/** A ring of boundary cells (city share 0.5) with residents the "today" total must leave out. */
function withBoundary(): CellData {
  const d = town();
  for (let c = 0; c < d.manifest.nx; c++) {
    const i = c; // southern row
    d.fields.city[i] = 0.5;
    d.fields.pop0[i] = 40;
  }
  d.manifest.baseline.population = Math.round(sumTodayPop(d));
  return d;
}

describe('one definition of today\u2019s population', () => {
  it('counts only cells with a city share above one half, like the manifest', () => {
    const d = withBoundary();
    let strict = 0;
    for (let i = 0; i < d.n; i++) if (d.fields.city[i] > 0.5) strict += d.fields.pop0[i];
    expect(sumTodayPop(d)).toBe(strict);
    expect(sumTodayPop(d)).toBeLessThan(sumTodayPop(town()) + 30 * 40);
  });

  for (const plan of ['repair', 'clean', 'growth'] as PlanMode[]) {
    it(`the ${plan} plan's baseline metric equals the manifest value`, () => {
      for (const d of [town(), withBoundary()]) {
        const r = runSimulation(d, params((p) => { p.plan = plan; p.targetResidents = 1000; }));
        expect(Math.round(r.baseline.population)).toBe(d.manifest.baseline.population);
      }
    });
  }
});

describe('the prebuilt cities count residents from the 2020 Census', () => {
  const root = resolve(process.cwd(), 'public/data');
  const slugs = (JSON.parse(readFileSync(resolve(root, 'cities.json'), 'utf8')) as { cities: { slug: string }[] }).cities.map((c) => c.slug);
  for (const slug of slugs)
    it(`${slug}: today's total is within 2% of the place's count, and matches the manifest`, () => {
      const d = loadCity(slug);
      const m = d.manifest;
      expect(m.residents?.source).toBe('census2020');
      expect(Math.round(sumTodayPop(d))).toBe(m.baseline.population);
      expect(Math.abs(m.baseline.population / m.census2020! - 1)).toBeLessThan(0.02);
      let wet = 0;
      for (let i = 0; i < d.n; i++) if (d.fields.city[i] > 0.5 && d.fields.water[i] > 0.99) wet += d.fields.pop0[i];
      expect(wet).toBeLessThan(1); // no one is put on open water
    });
});
