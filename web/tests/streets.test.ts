import { describe, expect, it } from 'vitest';
import { cityBearing, DETOUR, streetLayout, STREET_SHARE } from '../src/sim/cleanSlate';
import { runSimulation } from '../src/sim/model';
import { buildNetwork, components, graphFromBlocks, patternProfile, prevailingBearing, tessellate } from '../src/sim/streets';
import { fitsInBlock, HALF_ROW, placeMassings, pointInRing, SETBACK } from '../src/scene/placement';
import type { StreetPattern } from '../src/types';
import { params, town } from './fixtures';

const PATTERNS: StreetPattern[] = ['rotated', 'hex', 'triangular', 'voronoi'];
const area = (ring: number[]) => {
  let a = 0;
  for (let i = 0; i + 3 < ring.length; i += 2) a += ring[i] * ring[i + 3] - ring[i + 2] * ring[i + 1];
  return a / 2;
};

describe('street patterns', () => {
  // A 30 x 30 city, all built, 100 m cells.
  const all = () => true;
  const net = (pattern: StreetPattern, bearing = 0.3, irreg = 0.6) => buildNetwork(pattern, bearing, irreg, 30, 30, 100, all);

  it.each(PATTERNS)('%s: a connected street graph and blocks that tile without overlaps', (pattern) => {
    const { network, graph } = net(pattern);
    expect(network.blocks.length).toBeGreaterThan(50);
    expect(components(graph)).toBe(1);
    for (const b of network.blocks) expect(area(b.ring)).toBeGreaterThan(0); // counterclockwise
    // Sample points well inside the built area: each lies in exactly one block.
    let covered = 0;
    for (let x = 800.3; x < 2200; x += 97.1)
      for (let y = 801.7; y < 2200; y += 89.3) {
        const inside = network.blocks.filter((b) => pointInRing(x, y, b.ring)).length;
        expect(inside, `${pattern} (${x}, ${y})`).toBe(1);
        covered++;
      }
    expect(covered).toBeGreaterThan(200);
  });

  it.each(PATTERNS)('%s: blocks sum to the area of their tiling and sit in built cells', (pattern) => {
    const rings = tessellate(pattern, { x0: 0, y0: 0, x1: 3000, y1: 3000 }, 0.3, 0.6, (x, y) => x >= 0 && y >= 0 && x < 3000 && y < 3000);
    const g = graphFromBlocks(rings);
    // Euler: V - E + F = 1 for a disk (F counts the blocks).
    expect(g.xy.length / 2 - g.edges.length / 2 + g.faces.length).toBe(1);
    const half = (i: number) => i % 30 < 15; // built cells: the west half
    const { network } = buildNetwork(pattern, 0.3, 0.6, 30, 30, 100, half);
    for (const b of network.blocks) expect(half(b.cell)).toBe(true);
  });

  it('measures detours near known values', () => {
    expect(patternProfile('square').detour).toBeCloseTo(4 / Math.PI, 1); // taxicab over crow-flies, 1.273
    expect(patternProfile('triangular').detour).toBeGreaterThan(1.07); // three directions: 3 / pi * 2 / sin 60 * (1 - cos 60) = 1.103
    expect(patternProfile('triangular').detour).toBeLessThan(1.13);
    expect(patternProfile('hex').detour).toBeGreaterThan(1.2);
    expect(patternProfile('hex').detour).toBeLessThan(1.35);
    expect(patternProfile('voronoi').detour).toBeGreaterThan(1.1);
    expect(patternProfile('voronoi').detour).toBeLessThan(1.3);
  });

  it('has the intersection mix each pattern is known for', () => {
    expect(patternProfile('square').fourWay).toBeGreaterThan(0.99);
    expect(patternProfile('hex').threeWay).toBeGreaterThan(0.99);
    expect(patternProfile('hex').fourWay).toBe(0);
    expect(patternProfile('voronoi').threeWay).toBeGreaterThan(0.95);
    expect(patternProfile('triangular').fourWay).toBe(0); // six streets at every intersection
    expect(patternProfile('square').blockHa).toBeCloseTo(1, 2);
    expect(patternProfile('hex').blockHa).toBeCloseTo(1, 1);
  });

  it('is deterministic and the Voronoi pattern is seeded', () => {
    const a = net('voronoi'), b = net('voronoi');
    expect(Array.from(a.network.nodes)).toEqual(Array.from(b.network.nodes));
    expect(net('voronoi', 0, 0.9).network.nodes.length).not.toBe(0);
  });

  it('turns the grid by the bearing', () => {
    const { network } = net('rotated', Math.PI / 6);
    const a = network.edges[0], b = network.edges[1];
    const dx = network.nodes[b * 2] - network.nodes[a * 2], dy = network.nodes[b * 2 + 1] - network.nodes[a * 2 + 1];
    const deg = (Math.atan2(dy, dx) * 180) / Math.PI;
    expect(Math.abs((((deg % 90) + 90) % 90) - 30)).toBeLessThan(0.5);
  });

  it('finds the prevailing bearing of a walking network', () => {
    const d = town();
    expect(cityBearing(d)).toBeCloseTo(0, 3);
    // A grid turned 20 degrees.
    const c = Math.cos(0.35), s = Math.sin(0.35);
    const xy = new Float32Array([0, 0, 100 * c, 100 * s, -100 * s, 100 * c, 100 * (c - s), 100 * (s + c)]);
    const offsets = Uint32Array.from([0, 2, 4, 6, 8]);
    const targets = Uint32Array.from([1, 2, 0, 3, 0, 3, 1, 2]);
    expect(prevailingBearing(xy, offsets, targets)).toBeCloseTo(0.35, 2);
  });

  it('keeps massings off the street on hexagonal and triangular blocks', () => {
    for (const pattern of ['hex', 'triangular', 'voronoi'] as const) {
      const { network } = net(pattern);
      const inset = (m: number) => new Float32Array(m).fill(HALF_ROW.local);
      const blocks = network.blocks.slice(100, 160).map((b, id) => ({ ring: b.ring, inset: inset(b.ring.length / 2 - 1), zone: 4, stories: 3, id }));
      const rects = placeMassings(blocks, null);
      expect(rects.length).toBeGreaterThan(20);
      for (const r of rects) {
        const b = blocks[r.block];
        const f = { cx: r.cx, cy: r.cy, ux: Math.cos(r.angle), uy: Math.sin(r.angle), hw: r.w / 2, hd: r.d / 2 };
        expect(fitsInBlock(f, b.ring, b.inset, SETBACK[4])).toBe(true);
      }
    }
  });

  it('is fast for the largest city built end to end', () => {
    // Madison is the largest bundle: 318 x 230 cells.
    for (const pattern of PATTERNS) {
      const t = performance.now();
      buildNetwork(pattern, 0.2, 0.6, 318, 230, 100, (i) => (i * 7) % 10 < 3 && i % 318 > 40);
      expect(performance.now() - t, pattern).toBeLessThan(800);
    }
  });
});

