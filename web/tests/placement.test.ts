import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  edgeInsets, placeMassings, pointInRing, rectCorners, rectFrame, rectsOverlap, RoadIndex, SETBACK,
  MAX_REPLACED, type BlockInput, type Rect,
} from '../src/scene/placement';
import { Footprints } from '../src/scene/footprints';
import { footprints } from './footprintStore';
import { loadBundle } from './bundle';

const ring = (pts: [number, number][]) => [...pts, pts[0]].flatMap((p) => p);

function segDist(px: number, py: number, ax: number, ay: number, bx: number, by: number): number {
  const vx = bx - ax, vy = by - ay;
  const t = Math.max(0, Math.min(1, ((px - ax) * vx + (py - ay) * vy) / (vx * vx + vy * vy)));
  return Math.hypot(px - ax - vx * t, py - ay - vy * t);
}

const block = (r: number[], inset: number[], zone: number, id = 0): BlockInput => ({ ring: r, inset, zone, stories: 4, id });

describe('massing placement', () => {
  it('keeps every rectangle at least SETBACK behind the curb', () => {
    const r = ring([[0, 0], [200, 0], [200, 120], [0, 120]]);
    const inset = [11, 7.5, 5.5, 11]; // arterial south, collector east, local north, arterial west
    for (const zone of [3, 4, 5, 6]) {
      const rects = placeMassings([block(r, inset, zone)], null);
      expect(rects.length).toBeGreaterThan(0);
      for (const q of rects) {
        const cs = rectCorners(q);
        for (let c = 0; c < 4; c++)
          for (let e = 0; e < 4; e++) {
            const d = segDist(cs[c * 2], cs[c * 2 + 1], r[e * 2], r[e * 2 + 1], r[e * 2 + 2], r[e * 2 + 3]);
            expect(d).toBeGreaterThanOrEqual(inset[e] + SETBACK[zone] - 1e-4);
          }
      }
    }
  });

  it('keeps all four corners inside an L-shaped block', () => {
    const r = ring([[0, 0], [160, 0], [160, 60], [60, 60], [60, 160], [0, 160]]);
    const inset = [5.5, 5.5, 5.5, 5.5, 5.5, 5.5];
    for (const zone of [3, 4, 5, 6]) {
      const rects = placeMassings([block(r, inset, zone)], null);
      expect(rects.length).toBeGreaterThan(0);
      for (const q of rects) {
        const cs = rectCorners(q);
        for (let c = 0; c < 4; c++) expect(pointInRing(cs[c * 2], cs[c * 2 + 1], r)).toBe(true);
      }
    }
  });

  it('keeps new buildings clear of the existing ones that stay, and of each other', () => {
    const r = ring([[0, 0], [260, 0], [260, 200], [0, 200]]);
    const inset = [11, 11, 11, 11];
    const existing: [number, number, number, number, number][] = [[60, 12, 100, 40, 4], [180, 150, 230, 190, 30], [120, 90, 150, 120, 4]];
    for (const zone of [4, 5, 6]) {
      const gone = new Set<number>();
      const rects = placeMassings([block(r, inset, zone)], footprints(existing), Infinity, gone);
      expect(rects.length).toBeGreaterThan(0);
      expect(gone.has(0)).toBe(true); // a low building on the street front makes way
      expect(gone.has(1)).toBe(false); // a tall one holds too much to replace
      for (const q of rects) existing.forEach((b, k) => {
        if (gone.has(k)) return;
        const o = { cx: (b[0] + b[2]) / 2, cy: (b[1] + b[3]) / 2, ux: 1, uy: 0, hw: (b[2] - b[0]) / 2, hd: (b[3] - b[1]) / 2 };
        expect(rectsOverlap(rectFrame(q), o, 2 - 1e-6)).toBe(false);
      });
      for (let i = 0; i < rects.length; i++)
        for (let j = i + 1; j < rects.length; j++) expect(rectsOverlap(rectFrame(rects[i]), rectFrame(rects[j]))).toBe(false);
    }
  });

  it('places a tower only where it clears the liners', () => {
    const r = ring([[0, 0], [160, 0], [160, 120], [0, 120]]);
    const rects: Rect[] = placeMassings([block(r, [5.5, 5.5, 5.5, 5.5], 6)], null);
    const tower = rects.find((q) => q.tower);
    expect(tower).toBeDefined();
    for (const q of rects) if (!q.tower) expect(rectsOverlap(rectFrame(tower!), rectFrame(q))).toBe(false);
  });

  it('reads curb insets from the nearest road class', () => {
    const roads = new RoadIndex({
      arterial: [[0, 0, 200, 0]], collector: [[200, 0, 200, 100]], local: [[0, 100, 200, 100], [0, 0, 0, 100]],
    });
    const ins = edgeInsets(ring([[0, 0], [200, 0], [200, 100], [0, 100]]), roads);
    expect(Array.from(ins)).toEqual([11, 7.5, 5.5, 5.5]);
  });
});

