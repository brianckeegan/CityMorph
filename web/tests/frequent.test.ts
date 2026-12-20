// Today's frequent transit (#159): the metric, the lookups, and the rule that nothing changes without the data.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { frequentColor } from '../src/scene/palette';
import { FREQUENT_REACH, headwayLabel, routeName, routesNear } from '../src/sim/frequent';
import { runSimulation } from '../src/sim/model';
import { defaultParams } from '../src/sim/presets';
import type { CellData, FrequentTransit, Manifest } from '../src/types';
import { params, town } from './fixtures';

/** The synthetic town with `d_freq`: frequent service within 400 m of the west edge (columns 0 to 3), none beyond. */
function withFrequent(plan: 'repair' | 'clean' | 'growth' = 'repair') {
  const d = town();
  const bare = runSimulation(d, params((p) => { p.plan = plan; }));
  const f = d.fields;
  f.d_freq = new Float32Array(d.n);
  for (let i = 0; i < d.n; i++) f.d_freq[i] = (i % 30) * 100 <= FREQUENT_REACH ? 50 : 65535;
  const withIt = runSimulation(d, params((p) => { p.plan = plan; }));
  return { bare, withIt };
}

describe('the frequent-transit metric', () => {
  for (const plan of ['repair', 'clean', 'growth'] as const)
    it(`${plan}: counts residents within 400 m of frequent service, today and in the plan, and nothing else changes`, () => {
      const { bare, withIt } = withFrequent(plan);
      expect(bare.proposed.frequentShare).toBeUndefined();
      expect(bare.baseline.frequentShare).toBeUndefined();
      expect(withIt.baseline.frequentShare).toBeGreaterThan(0);
      expect(withIt.baseline.frequentShare).toBeLessThan(1);
      expect(withIt.proposed.frequentShare).toBeGreaterThanOrEqual(0);
      expect(withIt.proposed.frequentShare).toBeLessThanOrEqual(1);
      // Defaults unchanged: every other metric, and the plan itself, is exactly what it was without the data.
      const strip = <T extends object>(m: T) => { const { frequentShare: _f, ...rest } = m as T & { frequentShare?: number }; return rest; };
      expect(strip(withIt.proposed)).toEqual(strip(bare.proposed));
      expect(strip(withIt.baseline)).toEqual(strip(bare.baseline));
      expect(Array.from(withIt.zone)).toEqual(Array.from(bare.zone));
      expect(Array.from(withIt.residents)).toEqual(Array.from(bare.residents));
    });

  it('is the share of the city a frequent line reaches: all of it when every cell is within reach, none when none is', () => {
    const d = town();
    d.fields.d_freq = new Float32Array(d.n).fill(100);
    expect(runSimulation(d, params()).baseline.frequentShare).toBeCloseTo(1, 10);
    d.fields.d_freq.fill(65535);
    expect(runSimulation(d, params()).baseline.frequentShare).toBe(0);
  });

  it('uses the same 400 m reach as the help text', () => {
    expect(FREQUENT_REACH).toBe(400);
  });
});

describe('route lookups and labels', () => {
  const route = (id: string, x0: number, short = '', long = '', midday = 15, am: number | null = null) => ({
    id, short, long, mode: 'bus', agency: 'A', color: null, midday, am, lines: [[[x0, 0], [x0 + 1000, 0]] as [number, number][]], stops: [],
  });
  const data: FrequentTransit = { formatVersion: 1, headwayMax: 20, routes: [route('a', 0, '1', 'Main'), route('b', 0, '', 'Cross', 10), route('c', 5000)] };

  it('finds the routes near a point, nearest first, each once', () => {
    data.routes[1].lines[0] = [[0, 30], [1000, 30]];
    const near = routesNear(data, 500, 10, 40);
    expect(near.map((n) => n.route.id)).toEqual(['a', 'b']);
    expect(near[0].distance).toBeCloseTo(10, 6);
    expect(routesNear(data, 500, 500, 40)).toEqual([]);
    expect(routesNear(data, 5500, 0, 5).map((n) => n.route.id)).toEqual(['c']);
  });

  it('names a route and says how often it runs', () => {
    expect(routeName({ id: 'x:1', short: 'SKIP', long: 'SKIP Broadway' })).toBe('SKIP: SKIP Broadway');
    expect(routeName({ id: 'x:1', short: '', long: 'Cross' })).toBe('Cross');
    expect(routeName({ id: 'x:1', short: '', long: '' })).toBe('x:1');
    expect(headwayLabel({ midday: 15, am: null })).toBe('Every 15 min');
    expect(headwayLabel({ midday: 10, am: 5 })).toBe('Every 10 min (5 in the AM peak)');
    expect(headwayLabel({ midday: 10, am: 10 })).toBe('Every 10 min');
  });

  it('maps a feed color to a muted line color, and red or missing colors to a neutral', () => {
    expect(frequentColor(null)).toBe('#6b7280');
    expect(frequentColor('#e31837')).toBe('#6b7280');
    expect(frequentColor('#ffffff')).toBe('#6b7280');
    expect(frequentColor('#0070c0')).not.toBe('#0070c0');
  });
});

describe('the shipped bundles', () => {
  const root = resolve(process.cwd(), 'public/data');
  const slugs = ['boulder', 'ann-arbor', 'cambridge', 'berkeley', 'madison', 'chapel-hill', 'pasadena', 'fort-collins', 'tempe', 'eugene', 'new-haven', 'baton-rouge'];
  for (const slug of slugs)
    it(`${slug}: frequent.json, the manifest summary and the cell fields agree`, () => {
      const m = JSON.parse(readFileSync(resolve(root, slug, 'manifest.json'), 'utf8')) as Manifest;
      expect(m.fields).toContain('d_freq');
      expect(m.fields).toContain('freq_stops');
      expect(m.transit?.file).toBe('frequent.json');
      const f = JSON.parse(readFileSync(resolve(root, slug, 'frequent.json'), 'utf8')) as FrequentTransit;
      const [w, h] = [m.extent[2] - m.extent[0], m.extent[3] - m.extent[1]];
      expect(f.routes.length).toBe(m.transit!.routes);
      for (const r of f.routes) {
        expect(r.midday).toBeLessThanOrEqual(20);
        expect(r.lines.length).toBeGreaterThan(0);
        for (const line of r.lines) for (const [x, y] of line) { expect(x).toBeGreaterThanOrEqual(0); expect(x).toBeLessThanOrEqual(w); expect(y).toBeGreaterThanOrEqual(0); expect(y).toBeLessThanOrEqual(h); }
        if (r.color) expect(r.color).toMatch(/^#[0-9a-f]{6}$/);
      }
      expect(m.transit!.attribution.length).toBeGreaterThan(0);
    });
});

describe('a bundle without the data', () => {
  it('has no frequent-transit figure', () => {
    const d: CellData = town();
    expect(d.fields.d_freq).toBeUndefined();
    const r = runSimulation(d, defaultParams(d.manifest.blueLine, d.manifest.baseline.population));
    expect('frequentShare' in r.proposed).toBe(false);
  });
});
