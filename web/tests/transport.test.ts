import { describe, expect, it } from 'vitest';
import { runSimulation } from '../src/sim/model';
import {
  type EdgeGraph, type Generator, type RegionGrid, GENERATORS, densityAttractors, dmk, fourStep, gini, largestComponent, optimalTransport,
  planNetwork, planTransport, regionGrid, regionalHubs, settingsKey, slimeMold, snapshot,
} from '../src/sim/transport';
import type { ChosenCenter } from '../src/types';
import { params, town } from './fixtures';

/** A straight line of `n` nodes 1 km apart. */
function line(n: number): EdgeGraph {
  const x = Float32Array.from({ length: n }, (_, i) => i * 1000);
  const ea = Uint32Array.from({ length: n - 1 }, (_, i) => i);
  const eb = Uint32Array.from({ length: n - 1 }, (_, i) => i + 1);
  const len = new Float32Array(n - 1).fill(1000);
  return { n, x, y: new Float32Array(n), ea, eb, len, geo: len };
}

const km = (segs: number[]) => {
  let s = 0;
  for (let j = 0; j < segs.length; j += 4) s += Math.hypot(segs[j + 2] - segs[j], segs[j + 3] - segs[j + 1]) / 1000;
  return s;
};

describe('transport: four-step', () => {
  it('assigns every trip along its whole path, conserving flow', () => {
    const g = line(5);
    const res = Float64Array.from([100, 0, 0, 0, 0]);
    const jobs = Float64Array.from([0, 0, 0, 0, 50]);
    const grid: RegionGrid = { g, res, jobs, comp: largestComponent(g), step: 1000 };
    for (const decay of [1, 2]) {
      const out = fourStep(grid, decay, 100);
      // Production-constrained: all 100 residents travel, and with one destination every
      // trip crosses every link on the way.
      expect(out.trips).toBeCloseTo(100, 6);
      for (const l of out.edgeLoad) expect(l).toBeCloseTo(100, 6);
      expect(km(out.segs)).toBeCloseTo(4, 3);
    }
  });

  it('generates as many trips as there are residents, and keeps to the line budget', () => {
    const d = town();
    const s = snapshot(runSimulation(d, params()));
    const grid = regionGrid(d, s);
    let R = 0;
    for (let i = 0; i < grid.g.n; i++) if (grid.comp[i]) R += grid.res[i];
    const out = fourStep(grid, 2, 5);
    expect(out.trips).toBeCloseTo(R, 0);
    // The budget is spent to within one link.
    expect(km(out.segs)).toBeGreaterThanOrEqual(5);
    expect(km(out.segs)).toBeLessThan(5 + (grid.step * Math.SQRT2 * 1.01) / 1000);
    // Lines grow outward from the busiest link: one connected network.
    const net = planNetwork(d, s, params((p) => { p.network.budgetKm = 5; }), 'fourstep', grid);
    expect(net.metrics.connected).toBe(1);
  });
});

describe('transport: slime mold', () => {
  const d = town();
  const s = snapshot(runSimulation(d, params()));

  it('finds population peaks at least 1.2 km apart', () => {
    const pts = densityAttractors(d, s);
    expect(pts.length).toBeGreaterThanOrEqual(6);
    for (let a = 0; a < pts.length; a++)
      for (let b = a + 1; b < pts.length; b++) expect(Math.hypot(pts[a].x - pts[b].x, pts[a].y - pts[b].y)).toBeGreaterThanOrEqual(1200);
  });

  it('costs more line as each attractor joins more neighbors, and joins them all', () => {
    const lengths = [1, 2, 3].map((p) => km(slimeMold(d, s, p, 'density').segs));
    expect(lengths[1]).toBeGreaterThan(lengths[0]);
    expect(lengths[2]).toBeGreaterThanOrEqual(lengths[1]);
    const net = planNetwork(d, s, params((p) => { p.network.proximity = 1; p.network.attractors = 'density'; }), 'slime');
    expect(net.metrics.connected).toBe(1);
    // A tree (p = 1) is fragile: cutting a link must slow some trips.
    expect(net.metrics.vulnerability).toBeGreaterThan(0);
  });
});

