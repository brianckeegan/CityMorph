import { describe, expect, it } from 'vitest';
import {
  addCenter, addedIndex, editGround, locked, moveCenter, removeCenter, restore, restoreCenter, setTier, snapshot,
} from '../src/sim/centerEdits';
import { chooseCenters } from '../src/sim/centers';
import { runSimulation } from '../src/sim/model';
import { runCleanSlate } from '../src/sim/cleanSlate';
import { clampParams, defaultParams } from '../src/sim/presets';
import { SPACING } from '../src/sim/siting';
import type { ChosenCenter, Params, PlanMode, SimResult } from '../src/types';
import { params, town } from './fixtures';
import { loadBundle } from './bundle';
import { realCity } from './realCity';

const pen = (d: ReturnType<typeof town>) => new Float32Array(d.n);

describe('centers placed by hand: chooseCenters (#162)', () => {
  it('gives the same centers with no edits, and with the settings of an older version that lacks them', () => {
    const d = town();
    const p = params((q) => { q.townCenters = 1; q.neighborhoodCenters = 1; });
    const a = chooseCenters(d, p, pen(d));
    const old = { ...p } as Partial<typeof p>;
    delete old.addedCenters;
    delete old.centerTiers;
    const b = chooseCenters(d, old as typeof p, pen(d));
    expect(b.centers).toEqual(a.centers);
    expect(Array.from(b.dist)).toEqual(Array.from(a.dist));
  });

  it('places added centers first, on top of the counts, with their own walking distances', () => {
    const d = town(60);
    const base = chooseCenters(d, params(), pen(d));
    const p = params((q) => { q.addedCenters = [{ x: 5050, y: 5050, tier: 'town' }]; });
    const plan = chooseCenters(d, p, pen(d));
    expect(plan.centers.length).toBe(base.centers.length + 1);
    expect(plan.centers[0]).toMatchObject({ id: 'm0', added: true, tier: 'town', index: 0, x: 5050, y: 5050 });
    plan.centers.forEach((c, k) => expect(c.index).toBe(k));
    // The walk to the added center is zero at its own cell and grows with distance.
    const n = d.n, own = 50 * 60 + 50;
    expect(plan.dist[own]).toBe(0);
    expect(plan.dist[own + 3]).toBeGreaterThan(0);
    expect(plan.dist.length).toBe(plan.centers.length * n);
  });

  it('keeps the computed centers in order, and applies a tier choice by id', () => {
    const d = town();
    const p = params((q) => { q.townCenters = 1; q.neighborhoodCenters = 0; q.centerTiers = { a1: 'neighborhood', a0: 'town' }; });
    const plan = chooseCenters(d, p, pen(d));
    expect(plan.centers.map((c) => [c.id, c.tier])).toEqual([['a0', 'town'], ['a1', 'neighborhood']]);
    // Without the choice the slots decide.
    const plain = chooseCenters(d, params((q) => { q.townCenters = 1; q.neighborhoodCenters = 0; }), pen(d));
    expect(plain.centers.map((c) => c.tier)).toEqual(['core', 'town']);
  });

  it('replaces a computed center within the spacing of an added one', () => {
    const d = town(60);
    const p = params((q) => { q.addedCenters = [{ x: 1650, y: 1650, tier: 'neighborhood' }]; }); // 141 m from Main St
    const plan = chooseCenters(d, p, pen(d));
    expect(plan.centers.map((c) => c.id)).not.toContain('a0');
    expect(plan.centers[0].id).toBe('m0');
    // A far one leaves it alone.
    const far = chooseCenters(d, params((q) => { q.addedCenters = [{ x: 5550, y: 5550, tier: 'neighborhood' }]; }), pen(d));
    expect(far.centers.map((c) => c.id)).toContain('a0');
  });

  it('keeps spacing when siting by terrain: no computed site within the spacing of an added center', () => {
    const d = town();
    const at = { x: 2250, y: 2250, tier: 'town' as const };
    const p = params((q) => { q.centerSiting = 'terrain'; q.regionalCores = 1; q.townCenters = 2; q.neighborhoodCenters = 3; q.addedCenters = [at]; });
    const plan = chooseCenters(d, p, pen(d));
    const none = chooseCenters(d, params((q) => { q.centerSiting = 'terrain'; q.regionalCores = 1; q.townCenters = 2; q.neighborhoodCenters = 3; }), pen(d));
    expect(plan.centers[0]).toMatchObject({ id: 'm0', added: true, tier: 'town' });
    expect(plan.centers.length).toBe(none.centers.length + 1);
    for (const c of plan.centers.slice(1)) expect(Math.hypot(c.x - at.x, c.y - at.y)).toBeGreaterThanOrEqual(SPACING.neighborhood);
    // Tier choices apply to sites by id.
    const site = none.centers[1];
    const retier = chooseCenters(d, params((q) => { q.centerSiting = 'terrain'; q.regionalCores = 1; q.townCenters = 2; q.neighborhoodCenters = 3; q.centerTiers = { [site.id]: 'core' }; }), pen(d));
    expect(retier.centers.find((c) => c.id === site.id)!.tier).toBe('core');
  });
});

