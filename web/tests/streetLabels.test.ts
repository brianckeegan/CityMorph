import { describe, expect, it } from 'vitest';
import {
  streetNamesShown, allAnchors, anchorsFor, bandFor, derivePieces, piecesFromRoadNames, roadLabel, joinPieces, obbOverlap, resample, selectLabels, uprightAngle,
  type Projected, type RoadPiece, type SelectOptions,
} from '../src/scene/streetLabels';

describe('uprightAngle', () => {
  it('never returns an angle beyond +/-90 degrees', () => {
    for (let a = -720; a <= 720; a += 7) {
      const u = uprightAngle(a);
      expect(u).toBeGreaterThan(-90 - 1e-9);
      expect(u).toBeLessThanOrEqual(90 + 1e-9);
      // Same line direction as the input, modulo a half turn.
      expect(Math.abs(Math.sin(((u - a) * Math.PI) / 180))).toBeLessThan(1e-9);
    }
    expect(uprightAngle(170)).toBeCloseTo(-10);
    expect(uprightAngle(-170)).toBeCloseTo(10);
    expect(uprightAngle(30)).toBe(30);
  });
});

// A 10 x 4 grid of 100 m cells: row 1 is "Main St" (id 0), row 3 is "Side Ave" (id 1).
const nx = 40, ny = 4;
const street = new Float32Array(nx * ny).fill(-1);
for (let c = 0; c < nx; c++) { street[1 * nx + c] = 0; street[3 * nx + c] = 1; }
const src = (roads: Record<string, number[][]>) => ({
  roads, cellSize: 100, nx, ny, street, streetNames: ['Main St', 'Side Ave'],
});

describe('derivePieces', () => {
  it('names a road from the street ids of the cells it crosses', () => {
    const pieces = derivePieces(src({ arterial: [[0, 150, 3000, 150]] }));
    expect(pieces).toHaveLength(1);
    expect(pieces[0].name).toBe('Main St');
    expect(pieces[0].cls).toBe('arterial');
    expect(pieces[0].length).toBeCloseTo(3000, 0);
  });

  it('cuts a road where its name changes, and drops fragments under the minimum', () => {
    const pieces = derivePieces(src({ collector: [[0, 150, 1500, 150, 1500, 350, 3000, 350]] }));
    expect(pieces.map((p) => p.name).sort()).toEqual(['Main St', 'Side Ave']);
    const short = derivePieces(src({ collector: [[0, 150, 200, 150]] }));
    expect(short).toHaveLength(0);
  });

  it('is not split by a single cell that is nearer a side street', () => {
    const s2 = street.slice();
    s2[1 * nx + 15] = 1;
    const pieces = derivePieces({ ...src({ arterial: [[0, 150, 3000, 150]] }), street: s2 });
    expect(pieces).toHaveLength(1);
    expect(pieces[0].name).toBe('Main St');
  });

  it('returns nothing without street data', () => {
    expect(derivePieces({ ...src({ arterial: [[0, 150, 3000, 150]] }), street: undefined })).toEqual([]);
  });
});

describe('joinPieces and anchors', () => {
  const piece = (name: string, pts: number[]): RoadPiece => ({
    name, cls: 'arterial', pts, length: Math.hypot(pts[2] - pts[0], pts[3] - pts[1]),
  });
  it('joins contiguous pieces of one street, in either direction', () => {
    const joined = joinPieces([piece('A', [0, 0, 500, 0]), piece('A', [1000, 0, 520, 0]), piece('B', [0, 100, 400, 100])]);
    expect(joined.filter((p) => p.name === 'A')).toHaveLength(1);
    expect(joined.find((p) => p.name === 'A')!.length).toBeCloseTo(1000, 0);
    expect(joined).toHaveLength(2);
  });

  it('resamples evenly and keeps both ends', () => {
    const r = resample([0, 0, 1000, 0], 100);
    expect(r.length / 2).toBe(11);
    expect(r.slice(-2)).toEqual([1000, 0]);
  });

  it('puts one anchor on a short road, and more every ~1.8 km on a long one', () => {
    expect(anchorsFor(piece('A', [0, 0, 900, 0]), 0)).toHaveLength(1);
    const long = anchorsFor(piece('A', [0, 0, 7200, 0]), 0);
    expect(long).toHaveLength(4);
    expect(long[0].tx).toBeCloseTo(1);
    expect(allAnchors([piece('A', [0, 0, 900, 0]), piece('B', [0, 5, 900, 5])]).map((a) => a.id)).toEqual([0, 1]);
  });

  it('prefers the straight part of a bent road', () => {
    // Straight east for 800 m, then a zig-zag in the last 200 m.
    const pts = [0, 0, 800, 0, 850, 40, 900, 0, 950, 40, 1000, 0];
    const p: RoadPiece = { name: 'A', cls: 'arterial', pts, length: 1000 };
    const [a] = anchorsFor(p, 0);
    expect(a.x).toBeLessThan(700);
    expect(Math.abs(a.ty)).toBeLessThan(0.05);
  });
});

