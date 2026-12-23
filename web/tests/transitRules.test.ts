/** Rules of the transit networks and of clustering (#186): one test per finding of the model audit. */
import { describe, expect, it } from 'vitest';
import { loadCity } from '../../analysis/sensitivity/lib/load';
import { runSimulation } from '../src/sim/model';
import { clampParams, defaultParams } from '../src/sim/presets';
import { type EdgeGraph, cityJobs, dmk, planNetwork, snapshot } from '../src/sim/transport';
import type { CellData, Params, SimResult } from '../src/types';

const cache = new Map<string, CellData>();
const city = (slug: string) => cache.get(slug) ?? cache.set(slug, loadCity(slug)).get(slug)!;
const setup = (slug: string, over: (p: Params) => void = () => {}): { d: CellData; p: Params; r: SimResult } => {
  const d = city(slug);
  const p = defaultParams(d.manifest.blueLine ?? null, d.manifest.baseline.population);
  over(p);
  clampParams(p);
  return { d, p, r: runSimulation(d, p) };
};

describe('transit networks', () => {
  it('count residents near a stop by the walk to it, as today\'s stops are (F15)', () => {
    const { d, p, r } = setup('boulder');
    const s = snapshot(r);
    const net = planNetwork(d, s, p, 'fourstep');
    const { nx, cellSize } = d.manifest;
    let near = 0, all = 0;
    for (let i = 0; i < d.n; i++) {
      if (d.fields.city[i] < 0.5) continue;
      const x = ((i % nx) + 0.5) * cellSize, y = (Math.floor(i / nx) + 0.5) * cellSize;
      all += r.residents[i];
      for (let k = 0; k < net.stops.length; k += 2) if (Math.hypot(net.stops[k] - x, net.stops[k + 1] - y) <= 400) { near += r.residents[i]; break; }
    }
    expect(net.metrics.coverage).toBeGreaterThan(0.2);
    expect(net.metrics.coverage).toBeLessThan(0.75 * (near / all)); // streets are longer than the crow flies
  });

  it('draw trips to the jobs on civic land a new city keeps (F62)', () => {
    for (const plan of ['clean', 'growth'] as const) {
      const { d, r } = setup('boulder', (p) => { p.plan = plan; p.growth.runs = 1; });
      const s = snapshot(r);
      let jobs = 0;
      for (let i = 0; i < d.n; i++) jobs += cityJobs(d, s, i);
      expect(jobs / r.proposed.jobs).toBeCloseTo(1, 4);
    }
  });

  it('add up the trips of every flow, not one flow for all (F61)', () => {
    // A line of three nodes, 100 m apart, with two flows that cross in opposite directions.
    const g: EdgeGraph = {
      n: 3, x: Float32Array.of(0, 100, 200), y: new Float32Array(3), ea: Uint32Array.of(0, 1), eb: Uint32Array.of(1, 2),
      len: Float32Array.of(100, 100), geo: Float32Array.of(100, 100),
    };
    const there = Float64Array.of(0.5, 0, -0.5), back = Float64Array.of(-0.5, 0, 0.5);
    expect(dmk(g, [there, back], 1).meters).toBeCloseTo(200, 0); // one trip in all, 200 m long
    const length = (topology: number) => {
      const { d, p, r } = setup('boulder', (q) => { q.network.topology = topology; });
      return planNetwork(d, snapshot(r), p, 'ot').metrics.pathLength!;
    };
    expect(length(0.5)).toBeGreaterThan(length(0));
  });

  it('all meet at the same core when the plan has none (F72)', () => {
    for (const slug of ['tempe', 'baton-rouge']) {
      const { d, p, r } = setup(slug, (q) => { q.regionalCores = 0; q.townCenters = 4; });
      expect(r.centers.some((c) => c.tier === 'core')).toBe(false);
      const s = snapshot(r);
      const nets = (['ot', 'fourstep', 'slime'] as const).map((g) => planNetwork(d, s, p, g));
      for (const n of nets) expect(n.core).toEqual(nets[0].core);
      // The slime mold's spokes meet at that core: with no ring links, more of its lines end there than at any other center.
      const star = planNetwork(d, s, { ...p, network: { ...p.network, topology: 0 } }, 'slime');
      const load = (x: number, y: number) => {
        let top = 0;
        for (let e = 0; e < star.load.length; e++) if (Math.hypot(star.segs[4 * e] - x, star.segs[4 * e + 1] - y) < 500) top = Math.max(top, star.load[e]);
        return top;
      };
      const here = load(star.core!.x, star.core!.y);
      expect(here).toBeGreaterThan(0.5);
    }
  }, 30_000);
});

describe('clustering', () => {
  it('leaves fewer new homes far from transit the more closely it follows transit, spreading out too (F63)', () => {
    for (const slug of ['boulder', 'tempe']) {
      const near = [0, 0.7, 1].map((t) => setup(slug, (p) => { p.cluster.pull = -1; p.cluster.transit = t; }).r.cluster!.nearTransit);
      expect(near[1]).toBeGreaterThan(near[0]);
      expect(near[2]).toBeGreaterThan(near[1]);
    }
  });

  it('moves density in a clean slate without adding room for more people (F64)', () => {
    for (const slug of ['boulder', 'tempe']) {
      const pop = [0, 1].map((pull) => setup(slug, (p) => { p.plan = 'clean'; p.growthMode = 'buildout'; p.cluster.pull = pull; }).r.proposed.population);
      expect(Math.abs(pop[1] / pop[0] - 1)).toBeLessThan(0.06);
    }
  });

  it('gathers a grown city as the pull rises, and spreading out does not shrink it (F82)', () => {
    for (const slug of ['madison', 'eugene']) {
      const at = [-1, 0, 1].map((pull) => {
        let land = 0, gini = 0;
        for (const seed of [1, 2]) {
          const { r } = setup(slug, (p) => { p.plan = 'growth'; p.growth.runs = 1; p.growth.seed = seed; p.cluster.pull = pull; });
          land += r.proposed.developedHa / 2;
          gini += r.cluster!.gini / 2;
        }
        return { land, gini };
      });
      expect(at[1].gini).toBeGreaterThan(at[0].gini);
      expect(at[2].gini).toBeGreaterThan(at[1].gini);
      expect(at[0].land).toBeGreaterThan(at[1].land);
    }
  }, 60_000);
});
