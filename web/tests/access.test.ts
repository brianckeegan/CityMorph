import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { loadBundle as loadCity } from './bundle';
import { runSimulation } from '../src/sim/model';
import {
  ACCESS_CATEGORIES, ACCESS_HUBS_MAX, ACCESS_MINUTES, SPEED_M_PER_MIN, accessLimit, accessResult, categorySources, chosenCategories,
  defaultAccess, multiSourceDistances, placeHubs, planDistances, planSources, supplyOf, todayDistances, travelMeters, withAccess,
} from '../src/sim/overlays/access';
import { gridDistances } from '../src/sim/cleanSlate';
import { clampParams, defaultParams } from '../src/sim/presets';
import type { CellData, ChosenCenter, FieldName, Metrics, Params, SimResult, WalkGraph } from '../src/types';
import { hazardTown, params, town } from './fixtures';

// --------------------------------------------------------------------------- a fixture graph

/** A path of `n` nodes 100 m apart, plus a 250 m shortcut from node 0 to node 5. */
function line(n: number, shortcut = false): WalkGraph {
  const adj: [number, number][][] = Array.from({ length: n }, () => []);
  const add = (a: number, b: number, len: number) => { adj[a].push([b, len]); adj[b].push([a, len]); };
  for (let i = 0; i + 1 < n; i++) add(i, i + 1, 100);
  if (shortcut) add(0, 5, 250);
  const offsets = new Uint32Array(n + 1), targets: number[] = [], lengths: number[] = [];
  adj.forEach((row, i) => { for (const [t, l] of row) { targets.push(t); lengths.push(l); } offsets[i + 1] = targets.length; });
  return { xy: new Float32Array(2 * n), offsets, targets: Uint32Array.from(targets), lengths: Float32Array.from(lengths), cellNode: new Int32Array(0) };
}

describe('travel time on a fixture graph', () => {
  it('measures the distance to the nearest of several sources', () => {
    const g = line(12);
    const out = new Float32Array(12);
    multiSourceDistances(g, [2, 9], 10_000, out);
    expect(Array.from(out)).toEqual([200, 100, 0, 100, 200, 300, 300, 200, 100, 0, 100, 200]);
  });

  it('takes the shortcut when it is shorter, and stops at the limit', () => {
    const g = line(12, true);
    const out = new Float32Array(12);
    multiSourceDistances(g, [0], 450, out);
    expect(out[5]).toBe(250); // the shortcut beats five hops (500 m)
    expect(out[6]).toBe(350);
    expect(out[4]).toBe(350); // from 5 back along the path, shorter than 400 m
    expect(out[8]).toBe(Infinity); // 550 m: past the limit
  });

  it('gives the cell grid a Manhattan distance on the town graph, and turns minutes into meters by mode', () => {
    const d = town();
    const src = new Uint8Array(d.n);
    const c = 15 * 30 + 15;
    src[c] = 1;
    const m = travelMeters(d, src, 1200);
    expect(m[c]).toBe(0);
    expect(m[c + 1]).toBe(100);
    expect(m[(15 + 3) * 30 + 15 - 4]).toBe(700);
    expect(m[0]).toBe(Infinity); // 30 steps away
    expect(accessLimit({ minutes: 15, mode: 'walk' })).toBe(15 * SPEED_M_PER_MIN.walk);
    expect(accessLimit({ minutes: 15, mode: 'bike' })).toBe(3 * accessLimit({ minutes: 15, mode: 'walk' }));
    // the bicycle reaches three times as far in the same minutes
    expect(travelMeters(d, src, accessLimit({ minutes: 15, mode: 'bike' }))[0]).toBe(3000);
  });

  it('falls back to the grid, with a detour, when the bundle has no walk graph', () => {
    const d = { ...town(), walk: undefined };
    const src = new Uint8Array(d.n);
    src[15 * 30 + 15] = 1;
    const m = travelMeters(d, src, 5000);
    expect(m[15 * 30 + 16]).toBeCloseTo(130, 3);
    expect(m[15 * 30 + 15 + 5]).toBeCloseTo(650, 3);
  });
});

