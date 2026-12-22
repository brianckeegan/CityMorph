// The clustering overlay (#163): a pull of 0 changes nothing in any plan, moving the pull from -1 to +1 moves the nodes and
// the concentration of the new floor the expected way, and following transit puts more of the new homes near it.
import { describe, expect, it } from 'vitest';
import { applyParams, cleanParams, diffParams } from '../src/share';
import { runSimulation } from '../src/sim/model';
import { clusterStats } from '../src/sim/overlays/cluster';
import { CLUSTER_RANGE, DEFAULT_CLUSTER, clampCluster, clampParams, defaultParams } from '../src/sim/presets';
import { plannedSource, routeKernel, routeNet, todaySource, transitAnchor } from '../src/sim/transitAnchor';
import type { CellData, ClusterParams, Params, PlanMode, SimResult } from '../src/types';
import { clusterNote, pullLabel } from '../src/ui/clusterOverlay';
import { fmt } from '../src/ui/dom';
import { params as townParams, town } from './fixtures';
import { BOULDER } from './golden/boulder';
import { realCity } from './realCity';

const PLANS: PlanMode[] = ['repair', 'clean', 'growth'];

const real = (d: CellData, plan: PlanMode, cl: Partial<ClusterParams> = {}): Params => {
  const p = defaultParams(d.manifest.blueLine ?? null, d.manifest.baseline.population);
  p.plan = plan;
  p.cluster = { ...DEFAULT_CLUSTER, ...cl };
  return p;
};
const synth = (plan: PlanMode, cl: Partial<ClusterParams> = {}): Params => townParams((p) => {
  p.plan = plan;
  p.targetResidents = plan === 'repair' ? 20000 : 6000;
  p.cluster = { ...DEFAULT_CLUSTER, ...cl };
});

/** Everything a run returns that depends on the model (not the clock), without the overlay's own report. */
const fingerprint = (r: SimResult) => JSON.stringify([
  r.baseline, r.proposed, r.placedResidents, r.shortfall, r.retreatedResidents, r.limits,
  ...[r.zone, r.sector, r.domain, r.penalty, r.suitability, r.newFloor, r.totalFloor, r.height, r.stories, r.residents, r.flags].map((a) => Array.from(a as ArrayLike<number>)),
  r.centers.map((c) => [c.id, c.tier, c.x, c.y, c.duPerAcre]), r.corridors, r.stops,
]);

describe('with a pull of 0, results are as before, in every plan', () => {
  for (const slug of ['boulder', 'tempe', 'madison']) for (const plan of PLANS)
    it(`${slug}, ${plan}: bit-identical whatever the other two settings, and with no cluster settings at all`, () => {
      const d = realCity(slug);
      const plain = runSimulation(d, real(d, plan));
      const set = runSimulation(d, real(d, plan, { pull: 0, transit: 0, reach: 200 }));
      const set2 = runSimulation(d, real(d, plan, { pull: 0, transit: 1, reach: 2000 }));
      const old = real(d, plan);
      delete (old as Partial<Params>).cluster;
      const none = runSimulation(d, clampParams(old));
      expect(fingerprint(set)).toBe(fingerprint(plain));
      expect(fingerprint(set2)).toBe(fingerprint(plain));
      expect(fingerprint(none)).toBe(fingerprint(plain));
    }, 60_000);

  for (const plan of PLANS)
    it(`the synthetic town, ${plan}: the same, and a pull of 1 does change the plan`, () => {
      const d = town(40);
      const plain = runSimulation(d, synth(plan));
      expect(fingerprint(runSimulation(d, synth(plan, { transit: 0.2, reach: 400 })))).toBe(fingerprint(plain));
      expect(fingerprint(runSimulation(d, synth(plan, { pull: 1 })))).not.toBe(fingerprint(plain));
    });

  it('Boulder defaults match main: repair, clean slate (the growth plan is averaged in the app)', () => {
    const d = realCity('boulder');
    const repair = runSimulation(d, real(d, 'repair')).proposed;
    expect(repair.homes).toBeCloseTo(BOULDER.repair.homes, 0);
    expect(repair.developedHa).toBeCloseTo(BOULDER.repair.devHa, 0);
    expect(repair.greenHa).toBeCloseTo(BOULDER.repair.greenHa, 0);
    expect(repair.jobs).toBeCloseTo(BOULDER.repair.jobs, 0);
    const clean = runSimulation(d, real(d, 'clean')).proposed;
    expect(clean.homes).toBeCloseTo(BOULDER.clean.homes, 0);
    expect(clean.developedHa).toBeCloseTo(BOULDER.clean.devHa, 0);
    expect(clean.greenHa).toBeCloseTo(BOULDER.clean.greenHa, 0);
    expect(clean.jobs).toBeCloseTo(BOULDER.clean.jobs, 0);
  });
});