describe('centers placed by hand: the clean slate (#162)', () => {
  const run = (over: (p: Params) => void) => runCleanSlate(town(60), params((p) => { p.plan = 'clean'; p.townCenters = 2; p.neighborhoodCenters = 3; over(p); }));

  it('adds a center, which the plan builds around and lists as m0', () => {
    const base = run(() => {});
    const r = run((p) => { p.addedCenters = [{ x: 2350, y: 2350, tier: 'neighborhood' }]; });
    const m = r.centers.find((c) => c.id === 'm0')!;
    expect(m).toBeTruthy();
    expect(m).toMatchObject({ added: true, tier: 'neighborhood' });
    expect(base.centers.some((c) => c.added)).toBe(false);
  });

  it('drops a lattice center by id, but never the civic core, and applies a tier choice', () => {
    const grown = (over: (p: Params) => void) => run((p) => { p.targetResidents = 150_000; over(p); }); // enough people for the first town
    const base = grown(() => {});
    const core = base.centers[0];
    expect(locked('clean', core)).toBe(true);
    const other = base.centers.find((c) => c.tier === 'neighborhood')!;
    const r = grown((p) => { p.excludedCenters = [core.id, other.id]; });
    expect(r.centers.some((c) => c.id === other.id)).toBe(false);
    expect(r.centers[0].id).toBe(core.id);
    const town2 = base.centers.find((c) => c.tier === 'town')!;
    const t = grown((p) => { p.centerTiers = { [town2.id]: 'neighborhood', [core.id]: 'neighborhood' }; });
    expect(t.centers.find((c) => c.id === town2.id)?.tier).not.toBe('town');
    expect(t.centers[0].tier).toBe('core');
  });
});

describe('the edits themselves (#162)', () => {
  const c = (id: string, tier: ChosenCenter['tier'] = 'town'): ChosenCenter =>
    ({ id, index: 0, name: id, tier, x: 100, y: 200, duPerAcre: 0, duPerAcreBefore: 0 });

  it('adds, moves, retiers and removes a hand-placed center', () => {
    const p = defaultParams(null);
    expect(addCenter(p, 10, 20, 'town')).toBe('m0');
    expect(addCenter(p, 30, 40, 'core')).toBe('m1');
    expect(moveCenter(p, c('m0'), 50, 60)).toBe('m0');
    expect(p.addedCenters[0]).toEqual({ x: 50, y: 60, tier: 'town' });
    setTier(p, c('m1'), 'neighborhood');
    expect(p.addedCenters[1].tier).toBe('neighborhood');
    removeCenter(p, c('m0'));
    expect(p.addedCenters).toEqual([{ x: 30, y: 40, tier: 'neighborhood' }]);
    expect(p.excludedCenters).toEqual([]);
    expect(addedIndex('m3')).toBe(3);
    expect(addedIndex('a3')).toBe(-1);
  });

  it('drops a computed center (which can come back), and moving one makes it hand-placed', () => {
    const p = defaultParams(null);
    removeCenter(p, c('a4'));
    expect(p.excludedCenters).toEqual(['a4']);
    restoreCenter(p, 'a4');
    expect(p.excludedCenters).toEqual([]);
    p.centerTiers = { a4: 'core' };
    const id = moveCenter(p, c('a4', 'core'), 500, 600);
    expect(id).toBe('m0');
    expect(p.excludedCenters).toEqual(['a4']);
    expect(p.centerTiers).toEqual({});
    expect(p.addedCenters).toEqual([{ x: 500, y: 600, tier: 'core' }]);
    removeCenter(p, c('a5'));
    restoreCenter(p, null);
    expect(p.excludedCenters).toEqual([]);
  });

  it('undoes whole edits from a snapshot, growth seeds included', () => {
    const p = defaultParams(null);
    p.growth.manual = [{ x: 1, y: 2, core: true }];
    const s = snapshot(p);
    addCenter(p, 1, 1, 'town');
    removeCenter(p, c('a1'));
    setTier(p, c('a2'), 'core');
    p.growth.manual = null;
    restore(p, s);
    expect(p.addedCenters).toEqual([]);
    expect(p.excludedCenters).toEqual([]);
    expect(p.centerTiers).toEqual({});
    expect(p.growth.manual).toEqual([{ x: 1, y: 2, core: true }]);
    // The snapshot is a copy: later edits do not change it.
    p.growth.manual![0].x = 99;
    expect(s.manual![0].x).toBe(1);
  });

  it('sanitizes settings from older or hand-edited sources', () => {
    const p = defaultParams(null);
    (p as unknown as Record<string, unknown>).addedCenters = [{ x: 1, y: 2, tier: 'town' }, { x: NaN, y: 1, tier: 'core' }, { x: 1, y: 1, tier: 'castle' }, null];
    (p as unknown as Record<string, unknown>).centerTiers = { a1: 'core', zz: 'town', a2: 'castle' };
    clampParams(p);
    expect(p.addedCenters).toEqual([{ x: 1, y: 2, tier: 'town' }]);
    expect(p.centerTiers).toEqual({ a1: 'core' });
    delete (p as unknown as Record<string, unknown>).addedCenters;
    delete (p as unknown as Record<string, unknown>).centerTiers;
    clampParams(p);
    expect(p.addedCenters).toEqual([]);
    expect(p.centerTiers).toEqual({});
  });

  it('offers ground to place centers on that excludes water-like and unbuildable cells', () => {
    const d = town();
    for (const plan of ['repair', 'clean', 'growth'] as PlanMode[]) {
      const ground = editGround(d, params((q) => { q.plan = plan; }));
      expect(ground.length).toBe(d.n);
      expect(ground.some((v) => v === 1)).toBe(true);
    }
    // The floodway down column 5 is not ground in the repair plan.
    const g = editGround(d, params());
    expect(g[15 * 30 + 5]).toBe(0);
    expect(g[15 * 30 + 15]).toBe(1);
  });
});