// --------------------------------------------------------------------------- the proxies

function withFields(d: CellData, extra: Partial<Record<FieldName, (i: number) => number>>): CellData {
  const fields = { ...d.fields };
  for (const [k, fn] of Object.entries(extra) as [FieldName, (i: number) => number][]) {
    fields[k] = Float32Array.from({ length: d.n }, (_, i) => fn(i));
  }
  return { ...d, fields, manifest: { ...d.manifest, fields: [...new Set([...d.manifest.fields, ...Object.keys(extra) as FieldName[]])] } };
}

describe('the category proxies', () => {
  const cell = (c: number, r: number) => r * 30 + c;
  const base = town();

  it('reads work from jobs and commerce from commercial land or the poi count', () => {
    const s = categorySources(base);
    expect(s.working[cell(15, 15)]).toBe(1); // the center holds 60 jobs a cell
    expect(s.working[cell(2, 2)]).toBe(0);
    expect(s.commerce[cell(15, 15)]).toBe(1);
    expect(s.commerce[cell(2, 2)]).toBe(0);
    expect(s.living[cell(2, 2)]).toBe(1);
    expect(s.living[cell(15, 15)]).toBe(0); // no homes in the commercial center
  });

  it('reads education from school grounds and health from hospital grounds', () => {
    const d = withFields(base, { school: (i) => (i === cell(3, 3) ? 0.4 : 0), d_hospital_min: (i) => (i === cell(20, 20) ? 0 : 3000) });
    const s = categorySources(d);
    expect(s.education[cell(3, 3)]).toBe(1);
    expect(s.education.reduce((a, b) => a + b, 0)).toBe(1);
    expect(s.health[cell(20, 20)]).toBe(1);
    expect(s.health.reduce((a, b) => a + b, 0)).toBe(1);
  });

  it('reads recreation from parks and open land that is not farmland', () => {
    const d = withFields(base, { park: (i) => (i === cell(5, 5) ? 0.5 : 0), open: (i) => (i === cell(7, 7) ? 0.9 : i === cell(8, 8) ? 0.9 : 0), farm: (i) => (i === cell(8, 8) ? 1 : 0) });
    const s = categorySources(d);
    expect(s.recreation[cell(5, 5)]).toBe(1);
    expect(s.recreation[cell(7, 7)]).toBe(1);
    expect(s.recreation[cell(8, 8)]).toBe(0); // farmland is not recreation
  });

  it('uses the pipeline amenity counts when the bundle has them', () => {
    const d = withFields(base, {
      am_grocery: (i) => (i === cell(10, 10) ? 1 : 0), am_pharmacy: (i) => (i === cell(11, 10) ? 2 : 0), am_clinic: () => 0,
      am_library: (i) => (i === cell(12, 10) ? 1 : 0), am_food: (i) => (i === cell(13, 10) ? 3 : 0), am_culture: () => 0,
    });
    const s = categorySources(d);
    // commerce now means a grocery store, not the commercial land use of the center
    expect(s.commerce[cell(10, 10)]).toBe(1);
    expect(s.commerce[cell(15, 15)]).toBe(0);
    expect(s.health[cell(11, 10)]).toBe(1);
    expect(s.education[cell(12, 10)]).toBe(1);
    expect(s.recreation[cell(13, 10)]).toBe(1);
  });

  it('counts civic cells of education and health kind, and only those', () => {
    const civicCells = new Map<number, [number, number]>([ // cell -> [civic share, civic_kind]
      [cell(3, 3), [0.8, 1]], [cell(4, 3), [0.3, 1]], [cell(20, 20), [0.6, 2]], [cell(21, 20), [0.9, 3]], [cell(22, 20), [0.9, 4]],
    ]);
    const d = withFields(base, {
      civic: (i) => civicCells.get(i)?.[0] ?? 0, civic_kind: (i) => civicCells.get(i)?.[1] ?? 0,
      school: () => 0, d_hospital_min: () => 3000,
    });
    const s = categorySources(d);
    expect(s.education[cell(3, 3)]).toBe(1); // a school or university cell
    expect(s.education[cell(4, 3)]).toBe(0); // under the civic threshold
    expect(s.education.reduce((a, b) => a + b, 0)).toBe(1);
    expect(s.health[cell(20, 20)]).toBe(1); // a hospital or clinic cell
    expect(s.health[cell(21, 20)]).toBe(0); // city hall and the like are neither
    expect(s.health[cell(22, 20)]).toBe(0);
    expect(s.health.reduce((a, b) => a + b, 0)).toBe(1);
    expect(s.education[cell(20, 20)]).toBe(0);
  });

  it('counts a cell once when the amenity counts and the civic layer both name it', () => {
    const d = withFields(base, {
      am_grocery: () => 0, am_pharmacy: (i) => (i === cell(20, 20) ? 4 : 0), am_clinic: () => 0, am_food: () => 0, am_culture: () => 0,
      am_library: (i) => (i === cell(3, 3) ? 2 : 0),
      civic: (i) => (i === cell(3, 3) || i === cell(20, 20) ? 1 : 0), civic_kind: (i) => (i === cell(3, 3) ? 1 : i === cell(20, 20) ? 2 : 0),
      school: (i) => (i === cell(3, 3) ? 0.5 : 0), d_hospital_min: (i) => (i === cell(20, 20) ? 0 : 3000),
    });
    const s = categorySources(d);
    expect(s.education.reduce((a, b) => a + b, 0)).toBe(1);
    expect(s.health.reduce((a, b) => a + b, 0)).toBe(1);
  });

  it('is unchanged on a bundle with neither the amenity counts nor the civic layer', () => {
    const d = withFields(base, { school: (i) => (i === cell(3, 3) ? 0.4 : 0), d_hospital_min: (i) => (i === cell(20, 20) ? 0 : 3000) });
    expect(d.fields.civic).toBeUndefined();
    expect(d.fields.civic_kind).toBeUndefined();
    const s = categorySources(d);
    expect(Array.from(s.education.keys()).filter((i) => s.education[i])).toEqual([cell(3, 3)]);
    expect(Array.from(s.health.keys()).filter((i) => s.health[i])).toEqual([cell(20, 20)]);
    // a civic share with no kind field adds nothing either
    const noKind = withFields(base, { civic: () => 1 });
    expect(categorySources(noKind).education.reduce((a, b) => a + b, 0)).toBe(categorySources(base).education.reduce((a, b) => a + b, 0));
  });

  it('finds every function in every real bundle', () => {
    for (const slug of ['boulder', 'tempe', 'madison']) {
      const s = categorySources(loadCity(slug));
      for (const c of ACCESS_CATEGORIES) expect(s[c].reduce((a, b) => a + b, 0), `${slug} ${c}`).toBeGreaterThan(10);
    }
  });
});

