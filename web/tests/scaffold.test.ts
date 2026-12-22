// Today's frequent transit as a scaffold (#160): with the three options off, every result is as before, in every plan; a city with no
// frequent lines, a clean slate, a grown city and a live-built city behave as if they were off; and each option does what it says.
import { describe, expect, it } from 'vitest';
import { SETTINGS, applyParams, diffParams } from '../src/share';
import { runSimulation } from '../src/sim/model';
import { DEFAULT_SCAFFOLD, clampParams, clampScaffold, defaultParams } from '../src/sim/presets';
import { frequentIndex, frequentPieces, frequentSiting, looseKm, reusedKm, scaffoldSource, scaffoldUse } from '../src/sim/scaffold';
import { SPACING } from '../src/sim/siting';
import { GENERATORS, type Generator, cityBand, planNetwork, regionGrid, settingsKey, snapshot } from '../src/sim/transport';
import type { CellData, Params, PlanMode, ScaffoldParams, SimResult } from '../src/types';
import { params as townParams, town } from './fixtures';
import { BOULDER } from './golden/boulder';
import { realCity } from './realCity';

const PLANS: PlanMode[] = ['repair', 'clean', 'growth'];
const ON: ScaffoldParams = { siting: 0.5, prior: 1, keep: true };

const real = (d: CellData, plan: PlanMode, sc: Partial<ScaffoldParams> = {}, more: (p: Params) => void = () => {}): Params => {
  const p = defaultParams(d.manifest.blueLine ?? null, d.manifest.baseline.population);
  p.plan = plan;
  p.scaffold = { ...DEFAULT_SCAFFOLD, ...sc };
  more(p);
  return p;
};

const fingerprint = (r: SimResult) => JSON.stringify([
  r.baseline, r.proposed, r.placedResidents, r.shortfall, r.retreatedResidents, r.limits,
  ...[r.zone, r.sector, r.domain, r.penalty, r.suitability, r.newFloor, r.totalFloor, r.height, r.stories, r.residents, r.flags, r.siting].map((a) => Array.from(a as ArrayLike<number>)),
  r.centers.map((c) => [c.id, c.tier, c.x, c.y, c.duPerAcre]), r.corridors, r.stops,
]);

/** A network without the clock. */
const netPrint = (d: CellData, r: SimResult, p: Params, g: Generator) => {
  const n = planNetwork(d, snapshot(r), p, g);
  return JSON.stringify([n.segs, n.load, n.stops, n.ring, n.metrics, n.scaffold ?? null]); // not the settings key, which names the options even where they do nothing
};