const lab = (id: number, name: string, x: number, y: number, over: Partial<Projected> = {}): Projected => ({
  id, name, cls: 'arterial', x, y, angle: 0, w: 60, h: 14, roadPx: 400, pieceLength: 3000, ...over,
});
const opts = (o: Partial<SelectOptions> = {}): SelectOptions => ({
  blockers: [], max: 50, sameStreetGap: 300, minPiece: { arterial: 300, collector: 700 }, ...o,
});

describe('selectLabels', () => {
  it('keeps the higher-priority label when two overlap', () => {
    const out = selectLabels([
      lab(1, 'Collector Rd', 100, 100, { cls: 'collector', pieceLength: 5000 }),
      lab(2, 'Arterial Ave', 110, 104),
    ], opts());
    expect(out.map((l) => l.name)).toEqual(['Arterial Ave']);
  });

  it('prefers the longer road among equals, and a label drawn last time over a newcomer', () => {
    const pair = [lab(1, 'A', 100, 100, { pieceLength: 2000 }), lab(2, 'B', 105, 100, { pieceLength: 4000 })];
    expect(selectLabels(pair, opts())[0].name).toBe('B');
    expect(selectLabels(pair, opts({ previous: new Set([1]) }))[0].name).toBe('A');
  });

  it('keeps clear of blockers such as center labels', () => {
    const out = selectLabels([lab(1, 'A', 100, 100), lab(2, 'B', 400, 100)], opts({ blockers: [{ cx: 100, cy: 100, w: 80, h: 24, rot: 0 }] }));
    expect(out.map((l) => l.name)).toEqual(['B']);
  });

  it('shows one label per street within the gap, but repeats it farther away', () => {
    const near = selectLabels([lab(1, 'A', 100, 100), lab(2, 'A', 300, 100)], opts());
    expect(near).toHaveLength(1);
    const far = selectLabels([lab(1, 'A', 100, 100), lab(2, 'A', 600, 100)], opts());
    expect(far).toHaveLength(2);
  });

  it('skips a road too short on screen for its text, short pieces, and respects the cap', () => {
    expect(selectLabels([lab(1, 'A', 0, 0, { roadPx: 40 })], opts())).toHaveLength(0);
    expect(selectLabels([lab(1, 'A', 0, 0, { pieceLength: 200 })], opts())).toHaveLength(0);
    const many = Array.from({ length: 10 }, (_, k) => lab(k, `S${k}`, k * 200, 0));
    expect(selectLabels(many, opts({ max: 3 }))).toHaveLength(3);
  });

  it('treats rotated boxes by their real shape', () => {
    const a = { cx: 0, cy: 0, w: 100, h: 10, rot: Math.PI / 4 };
    expect(obbOverlap(a, { cx: 60, cy: -60, w: 20, h: 10, rot: 0 })).toBe(false);
    expect(obbOverlap(a, { cx: 30, cy: 30, w: 20, h: 10, rot: 0 })).toBe(true);
  });
});

describe('bandFor', () => {
  it('shows fewer, longer roads and no collectors when zoomed out', () => {
    const far = bandFor(14000), mid = bandFor(7000), near = bandFor(2000);
    expect(far.max).toBeLessThan(mid.max);
    expect(mid.max).toBeLessThan(near.max);
    expect(far.minPiece.collector).toBe(Infinity);
    expect(near.minPiece.collector).toBeLessThan(Infinity);
  });
});

describe('streetNamesShown', () => {
  it('is off with the layer, and hidden on clean-slate and grown plans when proposed, shown on Today and repair', () => {
    expect(streetNamesShown(false, 'repair', 'today')).toBe(false);
    expect(streetNamesShown(true, 'repair', 'proposed')).toBe(true);
    expect(streetNamesShown(true, 'clean', 'today')).toBe(true);
    expect(streetNamesShown(true, 'clean', 'proposed')).toBe(false);
    expect(streetNamesShown(true, 'growth', 'proposed')).toBe(false);
  });
});

describe('roadNames layer', () => {
  it('labels a road by name, by route number, or by both', () => {
    expect(roadLabel('Foothills Pkwy', 'CO 157')).toBe('Foothills Pkwy (CO 157)');
    expect(roadLabel('Broadway', null)).toBe('Broadway');
    expect(roadLabel(null, 'US 36')).toBe('US 36');
    expect(roadLabel('US 36 Bypass', 'US 36')).toBe('US 36 Bypass');
    expect(roadLabel(null, null)).toBe('');
  });

  it('turns merged polylines into pieces, drops short runs and unlabeled roads, longest first', () => {
    const pieces = piecesFromRoadNames([
      { name: 'Short St', ref: null, cls: 'collector', xy: [0, 0, 200, 0] },
      { name: null, ref: 'US 36', cls: 'arterial', xy: [0, 0, 1000, 0, 2000, 500] },
      { name: 'Main St', ref: null, cls: 'arterial', xy: [0, 0, 600, 0] },
      { name: null, ref: null, cls: 'arterial', xy: [0, 0, 900, 0] },
    ]);
    expect(pieces.map((p) => p.name)).toEqual(['US 36', 'Main St']);
    expect(pieces[0].length).toBeCloseTo(1000 + Math.hypot(1000, 500), 6);
    expect(allAnchors(pieces).length).toBeGreaterThan(0);
  });
});
