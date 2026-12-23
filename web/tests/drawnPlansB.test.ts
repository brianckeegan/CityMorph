import { describe, expect, it } from 'vitest';
import { drawNewCity } from '../src/scene/drawing';
import { runSimulation } from '../src/sim/model';
import { CITIES, drawsThePlan, setup } from './drawnPlans';

drawsThePlan(CITIES.slice(6));

describe('the height limit (#188)', () => {
  it('keeps under a lower height limit, towers and large buildings included', () => {
    const { d, p, drawer } = setup('boulder');
    for (const maxStories of [2, 3, 10]) for (const plan of ['repair', 'clean', 'growth'] as const) {
      const q = { ...p, plan, maxStories, concentration: 0.5 }, r = runSimulation(d, q);
      const { rects } = plan === 'repair' ? drawer.plan(r, d.fields, q) : drawNewCity(r, d.fields, q, d.manifest);
      expect(rects.length).toBeGreaterThan(100);
      expect(Math.max(...rects.map((b) => b.stories))).toBeLessThanOrEqual(maxStories);
    }
  }, 60_000);
});