describe('new buildings among existing ones (#183)', () => {
  const r = ring([[0, 0], [260, 0], [260, 200], [0, 200]]);
  const inset = [5.5, 5.5, 5.5, 5.5];
  // Small houses all along the south street front, set back 12 m from the curb.
  const houses = Array.from({ length: 15 }, (_, k): [number, number, number, number, number] => [12 + k * 16, 17, 22 + k * 16, 27, 4]);
  const south = (q: Rect) => q.cy < 25 && Math.abs(Math.sin(q.angle)) < 0.01;

  it('puts each building where it would stand on empty land, never narrowed or shifted', () => {
    const key = (q: Rect) => [q.cx, q.cy, q.w, q.d].map((v) => v.toFixed(3)).join();
    const empty = new Set(placeMassings([block(r, inset, 5)], null).map(key));
    const rects = placeMassings([block(r, inset, 5)], footprints(houses));
    expect(rects.filter(south).length).toBeGreaterThan(3);
    const fronts = rects.filter((q) => empty.has(key(q)));
    expect(fronts.length).toBeGreaterThanOrEqual(rects.filter(south).length);
    // The rest are courtyard buildings, a courtyard's depth behind the fronts.
    for (const q of rects) if (!fronts.includes(q)) expect(Math.min(q.cx, 260 - q.cx, q.cy, 200 - q.cy)).toBeGreaterThan(35);
  });

  it('draws only what the floor area needs, on clear ground first', () => {
    const gone = new Set<number>();
    const rects = placeMassings([{ ...block(r, inset, 5), targetFloor: 3000 }], footprints(houses), Infinity, gone);
    expect(gone.size).toBe(0);
    expect(rects.some(south)).toBe(false);
    const floor = rects.reduce((t, q) => t + q.floor, 0);
    expect(floor).toBeGreaterThanOrEqual(3000);
    expect(floor - rects[rects.length - 1].floor).toBeLessThan(3000);
  });

  it('adds the asked floor area over and above what it replaces', () => {
    const all = placeMassings([block(r, inset, 5)], null).reduce((t, q) => t + q.floor, 0);
    const store = footprints(houses), gone = new Set<number>();
    const target = all * 0.8;
    const rects = placeMassings([{ ...block(r, inset, 5), targetFloor: target }], store, Infinity, gone);
    const lost = [...gone].reduce((t, b) => t + store.floorOf(b), 0);
    expect(lost).toBeGreaterThan(0);
    expect(rects.reduce((t, q) => t + q.floor, 0) - lost).toBeGreaterThanOrEqual(target);
    expect(rects.reduce((t, q) => t + q.replaces, 0)).toBe(gone.size);
  });

  it('replaces a large low building for the several new ones its site makes room for, but not for a little floor area', () => {
    const mall = footprints([[10, 10, 250, 60, 4]]); // 12,000 m2 on one story
    const run = (targetFloor: number) => { const gone = new Set<number>(); return { gone, rects: placeMassings([{ ...block(r, inset, 5), stories: 8, targetFloor }], mall, Infinity, gone) }; };
    const all = run(60_000);
    expect(all.gone.size).toBe(1);
    expect(all.rects.filter(south).length).toBeGreaterThan(3);
    expect(all.rects.reduce((t, q) => t + q.floor, 0)).toBeGreaterThanOrEqual(12_000 / MAX_REPLACED);
    expect(run(4000).gone.size).toBe(0);
  });

  it('leaves the ground to a building that must stay', () => {
    const store = footprints(houses);
    store.keep = () => true;
    const gone = new Set<number>();
    const rects = placeMassings([block(r, inset, 5)], store, Infinity, gone);
    expect(gone.size).toBe(0);
    expect(rects.length).toBeGreaterThan(0);
    expect(rects.some(south)).toBe(false);
  });

  it.each(['boulder', 'tempe'])('%s: no new building touches one that stays, on real blocks', (slug) => {
    const read = (f: string) => JSON.parse(readFileSync(`public/data/${slug}/${f}.json`, 'utf8'));
    const store = new Footprints(read('buildings')), roads = new RoadIndex(read('layers').roads);
    const blocks = (read('blocks') as number[][]).filter((_, k) => k % 6 === 0);
    const { cellSize: m, nx } = loadBundle(slug).manifest;
    store.keep = (b) => (Math.floor(store.cx[b] / m) + nx * Math.floor(store.cy[b] / m)) % 5 === 0;
    const inputs = blocks.map((b, id): BlockInput => ({ ...block(b, Array.from(edgeInsets(b, roads)), 3 + (id % 4), id), use: id % 3 ? 'residential' : 'commercial', targetFloor: 6000 }));
    const gone = new Set<number>();
    const rects = placeMassings(inputs, store, Infinity, gone);
    expect(gone.size).toBeGreaterThan(20);
    for (const b of gone) expect(store.keeps(b)).toBe(false);
    let near = 0;
    for (const q of rects) {
      const cs = rectCorners(q), f = rectFrame(q), R = Math.hypot(f.hw, f.hd) + 2;
      expect(q.floor).toBeGreaterThan(0);
      store.anyFootprint(q.cx - R, q.cy - R, q.cx + R, q.cy + R, (co, from, to, b) => {
        if (gone.has(b)) return false;
        near++;
        for (let v = from; v < to; v++) {
          // Every corner of a standing building is 2 m clear of the new one, and every corner of the new one is outside it.
          const dx = co[v * 2] - q.cx, dy = co[v * 2 + 1] - q.cy;
          const du = Math.max(0, Math.abs(dx * f.ux + dy * f.uy) - f.hw), dn = Math.max(0, Math.abs(-dx * f.uy + dy * f.ux) - f.hd);
          expect(Math.max(du, dn)).toBeGreaterThan(2 - 1e-3);
        }
        const poly = Array.from({ length: to - from + 1 }, (_, k) => { const v = from + (k % (to - from)); return [co[v * 2], co[v * 2 + 1]]; }).flat();
        for (let c = 0; c < 4; c++) expect(pointInRing(cs[c * 2], cs[c * 2 + 1], poly)).toBe(false);
        return false;
      });
    }
    expect(near).toBeGreaterThan(0);
    expect([...gone].reduce((t, b) => t + store.floorOf(b), 0)).toBeLessThanOrEqual(MAX_REPLACED * rects.reduce((t, q) => t + q.floor, 0));
  });
});
