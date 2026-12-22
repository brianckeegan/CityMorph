// @vitest-environment jsdom
// The transit map as routes (#158): the network is read into routes for drawing and nothing about it changes.
import { describe, expect, it } from 'vitest';
import { offsetRoutes } from '../src/scene/routeOffset';
import { TRANSIT_WIDTHS } from '../src/scene/palette';
import { runSimulation } from '../src/sim/model';
import { defaultParams } from '../src/sim/presets';
import { LOAD_CLASSES, TRUNK_ROUTES, buildRoutes, loadClasses, routesOf, type RouteSet } from '../src/sim/routes';
import { GENERATORS, type TransitNetwork, planNetwork, regionGrid, snapshot } from '../src/sim/transport';
import type { PlanMode } from '../src/types';
import { renderLegend } from '../src/ui/legend';
import { params, town } from './fixtures';
import { BOULDER } from './golden/boulder';
import { realCity } from './realCity';

/** A hand-made network: an east-west trunk with a branch off its middle and a separate crosstown (ring) link. */
function tiny(): TransitNetwork {
  const seg = (x1: number, y1: number, x2: number, y2: number, load: number, ring = 0) => ({ s: [x1, y1, x2, y2], load, ring });
  const list = [
    seg(0, 0, 1000, 0, 1), seg(1000, 0, 2000, 0, 0.9), seg(2000, 0, 3000, 0, 0.8), // trunk
    seg(1000, 0, 1000, 1500, 0.2), seg(1000, 1500, 1000, 3000, 0.2), // branch
    seg(0, 4000, 1500, 4000, 0.1, 1), seg(1500, 4000, 3000, 4000, 0.1, 1), // a crosstown link
    seg(0, 0, 1000, 0, 0.7), // a duplicate of the first link at a lower load
  ];
  return {
    generator: 'ot', settings: '', segs: list.flatMap((q) => q.s), load: list.map((q) => q.load), ring: list.map((q) => q.ring),
    stops: [0, 0, 1000, 0, 3000, 0, 1000, 3000, 0, 4000, 3000, 4000, 1500, 4000], core: { x: 1000, y: 0 }, inputs: [],
    metrics: { throughCore: 0.4 } as TransitNetwork['metrics'], ms: 0,
  };
}

/** Every distinct link of the network as a pair of end points, and its length. */
function uniqueKm(net: TransitNetwork): number {
  const seen = new Set<string>();
  let len = 0;
  for (let s = 0; s < net.load.length; s++) {
    const [a, b, c, d] = [0, 1, 2, 3].map((k) => Math.round(net.segs[4 * s + k]));
    const key = a < c || (a === c && b <= d) ? `${a},${b},${c},${d}` : `${c},${d},${a},${b}`;
    if (seen.has(key) || (a === c && b === d)) continue;
    seen.add(key);
    len += Math.hypot(c - a, d - b);
  }
  return len;
}

/** The routes cover the network: every segment is in exactly one route, on that route's own polyline. */
function expectCovers(net: TransitNetwork, set: RouteSet): void {
  expect(set.segRoute.length).toBe(net.load.length);
  const onRoute = set.routes.map((r) => r.patterns.flatMap((p) => p));
  const near = (r: number, x: number, y: number) => {
    const p = onRoute[r];
    for (let i = 0; i < p.length; i += 2) if (Math.hypot(p[i] - x, p[i + 1] - y) < 1.5) return true; // segment ends weld within a meter
    return false;
  };
  for (let s = 0; s < net.load.length; s++) {
    const r = set.segRoute[s];
    expect(r, `segment ${s}`).toBeGreaterThanOrEqual(0);
    expect(r, `segment ${s}`).toBeLessThan(set.routes.length);
    const [x1, y1, x2, y2] = [0, 1, 2, 3].map((k) => net.segs[4 * s + k]);
    expect(near(r, x1, y1) && near(r, x2, y2), `segment ${s} lies on route ${r}`).toBe(true);
  }
  // each link is drawn once: the routes' lengths add up to the network's (to within the 1 m welding of ends)
  const total = set.routes.reduce((t, r) => t + r.length, 0);
  expect(Math.abs(total - uniqueKm(net)) / uniqueKm(net)).toBeLessThan(2e-3);
  expect(set.routes.map((r) => r.id)).toEqual(set.routes.map((_, i) => i));
}