describe('transport: optimal transport', () => {
  it('conserves flow at every node (Kirchhoff)', () => {
    const d = town();
    const s = snapshot(runSimulation(d, params()));
    const { g } = regionGrid(d, s);
    const f = new Float64Array(g.n);
    f[0] = 1;
    f[g.n - 1] = -1;
    for (const beta of [1, 1.5]) {
      const { flux } = dmk(g, f, beta);
      const net = new Float64Array(g.n);
      for (let e = 0; e < g.ea.length; e++) { net[g.ea[e]] += flux[e]; net[g.eb[e]] -= flux[e]; }
      for (let i = 0; i < g.n; i++) expect(net[i]).toBeCloseTo(f[i], 4);
    }
  });

  it('builds less line as the economy of scale (beta) rises', () => {
    const d = town();
    const s = snapshot(runSimulation(d, params()));
    const grid = regionGrid(d, s);
    const lengths = [1, 1.5, 1.9].map((beta) => km(optimalTransport(d, s, grid, beta, 'distributed').segs));
    expect(lengths[0]).toBeGreaterThan(lengths[1]);
    expect(lengths[1]).toBeGreaterThan(lengths[2]);
  });

  it('sends every trip to one destination, so the network is connected', () => {
    const d = town();
    const s = snapshot(runSimulation(d, params()));
    for (const od of ['centers', 'distributed'] as const) {
      const net = planNetwork(d, s, params((p) => { p.network.od = od; }), 'ot');
      expect(net.inputs.filter((x) => x.kind === 'destination')).toHaveLength(1);
      expect(net.metrics.connected).toBe(1);
      expect(net.metrics.pathLength).toBeGreaterThan(0);
    }
  });
});

describe('transport: shared', () => {
  it('measures load concentration with a Gini coefficient', () => {
    expect(gini([1, 1, 1, 1])).toBeCloseTo(0, 9);
    expect(gini([1, 2, 3, 4])).toBeCloseTo(0.25, 9);
  });

  it('designs all three networks for a repaired city and a clean slate', () => {
    const d = town();
    for (const plan of ['repair', 'clean'] as const) {
      const p = params((q) => { q.plan = plan; });
      const plans = planTransport(d, snapshot(runSimulation(d, p)), p);
      expect(Object.keys(plans.networks)[0]).toBe(p.network.generator);
      for (const g of GENERATORS) {
        const net = plans.networks[g]!;
        expect(net.segs.length, `${plan} ${g}`).toBeGreaterThan(0);
        expect(net.segs.length / 4).toBe(net.load.length);
        for (const l of net.load) {
          expect(l).toBeGreaterThan(0);
          expect(l).toBeLessThanOrEqual(1);
        }
        const m = net.metrics;
        expect(m.stops).toBeGreaterThan(0);
        expect(m.coverage).toBeGreaterThan(0);
        expect(m.coverage).toBeLessThanOrEqual(1);
        expect(Number.isFinite(m.travelMin)).toBe(true);
        expect(net.settings).toBe(settingsKey(g, p.network));
      }
    }
  });

  it('spaces stops along the lines', () => {
    const d = town();
    const p = params();
    const net = planNetwork(d, snapshot(runSimulation(d, p)), p, 'ot');
    let closest = Infinity;
    for (let a = 0; a < net.stops.length; a += 2)
      for (let b = a + 2; b < net.stops.length; b += 2)
        closest = Math.min(closest, Math.hypot(net.stops[a] - net.stops[b], net.stops[a + 1] - net.stops[b + 1]));
    expect(closest).toBeGreaterThan(100);
  });
});