// --------------------------------------------------------------------------- settings

describe('the access settings', () => {
  it('start off, at 15 minutes on foot, with all six functions', () => {
    const a = defaultParams(null).access;
    expect(a).toEqual(defaultAccess());
    expect(a.on).toBe(false);
    expect(a.minutes).toBe(15);
    expect(a.mode).toBe('walk');
    expect(chosenCategories(a)).toEqual([...ACCESS_CATEGORIES]);
  });

  it('are brought into range, and an older parameter set gets the defaults', () => {
    const p = defaultParams(null);
    Object.assign(p.access, { minutes: 99, hubs: -3, mode: 'car' });
    clampParams(p);
    expect(p.access).toMatchObject({ minutes: ACCESS_MINUTES.max, hubs: 0, mode: 'walk' });
    Object.assign(p.access, { minutes: 2, hubs: 99.4 });
    clampParams(p);
    expect(p.access).toMatchObject({ minutes: ACCESS_MINUTES.min, hubs: ACCESS_HUBS_MAX });
    const old = defaultParams(null) as Partial<Params>;
    delete old.access;
    expect(clampParams(old as Params).access).toEqual(defaultAccess());
    // at least one function always counts
    for (const c of ACCESS_CATEGORIES) p.access.categories[c] = false;
    clampParams(p);
    expect(chosenCategories(p.access)).toHaveLength(6);
  });
});