describe('routes: read from a network, drawn only', () => {
  it('a trunk runs through a junction, the branch is its own route, and the duplicate link is one', () => {
    const net = tiny();
    const set = buildRoutes(net);
    expectCovers(net, set);
    // trunk (3 km) + branch (3 km) + crosstown (3 km); the 3 km branch is long enough to stay a route
    expect(set.routes.length).toBe(3);
    const trunk = set.routes.find((r) => r.patterns[0].length >= 8 && !r.crosstown && Math.abs(r.length - 3000) < 1)!;
    expect(trunk).toBeTruthy();
    expect(set.segRoute[0]).toBe(set.segRoute[1]);
    expect(set.segRoute[0]).toBe(set.segRoute[2]);
    expect(set.segRoute[0]).toBe(set.segRoute[7]); // the duplicate lands with the link it repeats
    expect(set.segRoute[3]).toBe(set.segRoute[4]);
    expect(set.segRoute[3]).not.toBe(set.segRoute[0]);
    expect(set.routes[set.segRoute[5]].crosstown).toBe(true);
    // the junction of the trunk and the branch is a transfer; the ends are terminals
    const at = (x: number, y: number) => set.stops.find((s) => Math.hypot(s.x - x, s.y - y) < 5)!;
    expect(at(1000, 0).kind).toBe('transfer');
    expect(at(0, 0).kind).toBe('terminal');
    expect(at(1500, 4000).kind).toBe('stop');
  });

  it('numbers routes by load times length and colors only the busiest few', () => {
    const net = tiny();
    const set = buildRoutes(net);
    const w = set.routes.map((r) => r.load * r.length);
    expect([...w].sort((a, b) => b - a)).toEqual(w);
    expect(set.routes.map((r) => r.label)).toEqual(['R1', 'R2', 'R3']);
    expect(set.routes.every((r) => r.color >= 0)).toBe(true);
  });

  it('an empty network has no routes', () => {
    const net = { ...tiny(), segs: [], load: [], ring: [], stops: [] };
    const set = buildRoutes(net);
    expect(set.routes).toEqual([]);
    expect(set.segRoute.length).toBe(0);
  });

  it('is memoized per network and does not modify it', () => {
    const net = tiny();
    const before = JSON.stringify(net);
    const a = routesOf(net);
    expect(routesOf(net)).toBe(a);
    offsetRoutes(a, { widthPx: () => 8, mpp: 10 });
    expect(JSON.stringify(net)).toBe(before);
  });
});

describe('load classes: quantiles of length, never splitting equal loads', () => {
  it('puts a fifth of the length in each class when every load differs', () => {
    const loads = Array.from({ length: 10 }, (_, i) => (i + 1) / 10);
    const { cls, bounds } = loadClasses(loads, loads.map(() => 1));
    expect(cls).toEqual([0, 0, 1, 1, 2, 2, 3, 3, 4, 4]);
    expect(bounds).toHaveLength(LOAD_CLASSES - 1);
    expect(bounds[0]).toBeCloseTo(0.3);
  });

  it('is not floor(load * 5): loads that all sit under one fifth of the busiest still spread over the classes', () => {
    const loads = [0.02, 0.04, 0.06, 0.08, 0.1, 0.12, 0.14, 0.16, 0.18, 0.2];
    const { cls } = loadClasses(loads, loads.map(() => 1));
    expect(new Set(cls).size).toBe(5);
  });

  it('keeps routes of equal load together, even where a boundary falls among them', () => {
    const loads = [0.1, 0.5, 0.5, 0.5, 0.5, 0.5, 0.5, 0.9];
    const { cls } = loadClasses(loads, loads.map(() => 1));
    expect(new Set(cls.slice(1, 7)).size).toBe(1);
    expect(cls[0]).toBeLessThan(cls[1]);
    expect(cls[7]).toBeGreaterThan(cls[1]);
  });

  it('weights by length, is monotone in load, and gives one lone route the middle class', () => {
    const { cls } = loadClasses([0.1, 0.2, 0.3], [100, 1, 100]);
    expect(cls[0] <= cls[1] && cls[1] <= cls[2]).toBe(true);
    expect(loadClasses([0.4], [10]).cls).toEqual([2]);
    expect(loadClasses([], []).cls).toEqual([]);
  });
});

