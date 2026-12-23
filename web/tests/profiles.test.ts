import { describe, expect, it } from 'vitest';
import { runSimulation } from '../src/sim/model';
import { PROFILES, applyProfile, assignInPlace, defaultParams } from '../src/sim/presets';
import type { Metrics, PlanMode, Params } from '../src/types';
import { PROFILE_HELP } from '../src/ui/help';
import { town } from './fixtures';

const keys = Object.keys(PROFILES);
const d = town();
const base = (): Params => { const p = defaultParams(1700); p.targetResidents = 6000; p.viewParks = 0; return p; };
const run = (key: string, plan: PlanMode = 'repair', over: (p: Params) => void = () => {}) => {
  const p = applyProfile(base(), key);
  p.plan = plan;
  over(p);
  return runSimulation(d, p).proposed;
};

// Each new profile, the plan and growth target to judge it in, and the metrics it should move.
// The synthetic town is fully built out, so under sprawl repair its density, developed land and
// home count are capped by the cells, not the profile: those goals are judged on a clean slate.
// Likewise it has no wildfire or nuisances and one center big enough to support transit, so
// fireResidents, nuisanceResidents and transitSupportiveCenters cannot move here; transit share
// and flood residents stand in for them.
type Goal = [keyof Metrics, 1 | -1];
const GOALS: Record<string, { plan: PlanMode; target: number; goals: Goal[] }> = {
  park_city: { plan: 'repair', target: 40_000, goals: [['greenHa', 1], ['greenPerResident', 1], ['nearGreenShare', 1]] },
  safe_ground: { plan: 'repair', target: 40_000, goals: [['floodResidents', -1]] },
  transit_first: { plan: 'repair', target: 40_000, goals: [['transitShare', 1]] },
  fifteen_minute_city: { plan: 'repair', target: 40_000, goals: [['walkShedShare', 1]] },
  // Enough people for several neighborhoods: in one alone, four stories hold fewer homes than five.
  missing_middle: { plan: 'clean', target: 60_000, goals: [['densityDuAc', 1]] },
  compact_low_carbon: { plan: 'clean', target: 6000, goals: [['developedHa', -1], ['imperviousShare', -1]] },
};

describe('profiles', () => {
  it('has about ten, each with help and a goal', () => {
    expect(keys.length).toBe(10);
    for (const k of keys) {
      expect(PROFILE_HELP[k]?.text, k).toBeTruthy();
      expect(PROFILES[k].goal, k).toMatch(/^Aims /);
    }
  });

  it('moves each goal metric the right way against the default profile', () => {
    for (const [k, { plan, target, goals }] of Object.entries(GOALS)) {
      const set = (p: Params) => { p.targetResidents = target; };
      const ref = run('optimistic_courtyard_city', plan, set);
      for (const [m, dir] of goals) {
        const v = run(k, plan, set)[m] as number, r = ref[m] as number;
        expect((v - r) * dir, `${k} ${m}: ${v} vs ${r}`).toBeGreaterThan(0);
      }
    }
  });

  it('Safe ground and Park city do not make their other goals worse', () => {
    const ref = run('optimistic_courtyard_city');
    expect(run('safe_ground').fireResidents).toBeLessThanOrEqual(ref.fireResidents);
    expect(run('safe_ground').nuisanceResidents).toBeLessThanOrEqual(ref.nuisanceResidents);
    expect(run('park_city').nearGreenShare).toBeGreaterThanOrEqual(ref.nearGreenShare - 1e-9);
  });

  it('switching A to B gives the same settings as applying B to the defaults', () => {
    const fresh = base();
    for (const a of keys) for (const b of keys)
      expect(applyProfile(applyProfile(fresh, a), b), `${a} -> ${b}`).toEqual(applyProfile(fresh, b));
  });

  it('keeps the plan, growth target, growth settings and centers as the user set them', () => {
    const p = base();
    p.plan = 'growth'; p.targetResidents = 12345; p.centerSiting = 'terrain'; p.excludedCenters = ['a1'];
    p.growth.model = 'eden' as never;
    for (const k of keys) {
      const q = applyProfile(p, k);
      expect([q.plan, q.targetResidents, q.centerSiting, q.excludedCenters, q.growth]).toEqual(
        [p.plan, p.targetResidents, p.centerSiting, p.excludedCenters, p.growth]);
    }
  });

  it('runs every profile in every plan', () => {
    for (const k of keys) for (const plan of ['repair', 'clean', 'growth'] as const)
      expect(() => run(k, plan), `${k} ${plan}`).not.toThrow();
  });
});

describe('assignInPlace (issue #50)', () => {
  it('applies a profile without replacing nested settings that controls hold on to', () => {
    const p = defaultParams(null, 100_000);
    const net = p.network, pen = p.penalties, flood = p.penalties[Object.keys(p.penalties)[0] as keyof typeof p.penalties];
    const next = applyProfile(p, 'green_weave_first', 100_000);
    assignInPlace(p, next);
    expect(p).toEqual(next);
    expect(p.network).toBe(net);
    expect(p.penalties).toBe(pen);
    expect(p.penalties[Object.keys(p.penalties)[0] as keyof typeof p.penalties]).toBe(flood);
    // A control writing through its held reference reaches the settings the model reads.
    net.generator = 'slime';
    expect(p.network.generator).toBe('slime');
  });
});
