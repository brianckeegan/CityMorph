/** Shared by the tests of the zoomed-in drawing: a city with its drawer, and the check that every plan draws what it calls for. */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { Drawer, drawNewCity } from '../src/scene/drawing';
import { Footprints } from '../src/scene/footprints';
import { runSimulation } from '../src/sim/model';
import { viewStoriesOf } from '../src/sim/penalty';
import { defaultParams } from '../src/sim/presets';
import { loadBundle } from './bundle';

export const CITIES = ['boulder', 'ann-arbor', 'cambridge', 'berkeley', 'madison', 'chapel-hill', 'pasadena', 'fort-collins', 'tempe', 'eugene', 'new-haven', 'baton-rouge'];

export function setup(slug: string) {
  const d = loadBundle(slug);
  const read = (f: string) => JSON.parse(readFileSync(`public/data/${slug}/${f}.json`, 'utf8'));
  const p = defaultParams(d.manifest.blueLine, d.manifest.baseline.population);
  const today = new Footprints(read('buildings')), roads = read('layers').roads;
  return { d, p, r: runSimulation(d, p), today, roads, drawer: new Drawer(read('blocks'), roads, today, d.manifest) };
}

/** Floor area drawn, over and above what it replaces, as a share of the plan's. */
function fit(r: ReturnType<typeof runSimulation>, drawing: { rects: { floor: number }[]; gone: Set<number> }, today: Footprints): number {
  const lost = [...drawing.gone].reduce((t, b) => t + today.floorOf(b), 0);
  return (drawing.rects.reduce((t, q) => t + q.floor, 0) - lost) / r.newFloor.reduce((t, v) => t + v, 0);
}

export const drawsThePlan = (cities: string[]): void => {
  describe('every plan draws what it calls for (#188)', () => {
    it.each(cities)('%s: in all three plans, at any setting of the gathering slider', (slug) => {
      const { d, p, today, drawer } = setup(slug);
      for (const plan of ['repair', 'clean', 'growth'] as const) {
        const q = { ...p, plan }, r = runSimulation(d, q), { nx, cellSize: m } = d.manifest;
        for (const concentration of [0, 0.5, 1]) {
          const at = { ...q, concentration };
          const drawing = plan === 'repair' ? drawer.plan(r, d.fields, at) : drawNewCity(r, d.fields, at, d.manifest);
          const share = fit(r, drawing, today);
          expect(share, `${plan} at ${concentration}`).toBeGreaterThanOrEqual(0.8);
          expect(share, `${plan} at ${concentration}`).toBeLessThan(1.1);
          let drawn = 0, wrong = 0;
          for (const b of drawing.rects) {
            // Whole stories, no higher than the height limit or the view corridors allow, in meters too.
            const i = Math.floor(b.cy / m) * nx + Math.floor(b.cx / m);
            if (!Number.isInteger(b.stories) || b.stories < 1 || b.stories > p.maxStories) throw new Error(`${b.stories} stories`);
            if (viewStoriesOf(d.fields.view_cap[i], p.penalties.views.weight) < 99 && b.h > d.fields.view_cap[i] + 1e-6) throw new Error(`${b.h} m under a ${d.fields.view_cap[i]} m view limit`);
            if (!(r.newFloor[i] > 0)) continue;
            // The use drawn is the one the plan's own mix of homes and workplaces gives the cell it stands in.
            const work = 1 - r.homeFloor[i] / r.newFloor[i] + 1e-6, use = work < 0.2 ? 'residential' : work < 0.5 ? 'mixed' : 'work';
            drawn += b.floor;
            if ((b.use === 'commercial' || b.use === 'industrial' ? 'work' : b.use) !== use) wrong += b.floor;
          }
          // A block that lies in several cells blends their mixes.
          expect(wrong / drawn, `${plan} at ${concentration}: use`).toBeLessThan(0.15);
        }
      }
    }, 60_000);
  });
};