// --------------------------------------------------------------------------- the plan on a fixture town

describe('the plan on the fixture town', () => {
  const d = town();
  const run = (over: (p: Params) => void = () => {}, data: CellData = d) => runSimulation(data, params((p) => { p.targetResidents = 2000; over(p); }));

  it('reports access with the overlay off, and changes none of the seven steps by switching it on at no budget', () => {
    const off = run();
    const on0 = run((p) => { p.access.on = true; p.access.hubs = 0; });
    expect(off.access).toBeDefined();
    expect(off.access!.hubs).toEqual([]);
    expect(off.zone).toEqual(on0.zone);
    expect(off.newFloor).toEqual(on0.newFloor);
    expect(off.proposed).toEqual(on0.proposed);
  });

  it('raises the share of residents with every function, by upgrading the center mix and adding hubs', () => {
    const off = run();
    const noHubs = run((p) => { p.access.on = true; p.access.hubs = 0; });
    const hubs = run((p) => { p.access.on = true; p.access.hubs = 6; });
    expect(noHubs.access!.proposed.all).toBeGreaterThanOrEqual(off.access!.proposed.all);
    expect(hubs.access!.proposed.all).toBeGreaterThan(off.access!.proposed.all);
    expect(hubs.access!.hubs.length).toBeGreaterThan(0);
    expect(hubs.centers.length).toBe(off.centers.length + hubs.access!.hubs.length);
  });

  it('keeps the land budget: a neighborhood hub costs 1, a town hub 2', () => {
    for (const budget of [1, 2, 3, 5, 8]) {
      const r = run((p) => { p.access.on = true; p.access.hubs = budget; });
      const cost = r.access!.hubs.reduce((a, h) => a + (h.tier === 'town' ? 2 : 1), 0);
      expect(cost, `budget ${budget}`).toBeLessThanOrEqual(budget);
    }
  });

  it('puts hubs on developed land clear of the penalties, apart from the other centers', () => {
    const r = run((p) => { p.access.on = true; p.access.hubs = 8; });
    const { nx } = d.manifest;
    for (const h of r.access!.hubs) {
      expect(r.penalty[h.cell]).toBeLessThan(0.5);
      const x = ((h.cell % nx) + 0.5) * 100, y = (Math.floor(h.cell / nx) + 0.5) * 100;
      for (const c of r.centers) if (c.id !== h.id) expect(Math.hypot(c.x - x, c.y - y), `${h.id} to ${c.id}`).toBeGreaterThanOrEqual(500);
    }
  });

  it('is deterministic, and a dropped hub is not placed again', () => {
    const a = run((p) => { p.access.on = true; });
    const b = run((p) => { p.access.on = true; });
    expect(a.access!.hubs).toEqual(b.access!.hubs);
    const dropped = a.access!.hubs[0];
    const c = run((p) => { p.access.on = true; p.excludedCenters = [dropped.id]; });
    expect(c.access!.hubs.map((h) => h.id)).not.toContain(dropped.id);
  });

  it('counts only the chosen functions, and a longer threshold reaches more residents', () => {
    const six = run();
    const two = run((p) => { for (const c of ACCESS_CATEGORIES) p.access.categories[c] = c === 'working' || c === 'commerce'; });
    expect(two.access!.categories).toEqual(['working', 'commerce']);
    expect(two.access!.proposed.all).toBeGreaterThanOrEqual(six.access!.proposed.all);
    const ten = run((p) => { p.access.minutes = 10; });
    const twenty = run((p) => { p.access.minutes = 20; });
    expect(twenty.access!.proposed.byCategory.commerce).toBeGreaterThanOrEqual(ten.access!.proposed.byCategory.commerce);
    const bike = run((p) => { p.access.mode = 'bike'; });
    expect(bike.access!.proposed.all).toBeGreaterThanOrEqual(six.access!.proposed.all);
  });

  it('counts the functions per cell, and the missing ones as a mask', () => {
    const r = run();
    const a = r.access!;
    let seen = 0;
    for (let i = 0; i < d.n; i++) {
      if (a.count[i] === 0 && a.missing[i] === 0) continue;
      seen++;
      let bits = 0;
      for (let m = a.missing[i]; m; m &= m - 1) bits++;
      expect(a.count[i] + bits).toBe(a.categories.length);
    }
    expect(seen).toBeGreaterThan(100);
  });

  it('measures the supply of a plan\u2019s centers: retail and offices always, the tier mix with the overlay', () => {
    const bit = (c: (typeof ACCESS_CATEGORIES)[number]) => 1 << ACCESS_CATEGORIES.indexOf(c);
    expect(supplyOf('core', false)).toBe(bit('working') | bit('commerce'));
    expect(supplyOf('neighborhood', true) & bit('health')).toBe(0);
    expect(supplyOf('town', true)).toBe(63);
    expect(supplyOf('core', true)).toBe(63);
    const a = defaultAccess();
    const c: ChosenCenter = { id: 'x', index: 0, name: 'x', tier: 'town', x: 150, y: 150, duPerAcre: 0, duPerAcreBefore: 0 };
    const row = new Uint16Array(d.n).fill(65535);
    row[0] = 0;
    row[1] = 100;
    const dist = planDistances({ ...d, centerDist: row }, a, null, [c], true);
    expect(dist[ACCESS_CATEGORIES.indexOf('health')][1]).toBe(100);
    const off = planDistances({ ...d, centerDist: row }, a, null, [c], false);
    expect(off[ACCESS_CATEGORIES.indexOf('health')][1]).toBe(Infinity);
    expect(off[ACCESS_CATEGORIES.indexOf('commerce')][1]).toBe(100);
  });

  it('caches today\u2019s distances, and follows a change in the data', () => {
    const a = defaultAccess();
    const first = todayDistances(d, a);
    expect(todayDistances(d, a)).toBe(first);
    const moved = withFields(d, { jobs0: () => 0 });
    expect(todayDistances({ ...moved, fields: { ...moved.fields, city: d.fields.city } }, a)).not.toBe(first);
  });
});