describe('from spread out to clustered', () => {
  const at = (d: CellData, plan: PlanMode, pull: number, rest: Partial<ClusterParams> = {}, make = real) => runSimulation(d, make(d, plan, { pull, ...rest }));
  const synthPlan = (_d: CellData, plan: PlanMode, cl: Partial<ClusterParams> = {}) => synth(plan, cl);

  for (const plan of PLANS) {
    it(`${plan}, synthetic town: the nodes merge and the new floor concentrates as the pull goes from -1 to +1`, () => {
      const d = town(40);
      const lo = at(d, plan, -1, {}, synthPlan).cluster!, hi = at(d, plan, 1, {}, synthPlan).cluster!;
      expect(hi.gini).toBeGreaterThan(lo.gini);
      if (plan === 'clean') expect(hi.nodes).toBeLessThanOrEqual(lo.nodes);
      else expect(hi.nodes).toBeLessThan(lo.nodes);
    });

    it(`${plan}, Boulder: fewer, bigger nodes and a more concentrated new floor at +1 than at -1; every resident still placed`, () => {
      const d = realCity('boulder');
      const lo = at(d, plan, -1), mid = at(d, plan, 0), hi = at(d, plan, 1);
      expect(hi.cluster!.nodes).toBeLessThan(lo.cluster!.nodes);
      expect(hi.cluster!.gini).toBeGreaterThan(lo.cluster!.gini);
      expect(mid.cluster!.gini).toBeGreaterThan(lo.cluster!.gini);
      expect(hi.cluster!.gini).toBeGreaterThan(mid.cluster!.gini - 1e-9);
      // The overlay moves where floor goes, not how much: everyone is housed either way.
      for (const r of [lo, hi]) {
        expect(r.shortfall).toBe(mid.shortfall);
        expect(r.proposed.homes).toBeCloseTo(mid.proposed.homes, -1);
      }
      expect(fingerprint(lo)).not.toBe(fingerprint(hi));
    }, 60_000);
  }

  it('Boulder, repair: the largest node holds more of the new floor when clustered, and the footprint shrinks', () => {
    const d = realCity('boulder');
    const lo = at(d, 'repair', -1), hi = at(d, 'repair', 1);
    expect(hi.cluster!.largestShare).toBeGreaterThan(lo.cluster!.largestShare);
    const cells = (r: SimResult) => r.newFloor.reduce((a, v) => a + (v > 0 ? 1 : 0), 0);
    expect(cells(hi)).toBeLessThan(cells(lo));
  });

  it('Boulder, clean slate and growth: clustered builds on less land, spread out on more', () => {
    const d = realCity('boulder');
    for (const plan of ['clean', 'growth'] as const) {
      const lo = at(d, plan, -1), hi = at(d, plan, 1);
      expect(hi.proposed.developedHa).toBeLessThan(lo.proposed.developedHa);
    }
  });
});

