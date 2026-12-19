import { describe, expect, it } from 'vitest';
import {
  edgeInsets, placeMassings, pointInRing, rectCorners, rectFrame, rectsOverlap, RoadIndex, SETBACK,
  type BlockInput, type Obstacles, type Rect,
} from '../src/scene/placement';

const ring = (pts: [number, number][]) => [...pts, pts[0]].flatMap((p) => p);

function segDist(px: number, py: number, ax: number, ay: number, bx: number, by: number): number {
  const vx = bx - ax, vy = by - ay;
  const t = Math.max(0, Math.min(1, ((px - ax) * vx + (py - ay) * vy) / (vx * vx + vy * vy)));
  return Math.hypot(px - ax - vx * t, py - ay - vy * t);
}

const block = (r: number[], inset: number[], zone: number, id = 0): BlockInput => ({ ring: r, inset, zone, stories: 4, id });

/** Axis-aligned footprints [x0, y0, x1, y1] as polygons. */
function boxes(list: [number, number, number, number][]): Obstacles {
  const co = list.flatMap((b) => [b[0], b[1], b[2], b[1], b[2], b[3], b[0], b[3]]);
  return {
    anyFootprint: (_a, _b, _c, _d, hit) => list.some((_, i) => hit(co, i * 4, i * 4 + 4)),
  };
}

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

  it('avoids existing footprints and other new buildings', () => {
    const r = ring([[0, 0], [260, 0], [260, 200], [0, 200]]);
    const inset = [11, 11, 11, 11];
    const existing: [number, number, number, number][] = [[60, 12, 100, 40], [180, 150, 230, 190], [120, 90, 150, 120]];
    for (const zone of [4, 5, 6]) {
      const rects = placeMassings([block(r, inset, zone)], boxes(existing));
      expect(rects.length).toBeGreaterThan(0);
      for (const q of rects) {
        const f = rectFrame(q);
        for (const b of existing) {
          const o = { cx: (b[0] + b[2]) / 2, cy: (b[1] + b[3]) / 2, ux: 1, uy: 0, hw: (b[2] - b[0]) / 2, hd: (b[3] - b[1]) / 2 };
          expect(rectsOverlap(f, o, 2 - 1e-6)).toBe(false);
        }
      }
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