// --------------------------------------------------------------------------- stacking with the rest of the model

describe('stacking with the other settings', () => {
  const haz = hazardTown();
  const finite = (r: SimResult) => {
    for (const k of Object.keys(r.proposed) as (keyof SimResult['proposed'])[]) expect(Number.isFinite(r.proposed[k]), String(k)).toBe(true);
    for (const v of [r.access!.proposed.all, r.access!.today.all]) { expect(v).toBeGreaterThanOrEqual(0); expect(v).toBeLessThanOrEqual(1); }
  };

  it('runs with retreat, consolidation, mitigation and the provocations', () => {
    // [setting, whether the plan still houses the same number of residents with the hubs as without]
    const variants: [(p: Params) => void, boolean][] = [
      [(p) => { p.retreat = { flood: 0.5, fire: 0.5, nuisance: 0.5 }; }, true],
      [(p) => { p.consolidation = 0.4; }, true],
      [(p) => { p.consolidation = -0.2; }, false],
      [(p) => { p.hazardInto = 0.6; }, true],
      [(p) => { p.targetResidents = -3000; }, false],
      [(p) => { p.mitigation = { ...p.mitigation, measure: 'levee', reduction: 0.5 }; }, true],
      [(p) => { p.centerSiting = 'terrain'; }, true],
      [(p) => { p.centerSiting = 'blend'; p.access.mode = 'bike'; }, true],
      [(p) => { p.growthMode = 'buildout'; }, false], // a build-out fills what the zoning allows, and hubs change the zoning
    ];
    for (const [k, [v, keeps]] of variants.entries()) {
      const off = runSimulation(haz, params((p) => { p.targetResidents = 2000; v(p); }));
      const on = runSimulation(haz, params((p) => { p.targetResidents = 2000; p.access.on = true; v(p); }));
      finite(off); finite(on);
      expect(on.access!.proposed.all, `variant ${k}`).toBeGreaterThanOrEqual(off.access!.proposed.all - 1e-9);
      if (on.access!.hubs.length) {
        // hubs are real centers: the plan still places everyone it should
        expect(on.centers.map((c) => c.id)).toEqual(expect.arrayContaining(on.access!.hubs.map((h) => h.id)));
      }
      if (keeps) {
        expect(on.placedResidents + on.shortfall, `variant ${k}`).toBeCloseTo(off.placedResidents + off.shortfall, 0);
      }
    }
  });

  it('reports on the clean slate and the growth plan, where the switch changes nothing', () => {
    for (const plan of ['clean', 'growth'] as const) {
      const off = runSimulation(town(), params((p) => { p.plan = plan; p.targetResidents = 3000; }));
      const on = runSimulation(town(), params((p) => { p.plan = plan; p.targetResidents = 3000; p.access.on = true; }));
      finite(off); finite(on);
      expect(on.access!.hubs).toEqual([]);
      expect(on.access!.proposed, plan).toEqual(off.access!.proposed);
      expect(off.access!.today.residents).toBeGreaterThan(0);
    }
  });
});