describe('with no edits every plan gives the same results as before (#162)', () => {
  const digest = (r: SimResult) => ({ pop: r.proposed.population, homes: r.proposed.homes, devHa: r.proposed.developedHa, greenHa: r.proposed.greenHa, jobs: r.proposed.jobs });
  for (const plan of ['repair', 'clean'] as const) {
    it(`gives Boulder's ${plan} plan the same numbers from settings saved before centers could be edited`, () => {
      const d = realCity('boulder');
      const p = defaultParams(d.manifest.blueLine, d.manifest.baseline.population);
      p.plan = plan;
      const got = digest(runSimulation(d, p));
      // An older saved or shared settings set has neither new setting: the same run.
      const old = { ...p } as Partial<typeof p>;
      delete old.addedCenters;
      delete old.centerTiers;
      expect(digest(runSimulation(d, old as typeof p))).toEqual(got);
    });

    it(`gives Boulder's ${plan} plan the same results after a center is added and removed again`, () => {
      const d = realCity('boulder');
      const p = defaultParams(d.manifest.blueLine, d.manifest.baseline.population);
      p.plan = plan;
      const want = digest(runSimulation(d, p));
      const q = structuredClone(p);
      addCenter(q, 9000, 9000, 'town');
      removeCenter(q, { id: 'm0' } as ChosenCenter);
      expect(digest(runSimulation(d, q))).toEqual(want);
    });
  }
});

describe('dropping and moving a computed center leaves the others alone (#188)', () => {
  const plain = (r: { centers: ChosenCenter[] }) => r.centers.filter((c) => !c.added).map((c) => [c.id, c.tier]);
  it.each(['activity', 'terrain', 'blend'] as const)('in sprawl repair with %s siting', (siting) => {
    const d = loadBundle('boulder');
    const run = (over: (p: Params) => void = () => {}) => {
      const p = defaultParams(d.manifest.blueLine, d.manifest.baseline.population);
      p.centerSiting = siting;
      over(p);
      return runSimulation(d, p);
    };
    const base = run();
    for (const k of [0, 2]) {
      const c = base.centers[k], rest = plain(base).filter(([id]) => id !== c.id);
      expect(plain(run((p) => removeCenter(p, c)))).toEqual(rest);
      const moved = run((p) => { moveCenter(p, c, c.x + 200, c.y); });
      expect(moved.centers).toHaveLength(base.centers.length); // one may give way to the moved center, and the next in line joins
      expect(moved.centers.filter((x) => x.added).map((x) => x.tier)).toEqual([c.tier]);
    }
    // Every center can go, and the plan still runs.
    expect(run((p) => { for (const c of base.centers) removeCenter(p, c); }).centers).toHaveLength(0);
  });

  it('refuses a move when 16 centers are already placed by hand, and changes nothing', () => {
    const p = defaultParams(null, 1000);
    for (let k = 0; k < 16; k++) addCenter(p, k * 100, 0, 'neighborhood');
    const before = snapshot(p);
    expect(moveCenter(p, { id: 'a3', tier: 'town' } as ChosenCenter, 5, 5)).toBeNull();
    expect(snapshot(p)).toEqual(before);
    expect(moveCenter(p, { id: 'm3', tier: 'town' } as ChosenCenter, 5, 5)).toBe('m3'); // one placed by hand can still move
  });
});
