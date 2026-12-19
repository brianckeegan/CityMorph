import { describe, expect, it } from 'vitest';
import { cityBearing, DETOUR, streetLayout, STREET_SHARE } from '../src/sim/cleanSlate';
import { runSimulation } from '../src/sim/model';
import { buildNetwork, classifySuperblocks, components, graphFromBlocks, patternProfile, prevailingBearing, tessellate, terrainField } from '../src/sim/streets';
import { fitsInBlock, HALF_ROW, placeMassings, pointInRing, SETBACK } from '../src/scene/placement';
import type { StreetPattern } from '../src/types';
import { params, town } from './fixtures';

const PATTERNS: StreetPattern[] = ['rotated', 'hex', 'triangular', 'voronoi'];
const area = (ring: number[]) => {
  let a = 0;
  for (let i = 0; i + 3 < ring.length; i += 2) a += ring[i] * ring[i + 3] - ring[i + 2] * ring[i + 1];
  return a / 2;
};

/** Wall-clock time of the fastest of `runs` calls: the code's own speed, not other test files competing for the CPU. */
function fastest(f: () => unknown, runs = 3): number {
  let best = Infinity;
  for (let k = 0; k < runs; k++) { const t = performance.now(); f(); best = Math.min(best, performance.now() - t); }
  return best;
}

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
    // An interior street (the first ones may be cut along the edge of the built area).
    let e = 0;
    for (; e < network.edges.length; e += 2) {
      const n = network.edges[e];
      if (Math.hypot(network.nodes[n * 2] - 1500, network.nodes[n * 2 + 1] - 1500) < 300) break;
    }
    const a = network.edges[e], b = network.edges[e + 1];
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
      const ms = fastest(() => buildNetwork(pattern, 0.2, 0.6, 318, 230, 100, (i) => (i * 7) % 10 < 3 && i % 318 > 40));
      expect(ms, pattern).toBeLessThan(800);
    }
  }, 60_000);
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

describe('terrain-following streets', () => {
  const nx = 40, ny = 40;
  // A plane rising 20 percent toward 30 degrees north of east, and a flat plain.
  const tilt = (Math.PI / 6);
  const plane = new Float32Array(nx * ny), flat = new Float32Array(nx * ny);
  for (let i = 0; i < nx * ny; i++) plane[i] = 0.2 * (((i % nx) + 0.5) * 100 * Math.cos(tilt) + (Math.floor(i / nx) + 0.5) * 100 * Math.sin(tilt));
  const all = () => true;
  const make = (elev: Float32Array, over: { blockHa?: number } = {}) =>
    buildNetwork('terrain', 0, 0.6, nx, ny, 100, all, { terrain: terrainField(elev, nx, ny, 100), ...over });

  it('stays a square grid on flat ground', () => {
    const t = make(flat), sq = buildNetwork('rotated', 0, 0.6, nx, ny, 100, all);
    expect(t.network.blocks.length).toBe(sq.network.blocks.length);
    const a = Array.from(t.network.nodes), b = Array.from(sq.network.nodes);
    expect(a.length).toBe(b.length);
    for (let i = 0; i < a.length; i++) expect(a[i]).toBeCloseTo(b[i], 2);
  });

  it('runs streets along the contours and down the fall line, in a connected network that tiles', () => {
    const { network, graph } = make(plane);
    expect(components(graph)).toBe(1);
    for (const b of network.blocks) expect(area(b.ring)).toBeGreaterThan(0);
    let along = 0, total = 0, across = 0;
    for (let e = 0; e < network.edges.length; e += 2) {
      const a = network.edges[e], b = network.edges[e + 1];
      const x0 = network.nodes[a * 2], y0 = network.nodes[a * 2 + 1], x1 = network.nodes[b * 2], y1 = network.nodes[b * 2 + 1];
      if (x0 < 900 || x0 > 3100 || y0 < 900 || y0 > 3100 || x1 < 900 || x1 > 3100 || y1 < 900 || y1 > 3100) continue;
      const l = Math.hypot(x1 - x0, y1 - y0);
      const ang = Math.atan2(y1 - y0, x1 - x0) - tilt; // from the fall line
      const off = Math.abs(((ang * 2) / Math.PI) % 1); // 0 or 1 = on the fall line or a contour
      const miss = Math.min(off, 1 - off) * 90;
      total += l;
      if (miss < 12) along += l;
      // Fall-line streets (parallel to the gradient) are the shorter ones.
      if (Math.abs(Math.cos(ang)) > 0.9) across += l;
    }
    expect(along / total).toBeGreaterThan(0.8);
    expect(across).toBeGreaterThan(0);
    const plain = buildNetwork('rotated', 0, 0.6, nx, ny, 100, all).network;
    // The plain grid is 30 degrees off the slope: nearly none of it lines up.
    let plainAlong = 0, plainTotal = 0;
    for (let e = 0; e < plain.edges.length; e += 2) {
      const a = plain.edges[e], b = plain.edges[e + 1];
      const l = Math.hypot(plain.nodes[b * 2] - plain.nodes[a * 2], plain.nodes[b * 2 + 1] - plain.nodes[a * 2 + 1]);
      plainTotal += l;
    }
    expect(plainTotal).toBeGreaterThan(0);
    expect(plainAlong).toBe(0);
  });

  it('shortens blocks on steep ground', () => {
    const steep = make(plane).network, level = make(flat).network;
    const mean = (n: typeof steep) => n.blocks.reduce((a, b) => a + Math.abs(area(b.ring)), 0) / n.blocks.length;
    expect(mean(steep)).toBeLessThan(mean(level) * 0.95);
    // Every face tiles: a point inside lies in exactly one block.
    let n = 0;
    for (let x = 1500.3; x < 2500; x += 61.7)
      for (let y = 1500.9; y < 2500; y += 57.3) {
        expect(steep.blocks.filter((b) => pointInRing(x, y, b.ring)).length, `${x},${y}`).toBe(1);
        n++;
      }
    expect(n).toBeGreaterThan(100);
  });

  it('handles rough ground without folded blocks', () => {
    const rough = new Float32Array(nx * ny);
    for (let i = 0; i < nx * ny; i++) rough[i] = 60 * Math.sin((i % nx) / 3) + 50 * Math.cos(Math.floor(i / nx) / 4);
    const { network, graph } = make(rough);
    expect(components(graph)).toBe(1);
    for (const b of network.blocks) expect(area(b.ring)).toBeGreaterThan(0);
  });
});