// --------------------------------------------------------------------------- plans that start over (#178)

describe('what a clean slate and a growth plan lay out', () => {
  const none = (n: number) => ({ residents: new Float32Array(n), newFloor: new Float32Array(n), flags: new Uint8Array(n) });

  it('counts homes, unbuilt green land and kept civic land, and nothing the plan erases', () => {
    const d = withFields(town(), {
      city: (i) => (i === 9 ? 0 : 1), water: (i) => (i === 3 ? 1 : 0), farm: (i) => (i === 4 ? 1 : 0),
      school: (i) => (i === 5 ? 0.5 : 0), civic: (i) => (i === 6 || i === 7 ? 1 : 0), civic_kind: (i) => (i === 6 ? 2 : i === 7 ? 1 : 0),
      jobs0: () => 50, lu_com: () => 1, poi: () => 9, d_hospital_min: () => 1e4,
    });
    const r = none(d.n);
    r.residents[0] = 40; r.newFloor[0] = 4000;
    r.newFloor[1] = 4000;
    const s = planSources(d, r);
    const cells = (k: keyof typeof s) => [...s[k].slice(0, 10)].flatMap((v, i) => (v ? [i] : []));
    expect(cells('living')).toEqual([0]);
    expect(cells('working')).toEqual([6, 7]); // jobs only on the land that stays
    expect(cells('commerce')).toEqual([]); // today's shops are gone; the centers bring new ones
    expect(cells('health')).toEqual([6]);
    expect(cells('education')).toEqual([5, 7]);
    expect(cells('recreation')).toEqual([2, 5, 8]); // not built, wet, farmed, civic or outside the limits
  });

  it('lists a function that nothing supplies, instead of leaving it at 0%', () => {
    const d = withFields(town(), { school: () => 0, civic: () => 0, d_hospital_min: () => 1e4 });
    const r = none(d.n);
    r.residents.fill(10); r.newFloor.fill(1000);
    const far = () => new Float32Array(d.n).fill(Infinity);
    const run = (centers: ChosenCenter[]) => accessResult(d, { access: defaultAccess() }, centers, r.residents, [],
      { builtToday: false, sources: planSources(d, r), route: far }).unplaced;
    expect(run([])).toEqual(['working', 'commerce', 'health', 'education', 'recreation']);
    const c = { id: 'n0', index: 0, name: 'N', tier: 'neighborhood', x: 50, y: 50, duPerAcre: 0, duPerAcreBefore: 0 } as ChosenCenter;
    expect(run([c])).toEqual(['health']);
    expect(runSimulation(town(), params((p) => { p.targetResidents = 1000; })).access!.unplaced).toBeUndefined();
  });

  it('routes from several cells as the nearest of them', () => {
    const n = 20 * 20, open = new Uint8Array(n).fill(1);
    const run = (src: number | number[]) => { const out = new Float32Array(n); gridDistances(open, 20, 20, 100, src, new Uint16Array(n), out, 1.15, 3600); return out; };
    const a = run(21), b = run(330), both = run([21, 330]);
    both.forEach((v, i) => expect(v).toBe(Math.min(a[i], b[i])));
  });

  it('measures the plan on its own ground at every reach, not on the erased streets', () => {
    // Bicycle distances pass the reach of the centers' rows, so they are routed: taking today's walk graph away changes nothing.
    const d = loadCity('boulder');
    for (const plan of ['clean', 'growth'] as const) {
      const p = defaultParams(d.manifest.blueLine, d.manifest.baseline.population);
      p.plan = plan;
      p.access.mode = 'bike';
      const r = runSimulation(d, p);
      const { access } = withAccess({ ...r }, { ...d, walk: undefined }, p);
      expect(access!.proposed).toEqual(r.access!.proposed);
    }
  });

  it.each(['boulder', 'new-haven', 'baton-rouge'])('%s: no function reads 0%% in either plan', (slug) => {
    const d = loadCity(slug);
    for (const plan of ['clean', 'growth'] as const) {
      const p = defaultParams(d.manifest.blueLine, d.manifest.baseline.population);
      p.plan = plan;
      const a = runSimulation(d, p).access!;
      expect(a.unplaced).toEqual([]);
      for (const c of ACCESS_CATEGORIES) expect(a.proposed.byCategory[c], `${plan} ${c}`).toBeGreaterThan(0.01);
      expect(a.proposed.all, plan).toBeGreaterThan(0.01);
    }
  });

  it('leaves sprawl repair as it was: today\u2019s sources and the base mix', () => {
    const d = loadCity('boulder');
    const p = defaultParams(d.manifest.blueLine, d.manifest.baseline.population);
    const a = runSimulation(d, p).access!;
    // Recorded before the change (#178).
    expect(Object.fromEntries(ACCESS_CATEGORIES.map((c) => [c, Number(a.proposed.byCategory[c].toFixed(4))]))).toEqual({ living: 1, working: 0.9989, commerce: 0.8446, health: 0.7174, education: 0.9316, recreation: 0.9996 });
    expect(Number(a.proposed.all.toFixed(4))).toBe(0.6648);
  });
});