describe('routes on generated networks', () => {
  const plans: PlanMode[] = ['repair', 'clean', 'growth'];

  for (const plan of plans) {
    it(`the synthetic town, ${plan}: each generator's segments are each in one route, and the network is untouched`, () => {
      const d = town();
      const p = params((q) => { q.plan = plan; q.targetResidents = plan === 'repair' ? 20000 : 6000; if (plan === 'growth') q.growth.runs = 1; });
      const s = snapshot(runSimulation(d, p));
      const grid = regionGrid(d, s);
      for (const g of GENERATORS) {
        const net = planNetwork(d, s, p, g, grid);
        const before = JSON.stringify(net);
        const set = buildRoutes(net);
        offsetRoutes(set, { widthPx: (id) => TRANSIT_WIDTHS[set.routes[id].cls], mpp: 5 });
        offsetRoutes(set, { widthPx: (id) => TRANSIT_WIDTHS[set.routes[id].cls], mpp: 60 });
        expect(JSON.stringify(net), `${plan} ${g}`).toBe(before);
        expect(set.routes.length, `${plan} ${g}`).toBeGreaterThan(0);
        expectCovers(net, set);
      }
    }, 60_000);
  }

  for (const slug of ['boulder', 'cambridge', 'tempe'])
    it(`${slug}, every generator, every plan: covered, untouched, at most ${TRUNK_ROUTES} colors, and the widths spread over the classes`, () => {
      const d = realCity(slug);
      for (const plan of plans) {
        const p = defaultParams(d.manifest.blueLine ?? null, d.manifest.baseline.population);
        p.plan = plan;
        if (plan === 'growth') p.growth.runs = 1;
        const s = snapshot(runSimulation(d, p));
        const grid = regionGrid(d, s);
        for (const g of GENERATORS) {
          const net = planNetwork(d, s, p, g, grid);
          const before = JSON.stringify(net);
          const set = buildRoutes(net);
          const tag = `${slug} ${plan} ${g}`;
          expect(JSON.stringify(net), tag).toBe(before);
          expectCovers(net, set);
          const colored = set.routes.filter((r) => r.color >= 0);
          expect(colored.length, tag).toBe(Math.min(TRUNK_ROUTES, set.routes.length));
          expect(new Set(colored.map((r) => r.color)).size, tag).toBe(colored.length);
          // the colored ones are the busiest: no neutral route outranks a colored one
          expect(set.routes.slice(0, colored.length).every((r) => r.color === r.id), tag).toBe(true);
          // classes: equal loads never split, classes never run backward with load
          for (const a of set.routes) for (const b of set.routes) {
            if (Math.abs(a.load - b.load) < 1e-6) expect(a.cls, tag).toBe(b.cls);
            else if (a.load < b.load) expect(a.cls, tag).toBeLessThanOrEqual(b.cls);
          }
          // a network with enough routes uses more than the lowest class, which `floor(load * 5)` did not
          if (set.routes.length >= 10) expect(new Set(set.routes.map((r) => r.cls)).size, tag).toBeGreaterThanOrEqual(4);
          // the shared symbols: stops sit on the network
          for (const st of set.stops) expect(st.routes.length >= 1, tag).toBe(true);
        }
      }
    }, 240_000);

  it('Cambridge four-step has more routes than colors: the busiest six are colored, the rest share the neutral', () => {
    const d = realCity('cambridge');
    const p = defaultParams(d.manifest.blueLine ?? null, d.manifest.baseline.population);
    const s = snapshot(runSimulation(d, p));
    const set = buildRoutes(planNetwork(d, s, p, 'fourstep', regionGrid(d, s)));
    expect(set.routes.length).toBeGreaterThan(TRUNK_ROUTES);
    expect(set.routes.filter((r) => r.color >= 0)).toHaveLength(TRUNK_ROUTES);
    expect(set.routes.filter((r) => r.color < 0).length).toBe(set.routes.length - TRUNK_ROUTES);
  });
});

describe('defaults are identical to main: drawing the routes changes no result', () => {
  it('Boulder, repair and clean slate (the growth plan is averaged in the app)', () => {
    const d = realCity('boulder');
    const at = (plan: PlanMode) => {
      const p = defaultParams(d.manifest.blueLine ?? null, d.manifest.baseline.population);
      p.plan = plan;
      return runSimulation(d, p).proposed;
    };
    const repair = at('repair');
    expect(repair.population).toBeCloseTo(BOULDER.repair.pop, 0);
    expect(repair.homes).toBeCloseTo(BOULDER.repair.homes, 0);
    expect(repair.developedHa).toBeCloseTo(BOULDER.repair.devHa, 0);
    expect(repair.greenHa).toBeCloseTo(BOULDER.repair.greenHa, 0);
    expect(repair.jobs).toBeCloseTo(BOULDER.repair.jobs, 0);
    const clean = at('clean');
    expect(clean.homes).toBeCloseTo(BOULDER.clean.homes, 0);
    expect(clean.developedHa).toBeCloseTo(BOULDER.clean.devHa, 0);
    expect(clean.greenHa).toBeCloseTo(BOULDER.clean.greenHa, 0);
    expect(clean.jobs).toBeCloseTo(BOULDER.clean.jobs, 0);
  }, 60_000);

  it('the network of each generator is the same with and without routes read from it', () => {
    const d = realCity('boulder');
    const p = defaultParams(d.manifest.blueLine ?? null, d.manifest.baseline.population);
    const s = snapshot(runSimulation(d, p));
    const grid = regionGrid(d, s);
    const strip = (n: TransitNetwork) => JSON.stringify({ ...n, ms: 0 });
    for (const g of GENERATORS) {
      const a = planNetwork(d, s, p, g, grid);
      buildRoutes(a);
      const b = planNetwork(d, s, p, g, grid);
      expect(strip(a), g).toBe(strip(b));
    }
  }, 60_000);
});