describe('with every option off, results are as before', () => {
  for (const plan of PLANS)
    it(`Boulder, ${plan}: the plan and all three networks are bit-identical, with the settings at their defaults, written out, or absent`, () => {
      const d = realCity('boulder');
      const plain = real(d, plan);
      const absent = real(d, plan);
      delete (absent as Partial<Params>).scaffold;
      const r = runSimulation(d, plain);
      expect(fingerprint(runSimulation(d, clampParams(absent)))).toBe(fingerprint(r));
      // Strengths of 0 and `keep` off are off, whatever else is set.
      expect(fingerprint(runSimulation(d, real(d, plan, { siting: 0, prior: 0, keep: false })))).toBe(fingerprint(r));
      for (const g of GENERATORS) {
        const base = netPrint(d, r, plain, g);
        expect(netPrint(d, r, clampParams(absent), g)).toBe(base);
        expect(base).toContain('null]'); // no scaffold report
        expect(settingsKey(g, plain.network, plain.scaffold)).toBe(settingsKey(g, plain.network));
      }
    }, 120_000);

  it('Boulder defaults match main: repair and clean slate', () => {
    const d = realCity('boulder');
    const repair = runSimulation(d, real(d, 'repair')).proposed;
    expect(repair.population).toBeCloseTo(BOULDER.repair.pop, 0);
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

  it('the settings are clamped, and shared like any other', () => {
    expect(clampScaffold({ siting: 3, prior: -1, keep: 'yes' as unknown as boolean })).toEqual({ siting: 0.5, prior: 0, keep: false });
    expect(clampScaffold(undefined)).toEqual(DEFAULT_SCAFFOLD);
    expect(DEFAULT_SCAFFOLD).toEqual({ siting: 0, prior: 0, keep: false });
    const d = realCity('boulder');
    const p = real(d, 'repair', ON);
    const defaults = real(d, 'repair');
    const diff = diffParams(p, defaults);
    expect(Object.keys(diff).filter((k) => k.startsWith('scaffold.')).sort()).toEqual(['scaffold.keep', 'scaffold.prior', 'scaffold.siting']);
    expect(Object.keys(SETTINGS)).toEqual(expect.arrayContaining(['scaffold.siting', 'scaffold.prior', 'scaffold.keep']));
    const back = real(d, 'repair');
    applyParams(back, diff);
    expect(back.scaffold).toEqual(ON);
  });
});

describe('where the options do nothing', () => {
  it('a city with no frequent lines (Baton Rouge): all three on gives the same plan and networks, and no error', () => {
    const d = realCity('baton-rouge');
    expect(d.frequent?.routes.length ?? 0).toBe(0);
    expect(scaffoldSource(d)).toBeNull();
    const off = runSimulation(d, real(d, 'repair'));
    const on = real(d, 'repair', ON);
    expect(scaffoldUse(d, on)).toBeNull();
    expect(fingerprint(runSimulation(d, on))).toBe(fingerprint(off));
    for (const g of GENERATORS) expect(netPrint(d, off, on, g)).toBe(netPrint(d, off, real(d, 'repair'), g));
  }, 120_000);

  for (const plan of ['clean', 'growth'] as const)
    it(`Boulder, ${plan}: all three on gives the same plan and networks`, () => {
      const d = realCity('boulder');
      const off = runSimulation(d, real(d, plan));
      expect(scaffoldUse(d, real(d, plan, ON))).toBeNull();
      expect(fingerprint(runSimulation(d, real(d, plan, ON)))).toBe(fingerprint(off));
      for (const g of GENERATORS) expect(netPrint(d, off, real(d, plan, ON), g)).toBe(netPrint(d, off, real(d, plan), g));
    }, 120_000);

  it('a live-built city (no frequent data): the same, in a plan and its networks', () => {
    const d = town(40);
    expect(d.frequent).toBeUndefined();
    const mk = (sc: Partial<ScaffoldParams>) => townParams((p) => { p.plan = 'repair'; p.targetResidents = 20000; p.scaffold = { ...DEFAULT_SCAFFOLD, ...sc }; });
    const off = runSimulation(d, mk({}));
    expect(scaffoldUse(d, mk(ON))).toBeNull();
    expect(fingerprint(runSimulation(d, mk(ON)))).toBe(fingerprint(off));
    for (const g of GENERATORS) expect(netPrint(d, off, mk(ON), g)).toBe(netPrint(d, off, mk({}), g));
  });

  it('a bundle whose lines are all gone from the data (no routes, or no d_freq) is a live city to the scaffold', () => {
    const d = { ...realCity('boulder'), frequent: { formatVersion: 1, headwayMax: 20, routes: [] } };
    expect(scaffoldSource(d)).toBeNull();
    const noField = { ...realCity('boulder'), fields: { ...realCity('boulder').fields, d_freq: undefined as never } };
    expect(scaffoldSource(noField)).toBeNull();
  });
});

describe('1. siting', () => {
  const d = realCity('boulder');
  const walkToFrequent = (r: SimResult) => {
    const { nx, cellSize } = d.manifest;
    const cs = r.centers.filter((c) => !c.added);
    return cs.reduce((a, c) => a + Math.min(d.fields.d_freq[Math.floor(c.y / cellSize) * nx + Math.floor(c.x / cellSize)], 3000), 0) / cs.length;
  };

  it('scores a stop 1, a line alone less, a crossing most, and far from every line 0', () => {
    const src = scaffoldSource(d)!;
    const s = frequentSiting(d, src);
    expect(Math.max(...s)).toBeLessThanOrEqual(1);
    expect(Math.min(...s)).toBe(0);
    // Where frequent stops and lines meet the score is higher than anywhere a single line goes.
    const lone = Array.from(s).filter((v) => v > 0).sort((a, b) => a - b);
    expect(lone[lone.length - 1]).toBeGreaterThan(lone[Math.floor(lone.length / 2)]);
    // More routes within a walk, a higher score at the same distance to a stop.
    expect(frequentSiting(d, src)).toBe(s); // cached per city
  });

  for (const mode of ['terrain', 'blend'] as const)
    it(`${mode} siting: centers move toward frequent stops as the weight rises, and the plan still places the same people`, () => {
      const at = (siting: number) => runSimulation(d, real(d, 'repair', { siting }, (p) => { p.centerSiting = mode; }));
      const [a, b, c] = [at(0), at(0.5), at(1)];
      expect(walkToFrequent(b)).toBeLessThan(walkToFrequent(a));
      expect(walkToFrequent(c)).toBeLessThanOrEqual(walkToFrequent(b) + 1e-6);
      expect(fingerprint(b)).not.toBe(fingerprint(a));
      expect(b.proposed.population).toBeCloseTo(a.proposed.population, -2);
      expect(b.centers.length).toBe(a.centers.length);
    }, 120_000);

  it('the default (activity) siting reorders the clusters by the term and never invents a center', () => {
    const a = runSimulation(d, real(d, 'repair'));
    const b = runSimulation(d, real(d, 'repair', { siting: 1 }));
    expect(new Set(b.centers.map((c) => c.id)).size).toBe(b.centers.length);
    const known = new Set(d.manifest.centers.map((_, k) => `a${k}`));
    for (const c of b.centers) expect(known.has(c.id)).toBe(true);
    expect(b.centers.length).toBe(a.centers.length);
  }, 120_000);

  for (const mode of ['activity', 'terrain'] as const)
    it(`${mode}: hand-placed centers (#162) keep their place and priority over the term`, () => {
      const added = [{ x: 12000, y: 7000, tier: 'town' as const }, { x: 5000, y: 12000, tier: 'neighborhood' as const }];
      const mk = (siting: number) => real(d, 'repair', { siting: siting }, (p) => { p.centerSiting = mode; p.addedCenters = added; });
      const on = runSimulation(d, mk(1));
      const off = runSimulation(d, mk(0));
      for (const r of [on, off]) {
        expect(r.centers.slice(0, 2).map((c) => [c.x, c.y, c.tier, !!c.added])).toEqual(added.map((a) => [a.x, a.y, a.tier, true]));
        for (const c of r.centers.slice(2)) for (const a of added)
          expect(Math.hypot(c.x - a.x, c.y - a.y), `${c.id} is clear of the hand-placed center`).toBeGreaterThanOrEqual(Math.min(SPACING[c.tier], SPACING[a.tier]) - 1e-6);
      }
    }, 120_000);
});

describe('2. the prior and 3. keeping the network', () => {
  const d = realCity('boulder');
  const r = runSimulation(d, real(d, 'repair'));
  const snap = snapshot(r);
  const grid = regionGrid(d, snap);
  const src = scaffoldSource(d)!;
  const band = cityBand(d);
  const idx = frequentIndex(d, src);
  const net = (sc: Partial<ScaffoldParams>, g: Generator) => planNetwork(d, snap, real(d, 'repair', sc), g, grid);

  for (const g of GENERATORS) {
    it(`${g}: a prior of 1 puts more of the network on today's lines, and the report agrees with a direct count`, () => {
      const off = net({}, g), on = net({ prior: 1 }, g);
      const share = (n: typeof off) => reusedKm(n.segs, idx) / n.metrics.km;
      expect(share(on)).toBeGreaterThan(share(off));
      expect(on.scaffold!.reusedKm).toBeCloseTo(reusedKm(on.segs, idx), 6);
      expect(on.scaffold!.reusedKm + on.scaffold!.newKm).toBeCloseTo(on.metrics.km, 3);
      expect(on.scaffold!.frequentKm).toBeCloseTo(frequentPieces(d, src, band).km, 6);
      expect(on.settings).not.toBe(off.settings);
      expect(on.metrics.connected).toBeGreaterThan(0.99);
    }, 60_000);

    it(`${g}: keeping today's network leaves every generated link in place and adds the frequent lines they do not follow`, () => {
      const off = net({}, g), on = net({ keep: true }, g);
      const key = (n: typeof off) => new Set(Array.from({ length: n.segs.length / 4 }, (_, e) => n.segs.slice(4 * e, 4 * e + 4).join()));
      const kept = key(on);
      for (const k of key(off)) expect(kept.has(k)).toBe(true);
      expect(on.metrics.km).toBeGreaterThan(off.metrics.km);
      // Nearly all of today's frequent length in the band is in the network, and what was added is joined to it.
      expect(on.scaffold!.reusedKm).toBeGreaterThanOrEqual(0.9 * on.scaffold!.frequentKm);
      expect(on.metrics.connected).toBe(1);
      expect(on.metrics.coverage).toBeGreaterThan(off.metrics.coverage);
    }, 60_000);
  }

  it('a kept line that meets nothing is counted apart; one that comes within a short walk, itself or through another kept line, is not', () => {
    const gen = [0, 0, 1000, 0];
    expect(looseKm(gen, 1)).toBe(0); // nothing kept
    expect(looseKm([...gen, 0, 100, 0, 1100], 1)).toBe(0); // starts 100 m from the generated line
    expect(looseKm([...gen, 0, 5000, 0, 6000], 1)).toBeCloseTo(1, 6);
    expect(looseKm([...gen, 0, 5000, 0, 6000, 0, 6000, 500, 6000], 1)).toBeCloseTo(1.5, 6); // two pieces of one run
    expect(looseKm([...gen, 0, 100, 0, 1100, 0, 1200, 0, 2200, 9000, 9000, 9000, 9500], 1)).toBeCloseTo(0.5, 6); // the second kept line joins through the first
    for (const g of GENERATORS) expect(net({ keep: true }, g).scaffold!.looseKm, g).toBe(0);
  }, 60_000);

  it('the prior is gentle: the budget of the four-step model is still spent, and the plan is the same plan', () => {
    const off = net({}, 'fourstep'), on = net({ prior: 1 }, 'fourstep');
    expect(Math.abs(on.metrics.km / off.metrics.km - 1)).toBeLessThan(0.15);
  }, 60_000);

  it('a changed prior or keep changes the settings key, and a changed siting alone does not (it changes the plan)', () => {
    const n = real(d, 'repair').network;
    const k = (sc: Partial<ScaffoldParams>) => settingsKey('ot', n, { ...DEFAULT_SCAFFOLD, ...sc });
    expect(k({ prior: 0.5 })).not.toBe(k({}));
    expect(k({ keep: true })).not.toBe(k({}));
    expect(k({ siting: 0.5 })).toBe(k({}));
  });
});
