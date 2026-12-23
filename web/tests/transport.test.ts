import { describe, expect, it } from 'vitest';
import { runSimulation } from '../src/sim/model';
import {
  BAND, cityJobs, cityResidents, densityAttractors, dmk, type EdgeGraph, fourStep, type Generator, GENERATORS, largestComponent,
  networkCenters, optimalTransport, planNetwork, planTransport, regionGrid, type RegionGrid, settingsKey, slimeMold, snapshot,
} from '../src/sim/transport';
import { isCityCell } from '../src/sim/today';
import { assignInPlace } from '../src/sim/presets';
import type { ChosenCenter, Params } from '../src/types';
import { params, town } from './fixtures';
import { gini } from '../src/sim/math';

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

/** The synthetic town with a neighboring town well beyond its eastern limit: from column 26 on the
 *  land is outside the city (the limit is at x = 2600), and a town with homes and a job center
 *  sits at columns 36-39, rows 18-20 (x >= 3600, a km and more past the band). */
function withNeighbor() {
  const d = town(40);
  const f = d.fields;
  for (let i = 0; i < d.n; i++) {
    const c = i % 40, r = Math.floor(i / 40);
    if (c < 26) continue;
    f.city[i] = 0;
    f.jobs0[i] = 0;
    f.pop0[i] = 10;
    if (c >= 36 && r >= 18 && r <= 20) { f.jobs0[i] = 400; f.pop0[i] = 40; }
  }
  d.manifest.gateways = [{ name: 'Bigtown', x: 3999, y: 1950, weight: 60000, kind: 'place', distanceKm: 35, inside: false }];
  return d;
}
const LIMIT = 2600;

/** Distance (m) from a point to the nearest city cell's center. */
function toCity(d: ReturnType<typeof town>, x: number, y: number): number {
  const { nx, cellSize } = d.manifest;
  let best = Infinity;
  for (let i = 0; i < d.n; i++) {
    if (!isCityCell(d.fields.city[i])) continue;
    best = Math.min(best, Math.hypot(((i % nx) + 0.5) * cellSize - x, (Math.floor(i / nx) + 0.5) * cellSize - y));
  }
  return best;
}