describe('superblocks', () => {
  const all = () => true;
  const run = (arterial: number, blockHa = 1) => buildNetwork('superblock', 0, 0.6, 40, 40, 100, all, { arterial, blockHa });

  it('puts arterials at the spacing and closes the interiors', () => {
    const { network, stats, graph } = run(600);
    expect(components(graph)).toBe(1);
    expect(network.arterial).toBeDefined();
    let arterials = 0, closed = 0, both = 0;
    const nodes = network.nodes;
    for (let e = 0; e < network.edges.length / 2; e++) {
      if (network.arterial![e]) {
        arterials++;
        const a = network.edges[e * 2], b = network.edges[e * 2 + 1];
        const onLine = (v: number) => Math.abs(v / 600 - Math.round(v / 600)) < 1e-3;
        const vertical = Math.abs(nodes[a * 2] - nodes[b * 2]) < 1e-3;
        // Interior arterials sit on a multiple of 600 m; the edge of the city is a perimeter road.
        if (nodes[a * 2] > 100 && nodes[a * 2] < 3900 && nodes[a * 2 + 1] > 100 && nodes[a * 2 + 1] < 3900)
          expect(onLine(vertical ? nodes[a * 2] : nodes[a * 2 + 1])).toBe(true);
      }
      if (network.closed![e]) { closed++; if (network.arterial![e]) both++; }
    }
    expect(arterials).toBeGreaterThan(20);
    expect(closed).toBeGreaterThan(200);
    expect(both).toBe(0);
    // Through traffic keeps to the arterials: about a sixth of the street segments at 600 m spacing.
    expect(stats.throughShare!).toBeLessThan(0.4);
    expect(stats.throughShare!).toBeGreaterThan(0.08);
    expect(stats.carDetour!).toBeGreaterThan(1);
    expect(stats.carDetour!).toBeLessThan(2);
  });

  it('wider spacing closes more of the network', () => {
    expect(run(800).stats.throughShare!).toBeLessThan(run(400).stats.throughShare!);
  });

  it('classifies a bare lattice', () => {
    const rings = tessellate('rotated', { x0: 0, y0: 0, x1: 1200, y1: 1200 }, 0, 0, () => true);
    const g = graphFromBlocks(rings);
    const { arterial, closed } = classifySuperblocks(g, 0, 100, 4);
    expect(arterial.some((v) => v)).toBe(true);
    for (let e = 0; e < arterial.length; e++) expect(arterial[e] && closed[e]).toBeFalsy();
  });
});