describe('clean slate street patterns', () => {
  const d = town();
  const run = (over: (p: ReturnType<typeof params>) => void = () => {}, plan: 'clean' | 'growth' = 'clean') =>
    runSimulation(d, params((p) => { p.plan = plan; p.targetResidents = 5000; over(p); }));

  it('square reproduces the cell-edge grid: same shares, same detour, no network', () => {
    const p = params((q) => { q.plan = 'clean'; });
    const layout = streetLayout(d, p);
    expect(layout.shares).toBe(STREET_SHARE);
    expect(layout.detour).toBe(DETOUR);
    const r = run();
    expect(r.network).toBeUndefined();
    for (let i = 0; i < d.n; i++) if (r.newFloor[i] > 0) expect(r.streets[i] & 1).toBe(1);
    const again = run();
    expect(Array.from(again.newFloor)).toEqual(Array.from(r.newFloor));
    expect(r.streetStats!.pattern).toBe('square');
    expect(r.streetStats!.fourWay).toBeGreaterThan(0.5);
    expect(r.streetStats!.blockHa).toBeGreaterThan(0.9);
  });

  it.each(PATTERNS)('%s: a network over the built cells, with stats', (pattern) => {
    const r = run((p) => { p.clean.pattern = pattern; });
    expect(r.network).toBeDefined();
    expect(r.network!.blocks.length).toBeGreaterThan(10);
    for (const b of r.network!.blocks) expect(r.newFloor[b.cell]).toBeGreaterThan(0);
    const s = r.streetStats!;
    expect(s.pattern).toBe(pattern);
    expect(s.intersectionsPerKm2).toBeGreaterThan(10);
    expect(s.blockHa).toBeGreaterThan(0.5);
    expect(s.blockHa).toBeLessThan(1.5);
    expect(r.placedResidents).toBeGreaterThan(4000);
  });

  it('takes street shares and walking from the pattern', () => {
    const sq = streetLayout(d, params());
    const tri = streetLayout(d, params((p) => { p.clean.pattern = 'triangular'; }));
    const hex = streetLayout(d, params((p) => { p.clean.pattern = 'hex'; }));
    expect(tri.shares[4]).toBeGreaterThan(STREET_SHARE[4]); // more street per hectare
    expect(hex.shares[4]).toBeLessThan(STREET_SHARE[4]);
    expect(tri.detour).toBeLessThan(sq.detour);
    expect(hex.detour).toBeCloseTo(sq.detour, 1);
  });

  it('grown cities take the same pattern', () => {
    const r = run((p) => { p.clean.pattern = 'hex'; }, 'growth');
    expect(r.plan).toBe('growth');
    expect(r.network).toBeDefined();
    expect(r.streetStats!.pattern).toBe('hex');
  });

  it('reruns quickly', () => {
    for (const pattern of PATTERNS) {
      const r = run((p) => { p.clean.pattern = pattern; });
      expect(r.ms, pattern).toBeLessThan(1000);
    }
  });
});