describe('parallel routes are offset side by side', () => {
  /** Two straight east-west routes, 20 m apart, 2 km long, meeting a third at each end so the ends are pinned. */
  function pair(gap: number): RouteSet {
    const mk = (id: number, y: number) => ({ id, label: `R${id + 1}`, patterns: [[0, y, 2000, y]], length: 2000, load: 0.5, cls: 2, crosstown: false, color: id });
    return {
      routes: [mk(0, 0), mk(1, gap)], bounds: [], segRoute: new Int32Array(0),
      stops: [{ x: 0, y: 0, kind: 'terminal', routes: [0] }, { x: 2000, y: 0, kind: 'terminal', routes: [0] }, { x: 0, y: gap, kind: 'terminal', routes: [1] }, { x: 2000, y: gap, kind: 'terminal', routes: [1] }],
    };
  }

  it('pushes two overlapping strips apart to their width, keeps the ends in place, and is deterministic', () => {
    const set = pair(10);
    const w = 8, mpp = 4;
    const out = offsetRoutes(set, { widthPx: () => w, mpp });
    const a = out[0][0], b = out[1][0];
    // ends are pinned
    expect([a[0], a[1]]).toEqual([0, 0]);
    expect([b[0], b[1]]).toEqual([0, 10]);
    expect([a[a.length - 2], a[a.length - 1]]).toEqual([2000, 0]);
    // in the middle the two are about a strip apart (w px at mpp m/px, plus the hairline)
    const mid = (p: number[]) => p[2 * Math.floor(p.length / 4) + 1];
    expect(mid(b) - mid(a)).toBeGreaterThan(w * mpp * 0.9);
    // the lower route keeps its side
    expect(mid(b)).toBeGreaterThan(mid(a));
    expect(offsetRoutes(pair(10), { widthPx: () => w, mpp })).toEqual(out);
  });

  it('leaves routes alone that are already apart, and crossing routes', () => {
    const far = offsetRoutes(pair(500), { widthPx: () => 8, mpp: 4 });
    expect(far[0][0].filter((_, i) => i % 2 === 1).every((y) => Math.abs(y) < 1e-6)).toBe(true);
    expect(far[1][0].filter((_, i) => i % 2 === 1).every((y) => Math.abs(y - 500) < 1e-6)).toBe(true);
    const x = pair(0);
    x.routes[1].patterns = [[1000, -1000, 1000, 1000]];
    x.stops = [];
    const out = offsetRoutes(x, { widthPx: () => 8, mpp: 4 });
    expect(out[0][0].filter((_, i) => i % 2 === 1).every((y) => Math.abs(y) < 1e-6)).toBe(true);
  });

  it('never moves a point farther than the cap', () => {
    const set = pair(0);
    const out = offsetRoutes(set, { widthPx: () => 14, mpp: 200, maxShift: 40 });
    for (const per of out) for (const p of per) for (let i = 1; i < p.length; i += 2) expect(Math.abs(p[i])).toBeLessThanOrEqual(40.0001);
  });
});

describe('the legend names the method and explains the one drawing language', () => {
  it('has a title with the method and route count, and the same rows for every generator', () => {
    const d = town();
    const p = params((q) => { q.targetResidents = 20000; });
    const s = snapshot(runSimulation(d, p));
    const grid = regionGrid(d, s);
    const rows: string[][] = [];
    for (const g of GENERATORS) {
      const net = planNetwork(d, s, p, g, grid);
      const host = document.createElement('div');
      renderLegend(host, 'none', false, false, net);
      const sub = [...host.querySelectorAll('.lg-sub')].map((e) => e.textContent!).find((t) => t.startsWith('Transit:'))!;
      expect(sub).toMatch(/^Transit: .+, \d+ routes?$/);
      expect(host.textContent).toMatch(/Width by load/);
      expect(host.textContent).toMatch(/Stop/);
      expect(host.textContent).toMatch(/Terminal/);
      expect(host.textContent).toMatch(/Transfer/);
      expect(host.textContent).not.toMatch(/\d\s?(km|mi)\b/); // no hard-coded units
      rows.push([...host.querySelectorAll('.lg-row')].map((r) => r.textContent!.replace(/\d+/g, 'N')).filter((t) => /^(Stop|Terminal|Transfer|Width)/.test(t)));
    }
    expect(rows[1]).toEqual(rows[0]);
    expect(rows[2]).toEqual(rows[0]);
  });
});