// --------------------------------------------------------------------------- the real cities

interface Golden {
  [key: string]: {
    proposed: Record<string, number>; baseline: Record<string, number>; placed: number; shortfall: number;
    centers: [string, string, number, number][]; hash: Record<string, string>;
  };
}
const golden = JSON.parse(readFileSync(resolve(process.cwd(), 'tests/golden/accessDefaults.json'), 'utf8')) as Golden;

function fnv(a: ArrayBufferView): string {
  const u = new Uint8Array(a.buffer, a.byteOffset, a.byteLength);
  let h = 0x811c9dc5;
  for (let i = 0; i < u.length; i++) { h ^= u[i]; h = Math.imul(h, 0x01000193) >>> 0; }
  return h.toString(16);
}

const defaults = (d: CellData, plan: Params['plan']): Params => {
  const p = defaultParams(d.manifest.blueLine, d.manifest.baseline.population);
  p.plan = plan;
  return p;
};

describe('defaults are identical with the overlay off', () => {
  // The expected values were recorded from the app before the overlay existed (tests/golden/accessDefaults.json), and
  // re-recorded when the bundles gained the civic and institutional layer (#135) when the occupancy defaults changed (#157)
  // and when residents came from the Census (#175).
  for (const [slug, plan] of [['boulder', 'repair'], ['tempe', 'repair'], ['madison', 'repair'], ['boulder', 'clean'], ['boulder', 'growth']] as const) {
    it(`${slug}, ${plan}: every metric, center and result array matches the recorded run`, () => {
      const d = loadCity(slug);
      const r = runSimulation(d, defaults(d, plan));
      const g = golden[`${slug}/${plan}`];
      // The frequent-transit share (#159) is a new figure, not a change to a recorded one: it is checked in frequent.test.ts.
      const recorded = ({ frequentShare: _f, ...m }: Metrics) => m;
      expect(recorded(r.proposed)).toEqual(g.proposed);
      expect(recorded(r.baseline)).toEqual(g.baseline);
      expect(r.placedResidents).toBe(g.placed);
      expect(r.shortfall).toBe(g.shortfall);
      expect(r.centers.map((c) => [c.id, c.tier, Math.round(c.x), Math.round(c.y)])).toEqual(g.centers);
      expect({
        zone: fnv(r.zone), newFloor: fnv(r.newFloor), residents: fnv(r.residents), suitability: fnv(r.suitability), height: fnv(r.height), centerDist: fnv(r.centerDist),
      }).toEqual(g.hash);
      expect(r.access!.hubs).toEqual([]);
    });
  }

  it('switching the overlay on with no hub budget and then off again leaves the plan as it was', () => {
    const d = loadCity('boulder');
    const base = defaults(d, 'repair');
    const a = runSimulation(d, base);
    const p = defaults(d, 'repair');
    p.access.on = true;
    p.access.hubs = 0;
    const b = runSimulation(d, p);
    expect(b.zone).toEqual(a.zone);
    expect(b.newFloor).toEqual(a.newFloor);
    expect(b.proposed).toEqual(a.proposed);
  });
});