describe('following transit', () => {
  it('Boulder, repair: at a pull of 1, more of the new homes are within a 5-minute walk of frequent transit at transit = 1 than at 0', () => {
    const d = realCity('boulder');
    const t0 = runSimulation(d, real(d, 'repair', { pull: 1, transit: 0 })).cluster!;
    const t1 = runSimulation(d, real(d, 'repair', { pull: 1, transit: 1 })).cluster!;
    expect(t0.basis).toBe('frequent');
    expect(t1.nearTransit).toBeGreaterThan(t0.nearTransit + 0.05);
    // Spreading out still prefers cells near a stop.
    const s0 = runSimulation(d, real(d, 'repair', { pull: -1, transit: 0 })).cluster!;
    const s1 = runSimulation(d, real(d, 'repair', { pull: -1, transit: 1 })).cluster!;
    expect(s1.nearTransit).toBeGreaterThan(s0.nearTransit);
  });

  it('Boulder, growth: along the corridors between the seeds at transit = 1', () => {
    const d = realCity('boulder');
    const t0 = runSimulation(d, real(d, 'growth', { pull: 1, transit: 0 })).cluster!;
    const t1 = runSimulation(d, real(d, 'growth', { pull: 1, transit: 1 })).cluster!;
    expect(t1.nearTransit).toBeGreaterThan(t0.nearTransit);
  });

  it('the synthetic town, repair: a bundle without frequent data falls back to its stops (d_bus)', () => {
    const d = town(40);
    const r = runSimulation(d, synth('repair', { pull: 1, transit: 1 })).cluster!;
    expect(r.basis).toBe('stops');
    expect(r.nearTransit).toBeGreaterThanOrEqual(runSimulation(d, synth('repair', { pull: 1, transit: 0 })).cluster!.nearTransit);
  });

  it('the pull does not cross the street grid in a straight line: the clustered nodes sit on routes, not between them', () => {
    const d = realCity('boulder');
    const src = todaySource(d);
    const anchor = transitAnchor(d, { reach: 800 }, src);
    const near = (r: SimResult) => {
      let on = 0, all = 0;
      for (let i = 0; i < d.n; i++) if (r.newFloor[i] > 0) { all += r.newFloor[i]; if (anchor[i] > 0.3) on += r.newFloor[i]; }
      return on / all;
    };
    const t0 = runSimulation(d, real(d, 'repair', { pull: 1, transit: 0 }));
    const t1 = runSimulation(d, real(d, 'repair', { pull: 1, transit: 1 }));
    expect(near(t1)).toBeGreaterThan(near(t0));
  });
});

describe('the transit anchor', () => {
  it('scores every cell 0 to 1, highest at a stop, falling with the walk', () => {
    const d = town(40);
    const a = transitAnchor(d, { reach: 800 });
    for (const v of a) { expect(v).toBeGreaterThanOrEqual(0); expect(v).toBeLessThanOrEqual(1); }
    const row = (r: number) => a[r * 40 + 20];
    expect(row(15)).toBeCloseTo(1, 5); // d_bus = 0 on row 15
    expect(row(16)).toBeLessThan(row(15));
    expect(row(20)).toBeLessThan(row(16));
    expect(row(39)).toBe(0);
    // A longer reach reaches farther.
    expect(transitAnchor(d, { reach: 1600 })[20 * 40 + 20]).toBeGreaterThan(row(20));
  });

  it('is built once per source and cached: today\u2019s source and its route network are the same objects on a second call', () => {
    const d = realCity('boulder');
    expect(todaySource(d)).toBe(todaySource(d));
    expect(routeNet(d, todaySource(d))).toBe(routeNet(d, todaySource(d)));
    const net = routeNet(d, todaySource(d));
    expect(routeKernel(net, 800)).toBe(routeKernel(net, 800));
  });

  it('on a frequent line, a node raises nodes further along the same line, not the ones across town', () => {
    const d = realCity('boulder');
    const src = todaySource(d);
    expect(src.basis).toBe('frequent');
    expect(src.lines.length).toBeGreaterThan(3);
    const net = routeNet(d, src);
    const k = routeKernel(net, 800);
    expect(net.x.length).toBeGreaterThan(100);
    // The kernel is symmetric, 1 at a node itself and positive along the line, and zero beyond 2.5 reach.
    const a = 0;
    const w = new Map<number, number>();
    for (let e = k.off[a]; e < k.off[a + 1]; e++) w.set(k.to[e], k.w[e]);
    expect(w.get(a)).toBe(1);
    expect(w.size).toBeGreaterThan(3);
    for (const [b, v] of w) {
      expect(v).toBeGreaterThan(Math.exp(-2.5) - 1e-6);
      let back = 0;
      for (let e = k.off[b]; e < k.off[b + 1]; e++) if (k.to[e] === a) back = k.w[e];
      expect(back).toBeCloseTo(v, 5);
    }
    expect(w.size).toBeLessThan(net.x.length / 3);
  });

  it('a planned source (corridors and stops) anchors the cells around them', () => {
    const d = town(40);
    const src = plannedSource([500, 500, 3500, 500], [500, 500, 3500, 500], undefined);
    const a = transitAnchor(d, { reach: 800 }, src);
    expect(a[5 * 40 + 5]).toBeGreaterThan(0.9); // at the first stop
    expect(a[5 * 40 + 20]).toBeGreaterThan(0.3); // on the line, between stops
    expect(a[30 * 40 + 20]).toBe(0);
  });
});