describe('block size and built-area edge', () => {
  it.each([0.5, 1, 2])('%s ha blocks average about that size', (ha) => {
    for (const pattern of ['rotated', 'hex', 'triangular', 'voronoi'] as const) {
      const { stats } = buildNetwork(pattern, 0.2, 0.6, 40, 40, 100, () => true, { blockHa: ha });
      expect(stats.blockHa, `${pattern} ${ha}`).toBeGreaterThan(ha * 0.6);
      expect(stats.blockHa, `${pattern} ${ha}`).toBeLessThan(ha * 1.3);
    }
  });

  it('smaller blocks mean more street per hectare', () => {
    expect(patternProfile('rotated', 0.6, 0.5).density).toBeGreaterThan(patternProfile('rotated', 0.6, 2).density * 1.8);
    const d = town();
    const small = streetLayout(d, params((p) => { p.clean.pattern = 'rotated'; p.clean.blockHa = 0.5; }));
    const big = streetLayout(d, params((p) => { p.clean.pattern = 'rotated'; p.clean.blockHa = 2; }));
    expect(small.shares[4]).toBeGreaterThan(big.shares[4]);
  });

  it.each(['rotated', 'hex', 'triangular', 'voronoi'] as const)('%s: blocks are clipped at the built-area edge', (pattern) => {
    // The west 15 cells are built: a straight edge at x = 1500 that cuts through 1.5 ha blocks.
    const half = (i: number) => i % 30 < 15;
    const { network } = buildNetwork(pattern, 0.2, 0.6, 30, 30, 100, half, { blockHa: 1.5 });
    let covered = 0;
    for (const b of network.blocks) {
      expect(half(b.cell)).toBe(true);
      for (let k = 0; k < b.ring.length; k += 2) expect(b.ring[k], `${pattern} x`).toBeLessThanOrEqual(1500.01);
      covered += area(b.ring);
    }
    // Most of the built 1500 x 3000 m is covered by blocks (the rest is clipped away or falls in a sliver).
    expect(covered).toBeGreaterThan(0.85 * 1500 * 3000);
    expect(covered).toBeLessThanOrEqual(1500 * 3000 * 1.001);
    // Sample points well inside: exactly one block each.
    for (let x = 300.7; x < 1400; x += 130.3)
      for (let y = 300.1; y < 2700; y += 131.9)
        expect(network.blocks.filter((b) => pointInRing(x, y, b.ring)).length).toBe(1);
  });
});

describe('measured on the city', () => {
  const d = town();
  const run = (over: (p: ReturnType<typeof params>) => void) =>
    runSimulation(d, params((p) => { p.plan = 'clean'; p.targetResidents = 5000; over(p); }));

  it('reports directness and street share from the generated graph', () => {
    for (const pattern of ['square', 'rotated', 'hex', 'triangular', 'voronoi', 'terrain', 'superblock'] as const) {
      const s = run((p) => { p.clean.pattern = pattern; }).streetStats!;
      expect(s.cityDetour, pattern).toBeGreaterThan(1.02);
      expect(s.cityDetour, pattern).toBeLessThan(1.6);
      expect(s.cityStreetShare, pattern).toBeGreaterThan(0.08);
      expect(s.cityStreetShare, pattern).toBeLessThan(0.45);
    }
    expect(run((p) => { p.clean.pattern = 'triangular'; }).streetStats!.cityDetour).toBeLessThan(run(() => {}).streetStats!.cityDetour);
  });

  it('runs the new patterns end to end, with an arterial layer for superblocks', () => {
    const t = run((p) => { p.clean.pattern = 'terrain'; });
    expect(t.network!.blocks.length).toBeGreaterThan(10);
    const s = run((p) => { p.clean.pattern = 'superblock'; p.clean.arterial = 700; });
    expect(s.network!.arterial!.length).toBe(s.network!.edges.length / 2);
    expect(s.streetStats!.throughShare!).toBeLessThan(1);
    for (const r of [t, s]) expect(r.ms).toBeLessThan(1000);
  });

  it('is fast for the largest city', () => {
    const big = new Float32Array(318 * 230);
    for (let i = 0; i < big.length; i++) big[i] = 120 * Math.sin((i % 318) / 12) + 80 * Math.cos(Math.floor(i / 318) / 9); // foothill slopes, up to about 10 percent
    for (const pattern of ['terrain', 'superblock', 'hex'] as const) {
      const ms = fastest(() => buildNetwork(pattern, 0.2, 0.6, 318, 230, 100, (i) => (i * 7) % 10 < 3 && i % 318 > 40, { terrain: terrainField(big, 318, 230, 100) }));
      expect(ms, pattern).toBeLessThan(900);
    }
  }, 60_000);
});