describe('transport: the city\'s network, beyond the limits only by a band (issue #75)', () => {
  const d = withNeighbor();
  const s = snapshot(runSimulation(d, params()));
  const plain = town(40);
  for (let i = 0; i < plain.n; i++) if (i % 40 >= 26) { plain.fields.city[i] = 0; plain.fields.pop0[i] = 0; plain.fields.jobs0[i] = 0; }
  const sPlain = snapshot(runSimulation(plain, params()));

  it('demand is the city\'s: the grid\'s homes and jobs are the city\'s totals, whatever lies outside', () => {
    let R = 0, J = 0;
    for (let i = 0; i < d.n; i++) { R += cityResidents(d, s, i); J += cityJobs(d, s, i); }
    for (let i = 0; i < d.n; i++) if (!isCityCell(d.fields.city[i])) expect(cityResidents(d, s, i) + cityJobs(d, s, i)).toBe(0);
    const grid = regionGrid(d, s);
    expect(grid.res.reduce((a, b) => a + b, 0)).toBeCloseTo(R, 3);
    expect(grid.jobs.reduce((a, b) => a + b, 0)).toBeCloseTo(J, 3);
    // The neighbor and the gateway change nothing: the same attractors, the same grid demand.
    expect(densityAttractors(d, s)).toEqual(densityAttractors(plain, sPlain));
    const bare = regionGrid(plain, sPlain);
    expect(grid.res.reduce((a, b) => a + b, 0)).toBeCloseTo(bare.res.reduce((a, b) => a + b, 0), 3);
    expect(grid.jobs.reduce((a, b) => a + b, 0)).toBeCloseTo(bare.jobs.reduce((a, b) => a + b, 0), 3);
  });

  it('keeps the city and a band around it, and no node beyond', () => {
    const grid = regionGrid(d, s);
    const maxX = Math.max(...grid.g.x);
    expect(maxX).toBeGreaterThan(LIMIT); // lines may leave the limits
    for (let i = 0; i < grid.g.n; i++) expect(toCity(d, grid.g.x[i], grid.g.y[i]), `node ${i}`).toBeLessThanOrEqual(BAND + 1);
    expect(maxX).toBeLessThan(3600); // the neighbor starts there
  });

  it('no generator goes beyond the band, or toward the neighbor or the gateway', () => {
    for (const gen of GENERATORS) {
      const net = planNetwork(d, s, params((q) => { q.network.budgetKm = 60; q.network.topology = 1; }), gen);
      expect(net.segs.length, gen).toBeGreaterThan(0);
      for (let j = 0; j < net.segs.length; j += 2)
        expect(toCity(d, net.segs[j], net.segs[j + 1]), `${gen} line`).toBeLessThanOrEqual(BAND + 1);
      for (let j = 0; j < net.stops.length; j += 2)
        expect(toCity(d, net.stops[j], net.stops[j + 1]), `${gen} stop`).toBeLessThanOrEqual(BAND + 1);
      for (const a of net.inputs) expect(toCity(d, a.x, a.y), `${gen} input`).toBeLessThanOrEqual(BAND + 1);
    }
    const dens = slimeMold(d, s, 3, 'density', 1);
    for (let j = 0; j < dens.segs.length; j += 2) expect(toCity(d, dens.segs[j], dens.segs[j + 1])).toBeLessThanOrEqual(BAND + 1);
  });

  it('the network is the same with or without the neighbor and the gateways', () => {
    for (const gen of GENERATORS) {
      const p = params((q) => { q.network.budgetKm = 30; });
      const a = planNetwork(d, s, p, gen), b = planNetwork(plain, sPlain, p, gen);
      expect(a.metrics.km, gen).toBeCloseTo(b.metrics.km, 6);
      expect(a.segs.length, gen).toBe(b.segs.length);
    }
  });

  it('ignores a saved \'regional\' setting without error, and keys networks without it', () => {
    const saved = params();
    expect(() => assignInPlace(saved, { ...params(), network: { ...params().network, regional: 1 } } as never)).not.toThrow();
    const a = params(), b = params();
    (b.network as unknown as Record<string, unknown>).regional = 0.9;
    for (const g of GENERATORS) expect(settingsKey(g, a.network)).toBe(settingsKey(g, b.network));
    const net = planNetwork(d, s, b, 'slime');
    expect(net.segs.length).toBeGreaterThan(0);
  });
});

describe('transport: lines may cross outside land when that is the better path (issue #75)', () => {
  // A 3 km town whose city is U-shaped: an inlet of outside land (columns 12-17, rows 0-23)
  // splits it, 600 m wide, so the two halves meet only along the south edge. Two centers face
  // each other across the inlet: the short way is across it, the city-only way is a long detour.
  const d = town(30);
  d.walk = undefined;
  const nx = 30;
  const inlet = (c: number, r: number) => c >= 12 && c <= 17 && r <= 23;
  for (let i = 0; i < d.n; i++)
    if (inlet(i % nx, Math.floor(i / nx))) { d.fields.city[i] = 0; d.fields.pop0[i] = 0; d.fields.jobs0[i] = 0; }
  const s = snapshot(runSimulation(d, params()));
  const mk = (tier: ChosenCenter['tier'], x: number, y: number, k: number): ChosenCenter =>
    ({ id: `t${k}`, index: k, name: `T${k}`, tier, x, y, duPerAcre: 10, duPerAcreBefore: 5 });
  s.centers = [mk('core', 950, 1000, 0), mk('town', 2050, 1000, 1)];
  const inInlet = (x: number, y: number) => x > 1250 && x < 1750 && y < 2300;
  const crosses = (segs: number[]) => {
    for (let j = 0; j < segs.length; j += 2) if (inInlet(segs[j], segs[j + 1])) return true;
    return false;
  };

  it('the grid has nodes over the inlet, which the city alone does not', () => {
    const grid = regionGrid(d, s);
    expect([...grid.g.x].some((x, i) => inInlet(x, grid.g.y[i]))).toBe(true);
  });

  it('every generator takes the short way across it', () => {
    for (const gen of GENERATORS) {
      const net = planNetwork(d, s, params((q) => { q.network.budgetKm = 20; q.network.topology = 0; }), gen);
      expect(crosses(net.segs), gen).toBe(true);
      expect(net.metrics.connected, gen).toBe(1);
      // The ride between the two centers is far shorter than the way around by the south edge.
      expect(net.metrics.travelMin, gen).toBeLessThan(25);
    }
  });
});