describe('with the overlay on, full-access coverage rises', () => {
  for (const slug of ['boulder', 'tempe', 'madison']) {
    it(`${slug}: more residents reach all six functions within 15 minutes on foot`, () => {
      const d = loadCity(slug);
      const off = runSimulation(d, defaults(d, 'repair'));
      const p = defaults(d, 'repair');
      p.access.on = true;
      const on = runSimulation(d, p);
      expect(on.access!.proposed.all).toBeGreaterThan(off.access!.proposed.all + 0.05);
      expect(on.access!.hubs.length).toBeGreaterThan(0);
      // today's figures do not depend on the plan or the overlay
      expect(on.access!.today).toEqual(off.access!.today);
      // the plan still houses the target
      expect(on.proposed.population - on.baseline.population).toBeCloseTo(off.proposed.population - off.baseline.population, 0);
      // every function's coverage is no worse than without the overlay
      for (const c of ACCESS_CATEGORIES) expect(on.access!.proposed.byCategory[c]).toBeGreaterThanOrEqual(off.access!.proposed.byCategory[c] - 0.005);
    });
  }

  it('a longer threshold and the bicycle both reach more of the city', () => {
    const d = loadCity('boulder');
    const at = (minutes: number, mode: 'walk' | 'bike') => {
      const p = defaults(d, 'repair');
      p.access.minutes = minutes;
      p.access.mode = mode;
      return runSimulation(d, p).access!.proposed.all;
    };
    expect(at(10, 'walk')).toBeLessThanOrEqual(at(15, 'walk'));
    expect(at(15, 'walk')).toBeLessThanOrEqual(at(20, 'walk'));
    expect(at(15, 'bike')).toBeGreaterThan(at(15, 'walk'));
  });

  it('places hubs only where residents lack the functions they supply', () => {
    const d = loadCity('tempe');
    const p = defaults(d, 'repair');
    p.access.on = true;
    const off = runSimulation(d, defaults(d, 'repair'));
    const hubs = placeHubs(d, p, off.centers, off.penalty);
    expect(hubs.length).toBeGreaterThan(0);
    expect(hubs.reduce((a, h) => a + (h.tier === 'town' ? 2 : 1), 0)).toBeLessThanOrEqual(p.access.hubs);
  });
});

describe('the bundles', () => {
  it('keep their manifests readable (a sanity check on the loader the tests share)', () => {
    const m = JSON.parse(readFileSync(resolve(process.cwd(), 'public/data/boulder/manifest.json'), 'utf8'));
    expect(m.fields).toContain('school');
  });
});