describe('the stats', () => {
  it('count nodes as 8-connected cells holding at least 0.3 of new floor, and give a Gini of 0 for an even plan', () => {
    const d = town(40);
    const n = d.n, cellArea = 100 * 100;
    const newFloor = new Float32Array(n);
    const homes = new Float32Array(n);
    // Two blocks of 2 x 2 cells, one apart, and a lone cell.
    for (const [c, r] of [[3, 3], [4, 3], [3, 4], [4, 4], [20, 20], [21, 21], [30, 5]]) newFloor[r * 40 + c] = cellArea;
    for (let i = 0; i < n; i++) homes[i] = newFloor[i] / 40;
    const s = clusterStats({ d, newFloor, homes, src: todaySource(d) });
    expect(s.nodes).toBe(3);
    expect(s.largestShare).toBeCloseTo(4 / 7, 5);
    expect(s.floor).toBeCloseTo(7 * cellArea, 3);
    // Even: every cell the same.
    newFloor.fill(cellArea);
    expect(clusterStats({ d, newFloor, homes, src: todaySource(d) }).gini).toBeCloseTo(0, 3);
    expect(clusterStats({ d, newFloor, homes, src: todaySource(d) }).nodes).toBe(1);
  });

  it('are reported with the pull at 0, and as zero floor for a plan that places none', () => {
    const d = town(40);
    const r = runSimulation(d, synth('repair'));
    expect(r.cluster!.floor).toBeGreaterThan(0);
    const none = runSimulation(d, townParams((p) => { p.targetResidents = 0; }));
    expect(none.cluster!.nodes).toBe(0);
    expect(clusterNote(none.cluster!)).toBe('No new floor to place.');
  });
});

describe('the settings', () => {
  it('clamp to their ranges, fill in what is missing, and default to a pull of 0', () => {
    expect(DEFAULT_CLUSTER.pull).toBe(0);
    expect(clampCluster({ pull: -4, transit: 3, reach: 5 })).toEqual({ pull: -1, transit: 1, reach: CLUSTER_RANGE.reach.min });
    expect(clampCluster(undefined)).toEqual(DEFAULT_CLUSTER);
    expect(clampCluster({ pull: NaN, reach: 1e9 })).toEqual({ pull: 0, transit: DEFAULT_CLUSTER.transit, reach: CLUSTER_RANGE.reach.max });
    const p = defaultParams(1700, 100_000);
    p.cluster = { pull: 9, transit: -1, reach: 800.5 };
    expect(clampParams(p).cluster.pull).toBe(1);
  });

  it('share through dotted keys, and only what differs from the defaults', () => {
    const base = defaultParams(1700, 105_000);
    expect(diffParams(base, defaultParams(1700, 105_000))).toEqual({});
    const p = defaultParams(1700, 105_000);
    p.cluster.pull = 0.6;
    p.cluster.reach = 1200;
    const diff = diffParams(p, base);
    expect(diff).toEqual({ 'cluster.pull': 0.6, 'cluster.reach': 1200 });
    const back = defaultParams(1700, 105_000);
    applyParams(back, cleanParams(diff, { targetMax: 1e6, targetMin: 0, width: 1e4, height: 1e4 }));
    expect(back.cluster).toEqual({ pull: 0.6, transit: DEFAULT_CLUSTER.transit, reach: 1200 });
  });

  it('read as words on the slider and the note', () => {
    expect(pullLabel(0)).toBe('As today');
    expect(pullLabel(-1)).toBe('Spread out 100%');
    expect(pullLabel(0.5)).toBe('Clustered 50%');
    const note = clusterNote({ nodes: 12, largestShare: 0.28, nearTransit: 0.67, basis: 'frequent', gini: 0.95, floor: 1e6 });
    expect(note).toContain('12 nodes');
    expect(note).toContain('28% of the new floor');
    expect(note).toContain('67% of new homes');
    expect(note).toContain(fmt.len(400));
  });
});