/** Open, flat country with nobody in it yet: room for a city to grow. */
function openCountry(size: number) {
  const d = town(size);
  const f = d.fields;
  for (let i = 0; i < d.n; i++) {
    f.pop0[i] = f.jobs0[i] = f.flood_fw[i] = f.flood_100[i] = f.tpi[i] = 0;
    f.d_flood_min[i] = f.d_stream_min[i] = 5000;
    f.d_flood_max[i] = f.d_stream_max[i] = 5100;
    f.elev[i] = 1600;
  }
  return d;
}

describe('transport: growth plan (issue #93)', () => {
  // A grown city has only its seeds as centers; the network must still serve the grown area.
  const grown = (model: 'aggregation' | 'annealing' | 'gravity', over: (p: Params) => void = () => {}) => {
    const d = openCountry(80);
    const p = params((q) => { q.plan = 'growth'; q.targetResidents = 50000; q.growth.model = model; over(q); });
    return { d, p, s: snapshot(runSimulation(d, p)) };
  };
  const key = (n: { segs: number[]; stops: number[] }) => `${n.segs.length}|${n.segs.slice(0, 40).map(Math.round).join(',')}|${n.stops.length}`;

  for (const model of ['aggregation', 'annealing', 'gravity'] as const) {
    it(`serves the grown area and answers the network settings (${model})`, () => {
      const { d, p, s } = grown(model);
      let residents = 0;
      for (let i = 0; i < d.n; i++) residents += cityResidents(d, s, i);
      expect(residents).toBeGreaterThan(0);
      // The seeded models have only their seeds as centers; the grown area's densest spots join them.
      if (model !== 'annealing') expect(networkCenters(d, s).length).toBeGreaterThan(s.centers.length);
      else expect(networkCenters(d, s).length).toBeGreaterThanOrEqual(s.centers.length);
      const base = (g: Generator, over: (q: Params) => void = () => {}) => {
        const q = structuredClone(p);
        over(q);
        return planNetwork(d, s, q, g);
      };
      for (const g of GENERATORS) {
        const net = base(g);
        expect(net.metrics.km, g).toBeGreaterThan(5);
        expect(net.metrics.coverage, g).toBeGreaterThan(0.25);
      }
      expect(key(base('slime')), 'slime proximity').not.toBe(key(base('slime', (q) => { q.network.proximity = 4; q.network.topology = 1; })));
      expect(key(base('ot')), 'ot od').not.toBe(key(base('ot', (q) => { q.network.od = 'distributed'; })));
      expect(key(base('ot')), 'ot topology').not.toBe(key(base('ot', (q) => { q.network.topology = 1; })));
      expect(key(base('fourstep')), 'fourstep budget').not.toBe(key(base('fourstep', (q) => { q.network.budgetKm = 8; })));
    }, 30_000); // grows a city and builds several networks: a correctness check, not a speed budget
  }
});

describe('transport: four-step budget on routed length (issue #94)', () => {
  it('spends the budget on the routed length, not the grid links', () => {
    const d = town();
    const s = snapshot(runSimulation(d, params()));
    const grid = regionGrid(d, s);
    // Stand-in for laying lines on streets: every segment becomes a dogleg 35% longer.
    const route = (l: { segs: number[]; load: number[]; inputs: never[] }) => {
      const segs: number[] = [];
      for (let j = 0; j < l.segs.length; j += 4) {
        const [x1, y1, x2, y2] = l.segs.slice(j, j + 4);
        const mx = (x1 + x2) / 2, my = (y1 + y2) / 2, len = Math.hypot(x2 - x1, y2 - y1) || 1;
        const k = Math.sqrt(1.35 ** 2 - 1) * 0.5;
        const bx = mx - ((y2 - y1) / len) * len * k, by = my + ((x2 - x1) / len) * len * k;
        segs.push(x1, y1, bx, by, bx, by, x2, y2);
      }
      return { ...l, segs, load: l.load.flatMap((v) => [v, v]) };
    };
    const plain = fourStep(grid, 2, 6);
    expect(km(plain.segs)).toBeGreaterThanOrEqual(6);
    const routed = fourStep(grid, 2, 6, 1, -1, route as never);
    expect(km(routed.segs)).toBeGreaterThan(6 * 0.9);
    expect(km(routed.segs)).toBeLessThan(6 * 1.1);
  });
});
