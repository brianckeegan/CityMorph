import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { cutBlock, Drawer, MAX_BLOCK } from '../src/scene/drawing';
import { Footprints } from '../src/scene/footprints';
import { HALF_ROW, MAX_REPLACED, OUTLINE, pointInRing, rectCorners, rectFrame, RoadIndex, SETBACK } from '../src/scene/placement';
import { CI_THRESHOLD, civicShare } from '../src/sim/civic';
import { runSimulation } from '../src/sim/model';
import { defaultParams } from '../src/sim/presets';
import { loadBundle } from './bundle';

const CITIES = ['boulder', 'ann-arbor', 'cambridge', 'berkeley', 'madison', 'chapel-hill', 'pasadena', 'fort-collins', 'tempe', 'eugene', 'new-haven', 'baton-rouge'];
const area = (ring: number[]) => { let a = 0; for (let v = 0; v + 3 < ring.length; v += 2) a += ring[v] * ring[v + 3] - ring[v + 2] * ring[v + 1]; return Math.abs(a) / 2; };

function setup(slug: string) {
  const d = loadBundle(slug);
  const read = (f: string) => JSON.parse(readFileSync(`public/data/${slug}/${f}.json`, 'utf8'));
  const p = defaultParams(d.manifest.blueLine, d.manifest.baseline.population);
  const today = new Footprints(read('buildings')), roads = read('layers').roads;
  return { d, p, r: runSimulation(d, p), today, roads, drawer: new Drawer(read('blocks'), roads, today, d.manifest) };
}

describe('large blocks', () => {
  it('are cut into parts that add up to the block, with a street\u2019s inset along each cut', () => {
    const ring = [0, 0, 500, 0, 500, 300, 0, 300, 0, 0];
    const parts = cutBlock(ring, [11, 7.5, 5.5, 11]);
    expect(parts.length).toBeGreaterThan(8);
    expect(parts.reduce((t, q) => t + q.area, 0)).toBeCloseTo(150_000, 3);
    for (const q of parts) {
      expect(q.area).toBeLessThanOrEqual(MAX_BLOCK);
      expect(q.inset).toHaveLength(q.ring.length / 2 - 1);
      expect(area(q.ring)).toBeCloseTo(q.area, 6);
      q.inset.forEach((v, e) => {
        const y = [q.ring[e * 2 + 1], q.ring[e * 2 + 3]], x = [q.ring[e * 2], q.ring[e * 2 + 2]];
        const want = y.every((c) => c === 0) ? 11 : x.every((c) => c === 500) ? 7.5 : y.every((c) => c === 300) ? 5.5 : x.every((c) => c === 0) ? 11 : HALF_ROW.local;
        expect(v).toBe(want);
      });
    }
  });

  it('leave a small block whole', () => {
    const ring = [0, 0, 120, 0, 120, 100, 0, 100, 0, 0];
    expect(cutBlock(ring, [5.5, 5.5, 5.5, 5.5])).toEqual([{ ring, inset: [5.5, 5.5, 5.5, 5.5], area: 12_000 }]);
  });
});

describe('sprawl repair draws the floor area the plan calls for', () => {
  it.each(CITIES)('%s: at least 80%% at the defaults, over and above what it replaces', (slug) => {
    const { d, p, r, today, drawer } = setup(slug);
    const { rects, gone } = drawer.plan(r, d.fields, p);
    const planned = r.newFloor.reduce((t, v) => t + v, 0);
    const drawn = rects.reduce((t, q) => t + q.floor, 0);
    const lost = [...gone].reduce((t, b) => t + today.floorOf(b), 0);
    expect((drawn - lost) / planned).toBeGreaterThanOrEqual(0.8);
    expect((drawn - lost) / planned).toBeLessThan(1.1);
    expect(lost).toBeLessThanOrEqual(MAX_REPLACED * drawn);
    // Houses make way for new buildings; land that is mostly civic never does.
    const { nx, cellSize: m } = d.manifest;
    const cell = (b: number) => Math.floor(today.cy[b] / m) * nx + Math.floor(today.cx[b] / m);
    expect([...gone].filter((b) => d.fields.floor_res[cell(b)] > d.fields.floor_nonres[cell(b)]).length).toBeGreaterThan(50);
    for (const b of gone) expect(civicShare(d.fields, cell(b))).toBeLessThan(CI_THRESHOLD);
    for (const q of rects) if (q.form === 'liner') expect(q.stories).toBeLessThanOrEqual(Math.max(2, p.maxStories));
  }, 30_000);

  it('keeps every new building off the streets and apart, in a city with large blocks', () => {
    const { d, p, r, roads, drawer } = setup('madison');
    const { rects } = drawer.plan(r, d.fields, p);
    const index = new RoadIndex(roads);
    // Dead ends included: they lie inside a block. The smallest setback, less what simplifying the outlines can take.
    for (const q of rects) expect(index.clear(rectFrame(q), Math.min(...Object.values(SETBACK)) - OUTLINE - 1e-6)).toBe(true);
    for (const [k, a] of rects.entries()) for (const b of rects.slice(k + 1)) {
      if (Math.abs(a.cx - b.cx) + Math.abs(a.cy - b.cy) > 60) continue;
      const cs = rectCorners(a), ring = [...rectCorners(b)]; ring.push(ring[0], ring[1]);
      for (let c = 0; c < 4; c++) expect(pointInRing(cs[c * 2], cs[c * 2 + 1], ring)).toBe(false);
    }
  }, 30_000);
});