describe('transport: topology (via the core to hub to hub)', () => {
  // A 6 km town with a core and four towns 2.3 km out on each side, on the planned
  // 8-connected grid (a square street grid would make the ring no shorter than the spokes).
  const d = town(60);
  d.walk = undefined;
  const s = snapshot(runSimulation(d, params()));
  const mk = (tier: ChosenCenter['tier'], x: number, y: number, k: number): ChosenCenter =>
    ({ id: `t${k}`, index: k, name: `T${k}`, tier, x, y, duPerAcre: 10, duPerAcreBefore: 5 });
  s.centers = [mk('core', 3000, 3000, 0), mk('town', 5300, 3000, 1), mk('town', 3000, 5300, 2), mk('town', 700, 3000, 3), mk('town', 3000, 700, 4)];
  const grid = regionGrid(d, s);
  const net = (gen: Generator, t: number, beta = 1.2) =>
    planNetwork(d, s, params((p) => { p.network.topology = t; p.network.budgetKm = 25; p.network.beta = beta; }), gen, grid);

  it('via the core: every crosstown ride passes through the core, for every generator', () => {
    for (const gen of GENERATORS) {
      const n = net(gen, 0);
      expect(n.metrics.throughCore).toBe(1);
      expect(n.ring.some((r) => r)).toBe(false);
    }
  });

  it('hub to hub: a ring joins the towns, and crosstown trips get faster and skip the core', () => {
    for (const gen of ['slime', 'ot'] as const) {
      const hub = net(gen, 0), wheel = net(gen, 1);
      expect(wheel.ring.some((r) => r)).toBe(true);
      expect(wheel.metrics.crosstownMin).toBeLessThan(hub.metrics.crosstownMin);
      // Only the two pairs on opposite sides of the core still ride through it.
      expect(wheel.metrics.throughCore).toBeCloseTo(1 / 3, 6);
    }
  });

  it('line length grows from hub and spoke to blend to wheel; the four-step model keeps to its budget', () => {
    for (const gen of ['slime', 'ot'] as const) {
      const [a, b, c] = [0, 0.5, 1].map((t) => net(gen, t).metrics.km);
      expect(b).toBeGreaterThanOrEqual(a - 1e-6);
      expect(c).toBeGreaterThan(b);
    }
    for (const t of [0, 0.5, 1]) expect(net('fourstep', t).metrics.km).toBeLessThan(25 + 0.2);
  });

  it('a wheel is sturdier than a hub and spoke, above all at the core', () => {
    for (const gen of ['slime', 'ot'] as const) {
      const hub = net(gen, 0), wheel = net(gen, 1);
      expect(wheel.metrics.vulnerability).toBeLessThan(hub.metrics.vulnerability);
      expect(wheel.metrics.coreVulnerability).toBeLessThan(hub.metrics.coreVulnerability);
    }
  });

  it('a strong economy of scale merges hub-to-hub flows into trunks through the core', () => {
    expect(net('ot', 1, 1.5).metrics.throughCore).toBeGreaterThan(net('ot', 1, 1.2).metrics.throughCore);
  });

  it('the four-step model shifts crosstown riders off the core as the topology opens', () => {
    expect(net('fourstep', 1).metrics.throughCore).toBeLessThan(net('fourstep', 0).metrics.throughCore);
  });
});

/** The synthetic town with a neighboring town beyond its eastern limit: from column 26 on the
 *  land is outside the city, and a job center (with homes) sits at columns 33-35, rows 18-20. */
function withNeighbor() {
  const d = town(40);
  const f = d.fields;
  for (let i = 0; i < d.n; i++) {
    const c = i % 40, r = Math.floor(i / 40);
    if (c < 26) continue;
    f.city[i] = 0;
    f.jobs0[i] = 0;
    f.pop0[i] = 10;
    if (c >= 33 && c <= 35 && r >= 18 && r <= 20) { f.jobs0[i] = 400; f.pop0[i] = 40; }
  }
  return d;
}
/** Where the neighbor's job center is (local meters). */
const NEIGHBOR = { x: 3450, y: 1950 };

describe('transport: regional networks (issue #40)', () => {
  const d = withNeighbor();
  const s = snapshot(runSimulation(d, params()));
  const reach = (segs: number[], at: { x: number; y: number }, within: number) => {
    for (let j = 0; j < segs.length; j += 2) if (Math.hypot(segs[j] - at.x, segs[j + 1] - at.y) <= within) return true;
    return false;
  };
  const withRegional = (regional: number, gen: Generator, over: (p: ReturnType<typeof params>) => void = () => {}) => {
    const p = params((q) => { q.network.regional = regional; over(q); });
    return planNetwork(d, s, p, gen);
  };

  it('routes beyond the city limits, and keeps to the city at 0', () => {
    const city = regionGrid(d, s, 0);
    const wide = regionGrid(d, s, 1);
    expect(Math.max(...city.g.x)).toBeLessThan(2700);
    expect(wide.g.n).toBeGreaterThan(city.g.n);
    expect(Math.max(...wide.g.x)).toBeGreaterThan(3300);
    // Today's neighbors fill the grid there, at the regional share.
    let outside = 0, outsideHalf = 0;
    for (let i = 0; i < wide.g.n; i++) if (wide.g.x[i] > 2700) outside += wide.jobs[i];
    const half = regionGrid(d, s, 0.5);
    for (let i = 0; i < half.g.n; i++) if (half.g.x[i] > 2700) outsideHalf += half.jobs[i];
    expect(outside).toBeGreaterThan(0);
    expect(outsideHalf).toBeCloseTo(outside / 2, 3);
    // At 0, no generator leaves the city.
    for (const gen of GENERATORS) {
      const net = withRegional(0, gen);
      for (let j = 0; j < net.segs.length; j += 2) expect(net.segs[j]).toBeLessThan(2700);
      expect(net.metrics.stopsOutside).toBe(0);
    }
  });

  it('finds the neighboring job center as a regional hub', () => {
    expect(regionalHubs(d, s, 0)).toHaveLength(0);
    const hubs = regionalHubs(d, s, 1);
    expect(hubs.length).toBeGreaterThan(0);
    expect(Math.hypot(hubs[0].x - NEIGHBOR.x, hubs[0].y - NEIGHBOR.y)).toBeLessThan(500);
    expect(regionalHubs(d, s, 0.5)[0].w).toBeCloseTo(hubs[0].w / 2, 6);
  });

  it('reaches the outside job center when trips to it count, and not when they do not', () => {
    for (const gen of GENERATORS) {
      const none = withRegional(0, gen, (q) => { q.network.budgetKm = 40; });
      const some = withRegional(0.5, gen, (q) => { q.network.budgetKm = 40; });
      expect(reach(none.segs, NEIGHBOR, 600), `${gen} at 0`).toBe(false);
      expect(reach(some.segs, NEIGHBOR, 600), `${gen} at 0.5`).toBe(true);
      expect(some.metrics.stopsOutside, gen).toBeGreaterThan(0);
      expect(some.metrics.regionMin, gen).toBeGreaterThan(0);
      // Coverage still scores the city's residents; the regional figure adds the neighbors.
      expect(some.metrics.coverage).toBeLessThanOrEqual(1);
      expect(some.metrics.regionalCoverage).toBeGreaterThan(0);
    }
  });

  it('keys networks by the regional share, so a change rebuilds them', () => {
    const a = params(), b = params((q) => { q.network.regional = 0.1; });
    for (const g of GENERATORS) expect(settingsKey(g, a.network)).not.toBe(settingsKey(g, b.network));
  });
});

