// Growth with the clustering slider moved (#205): moving density can cost room for workplaces, and the city then grows on. It builds denser than
// planned only when no land it can reach is left, in every shipped city and with all three growth models.
import { describe, expect, it } from 'vitest';
import { runGrowth } from '../src/sim/growth';
import { defaultParams } from '../src/sim/presets';
import type { CellData, GrowthModel } from '../src/types';
import { CITIES } from './drawnPlans';
import { realCity } from './realCity';

const MODELS: GrowthModel[] = ['aggregation', 'annealing', 'gravity'];

const grow = (d: CellData, model: GrowthModel, pull: number, target?: number) => {
  const p = defaultParams(d.manifest.blueLine, d.manifest.baseline.population);
  p.plan = 'growth';
  p.growth.model = model;
  p.cluster.pull = pull;
  if (target) p.targetResidents = target;
  return runGrowth(d, p);
};

describe('density rises above the plan\u2019s own only when the land runs out', () => {
  for (const slug of CITIES) it(slug, () => {
    const d = realCity(slug);
    for (const model of MODELS) for (const pull of model === 'aggregation' ? [-1, -0.6, 1] : [-0.6, 1]) {
      const g = grow(d, model, pull).growth!, at = `${model} at ${pull}`;
      if (g.intensity.hi === 1) expect(g.jobsShortfall, at).toBeLessThan(1);
      // More people than any city can hold: growth takes all the land it can reach.
      else expect(g.reached, at).toBeGreaterThan(0.99 * grow(d, model, pull, 5e6).growth!.reached);
    }
  }, 60_000);
});

it('spreading out takes more land, not more density (#205)', () => {
  for (const slug of ['ann-arbor', 'fort-collins', 'eugene']) {
    const d = realCity(slug), today = grow(d, 'aggregation', 0), spread = grow(d, 'aggregation', -0.6);
    expect(spread.growth!.intensity.hi).toBe(1);
    expect(spread.growth!.builtHa).toBeGreaterThan(1.1 * today.growth!.builtHa);
    expect(spread.shortfall).toBe(0);
  }
}, 60_000);