/** The synthetic town with open, empty land east of column 26 (outside the city) and one gateway
 *  (a big town 35 km away) at the eastern edge of the extent. */
function withGateway(kind: 'place' | 'airport' = 'place', inside = false) {
  const d = town(40);
  const f = d.fields;
  for (let i = 0; i < d.n; i++)
    if (i % 40 >= 26) { f.city[i] = 0; f.jobs0[i] = 0; f.pop0[i] = 0; }
  d.manifest.gateways = [{ name: 'Bigtown', x: 3999, y: 1950, weight: 60000, kind, distanceKm: 35, inside }];
  return d;
}
const GATEWAY = { x: 3999, y: 1950 };

describe('transport: gateways beyond the study area (issue #40)', () => {
  const d = withGateway();
  const s = snapshot(runSimulation(d, params()));
  const reach = (segs: number[], at: { x: number; y: number }, within: number) => {
    for (let j = 0; j < segs.length; j += 2) if (Math.hypot(segs[j] - at.x, segs[j + 1] - at.y) <= within) return true;
    return false;
  };
  const run = (regional: number, gen: Generator, data = d) => {
    const p = params((q) => { q.network.regional = regional; q.network.budgetKm = 40; });
    return planNetwork(data, snapshot(runSimulation(data, p)), p, gen);
  };

  it('are hubs, scaled by the regional share, and none at 0 or without a manifest list', () => {
    expect(regionalHubs(d, s, 0)).toHaveLength(0);
    const hubs = regionalHubs(d, s, 1);
    expect(hubs).toHaveLength(1);
    expect(hubs[0]).toMatchObject({ gateway: true, name: 'Bigtown', w: 60000 });
    expect(regionalHubs(d, s, 0.5)[0].w).toBeCloseTo(30000, 6);
    const plain = town(40);
    expect(regionalHubs(plain, snapshot(runSimulation(plain, params())), 1)).toHaveLength(0);
  });

  it('a place inside the extent is left to its own cells, an airport is not', () => {
    expect(regionalHubs(withGateway('place', true), s, 1).filter((h) => h.gateway)).toHaveLength(0);
    expect(regionalHubs(withGateway('airport', true), s, 1).filter((h) => h.gateway)).toHaveLength(1);
  });

  it('the grid runs a corridor out to the gateway, with its weight as an external zone', () => {
    const grid = regionGrid(d, s, 1);
    expect(Math.max(...grid.g.x)).toBeGreaterThan(3800);
    let outsideJobs = 0;
    for (let i = 0; i < grid.g.n; i++) if (grid.g.x[i] > 3000) outsideJobs += grid.jobs[i];
    expect(outsideJobs).toBeCloseTo(30000, 0);
    const city = regionGrid(d, s, 0);
    expect(Math.max(...city.g.x)).toBeLessThan(2700);
  });

  it('every generator connects the gateway when regional trips count, and not at 0', () => {
    for (const gen of GENERATORS) {
      expect(reach(run(0, gen).segs, GATEWAY, 600), `${gen} at 0`).toBe(false);
      const net = run(0.3, gen);
      expect(reach(net.segs, GATEWAY, 600), `${gen} at 0.3`).toBe(true);
      expect(net.metrics.regionMin, gen).toBeGreaterThan(0);
    }
  });
});
