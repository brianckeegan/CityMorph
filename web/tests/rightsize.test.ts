import { describe, expect, it } from 'vitest';
import { loadCity } from '../../analysis/sensitivity/lib/load';
import { runSimulation } from '../src/sim/model';
import { RIGHTSIZE_DEFAULTS, clampParams, defaultParams } from '../src/sim/presets';
import { designate, tierCounts } from '../src/sim/overlays/rightsize';
import { classifyDomains } from '../src/sim/domains';
import { rightsizeNote } from '../src/ui/fit';
import { FLAG_RETREAT, RS_TIER, RS_USE, type CellData, type Params, type SimResult } from '../src/types';

const CITIES = ['boulder', 'tempe', 'madison'] as const;
const cache = new Map<string, CellData>();
const city = (slug: string) => {
  if (!cache.has(slug)) cache.set(slug, loadCity(slug));
  return cache.get(slug)!;
};

function base(slug: string, over: (p: Params) => void = () => {}): Params {
  const d = city(slug);
  const p = defaultParams(d.manifest.blueLine ?? null, d.manifest.baseline.population);
  over(p);
  return clampParams(p);
}
const sum = (a: ArrayLike<number>) => { let s = 0; for (let i = 0; i < a.length; i++) s += a[i]; return s; };
const same = (a: ArrayLike<number>, b: ArrayLike<number>) => a.length === b.length && Array.from(a as ArrayLike<number> as number[]).every((v, i) => v === (b as number[])[i]);

describe('right-sizing overlay: defaults', () => {
  it('is off by default, and the defaults are the documented ones', () => {
    const p = defaultParams(null, 100_000);
    expect(p.rightsize).toEqual({ on: false, threshold: 0.2, reuse: 'green' });
    expect(RIGHTSIZE_DEFAULTS.on).toBe(false);
  });

  it('clamps a threshold and a reuse that are out of range, and fills in settings an old link lacks', () => {
    const p = defaultParams(null, 100_000);
    (p as unknown as { rightsize: unknown }).rightsize = { on: 1, threshold: 7, reuse: 'nonsense' };
    clampParams(p);
    expect(p.rightsize).toEqual({ on: false, threshold: 1, reuse: 'green' });
    delete (p as unknown as { rightsize?: unknown }).rightsize;
    clampParams(p);
    expect(p.rightsize).toEqual(RIGHTSIZE_DEFAULTS);
  });

  for (const slug of CITIES) {
    it(`with the overlay off, results are bit-identical to a run without it (${slug})`, () => {
      const d = city(slug);
      for (const target of [null, -2500]) {
        const off = base(slug, (p) => { if (target !== null) p.targetResidents = target; });
        const gone = structuredClone(off) as Partial<Params>;
        delete gone.rightsize;
        const a = runSimulation(d, off);
        const b = runSimulation(d, gone as Params);
        expect(a.rightsize).toBeUndefined();
        expect(b.rightsize).toBeUndefined();
        expect(same(a.newFloor, b.newFloor)).toBe(true);
        expect(same(a.lostResidents, b.lostResidents)).toBe(true);
        expect(same(a.flags, b.flags)).toBe(true);
        expect(JSON.stringify(a.proposed)).toBe(JSON.stringify(b.proposed));
        expect(a.declinedResidents).toBe(b.declinedResidents);
      }
    });
  }

  it('does nothing in the clean slate', () => {
    const d = city('boulder');
    const off = runSimulation(d, base('boulder', (p) => { p.plan = 'clean'; }));
    const on = runSimulation(d, base('boulder', (p) => { p.plan = 'clean'; p.rightsize.on = true; }));
    expect(on.rightsize).toBeUndefined();
    expect(JSON.stringify(on.proposed)).toBe(JSON.stringify(off.proposed));
  });
});

describe('right-sizing overlay: the tiers', () => {
  const slug = 'boulder';
  const d = city(slug);
  const p = base(slug, (q) => { q.rightsize.on = true; q.rightsize.threshold = 0.25; });
  const domain = classifyDomains(d, p);
  const t = designate(d, p, domain);

  it('puts the most distressed cells in the transform tier, the next band in reinvent, and the rest in stabilize', () => {
    const lo = { transform: Infinity, reinvent: Infinity, stabilize: Infinity };
    const hi = { transform: -Infinity, reinvent: -Infinity, stabilize: -Infinity };
    const name = { [RS_TIER.transform]: 'transform', [RS_TIER.reinvent]: 'reinvent', [RS_TIER.stabilize]: 'stabilize' } as const;
    const count = { transform: 0, reinvent: 0, stabilize: 0 };
    for (const i of t.ranked) {
      const k = name[t.tier[i] as 1 | 2 | 3];
      lo[k] = Math.min(lo[k], t.score[i]);
      hi[k] = Math.max(hi[k], t.score[i]);
      count[k]++;
    }
    expect(lo.transform).toBeGreaterThanOrEqual(hi.reinvent);
    expect(lo.reinvent).toBeGreaterThanOrEqual(hi.stabilize);
    const want = tierCounts(t.ranked.length, 0.25);
    expect(count.transform).toBe(want.transform);
    expect(count.reinvent).toBe(want.reinvent);
    expect(count.transform + count.reinvent + count.stabilize).toBe(t.ranked.length);
    expect(count.transform).toBeGreaterThan(0);
  });

  it('scores every ranked cell between 0 and 1, and gives unranked cells (open land, outside) no tier', () => {
    for (let i = 0; i < d.n; i++) {
      if (t.tier[i]) expect(t.score[i]).toBeGreaterThanOrEqual(0);
      if (t.tier[i]) expect(t.score[i]).toBeLessThanOrEqual(1);
    }
    let unranked = 0;
    for (let i = 0; i < d.n; i++) if (!t.tier[i]) unranked++;
    expect(unranked).toBeGreaterThan(0);
  });

  it('scores a thin, parking-heavy cell with long streets higher than a dense, built-up one', () => {
    const ranked = t.ranked;
    const worst = ranked[0], best = ranked[ranked.length - 1];
    const f = d.fields;
    expect(t.score[worst]).toBeGreaterThan(t.score[best]);
    expect(f.pop0[worst]).toBeLessThanOrEqual(f.pop0[best]);
  });

  it('sizes the tiers from the threshold: none at 0, all of the ranked cells at 1', () => {
    expect(tierCounts(100, 0)).toEqual({ transform: 0, reinvent: 0 });
    expect(tierCounts(100, 1)).toEqual({ transform: 100, reinvent: 0 });
    expect(tierCounts(100, 0.2)).toEqual({ transform: 20, reinvent: 20 });
    expect(tierCounts(100, 0.8)).toEqual({ transform: 80, reinvent: 10 });
  });
});

describe('right-sizing overlay: a shrinking city (negative target)', () => {
  for (const slug of CITIES) {
    it(`replaces the decline rule, conserves the population and empties the most distressed cells first (${slug})`, () => {
      const d = city(slug);
      const baseline = d.manifest.baseline.population;
      const want = Math.round(baseline * 0.03);
      const r = runSimulation(d, base(slug, (p) => { p.targetResidents = -want; p.rightsize.on = true; p.rightsize.threshold = 0.3; }));
      const old = runSimulation(d, base(slug, (p) => { p.targetResidents = -want; }));
      const rs = r.rightsize!;
      expect(rs.mode).toBe('decline');
      // Population is today's plus the (negative) target, the same as without the overlay.
      expect(r.declinedResidents).toBeCloseTo(want, 3);
      expect(r.proposed.population).toBeCloseTo(r.baseline.population - want, 0);
      expect(sum(r.residents)).toBeCloseTo(r.baseline.population - want, 0);
      expect(r.proposed.population).toBeCloseTo(old.proposed.population, 0);
      expect(r.placedResidents).toBe(0);
      expect(r.shortfall).toBe(0);
      // Everyone who leaves comes from a cell the ranking put in the transform tier first.
      let outside = 0, inTransform = 0;
      for (let i = 0; i < d.n; i++) {
        const gone = r.declinedPop![i];
        if (!(gone > 0)) continue;
        if (rs.tier[i] === RS_TIER.transform) inTransform += gone; else outside += gone;
      }
      expect(inTransform).toBeGreaterThan(0);
      if (outside === 0) expect(inTransform).toBeCloseTo(want, 3);
      // The rule really changed which cells go.
      expect(same(r.declinedPop!, old.declinedPop!)).toBe(false);
      expect(rs.removed).toBeCloseTo(want, 3);
    });
  }

  it('goes down the ranking: every cell emptied outranks every cell left alone', () => {
    const slug = 'boulder';
    const d = city(slug);
    const want = Math.round(d.manifest.baseline.population * 0.05);
    const r = runSimulation(d, base(slug, (p) => { p.targetResidents = -want; p.rightsize.on = true; }));
    const f = d.fields;
    let lowestTaken = Infinity, highestUntouched = -Infinity;
    for (let i = 0; i < d.n; i++) {
      if (!r.rightsize!.tier[i] || !(f.pop0[i] > 0)) continue;
      const s = r.rightsize!.score[i];
      if (r.declinedPop![i] >= f.pop0[i] - 1e-3) lowestTaken = Math.min(lowestTaken, s);
      else if (r.declinedPop![i] < 1e-6) highestUntouched = Math.max(highestUntouched, s);
    }
    expect(lowestTaken).toBeGreaterThanOrEqual(highestUntouched);
  });

  it('flags the removed buildings and lowers their floor', () => {
    const slug = 'boulder';
    const d = city(slug);
    const r = runSimulation(d, base(slug, (p) => { p.targetResidents = -4000; p.rightsize.on = true; }));
    let flagged = 0, withFloor = 0;
    for (let i = 0; i < d.n; i++) {
      if (!(r.declinedPop![i] > 0)) continue;
      flagged++;
      expect(r.flags[i] & FLAG_RETREAT).toBeTruthy();
      expect(r.lostResidents[i]).toBeGreaterThan(0);
      // The Census counts a few people in cells where the map has no residential building: they have no floor to lose.
      if (d.fields.floor_res[i] > 0) { withFloor++; expect(r.lostFloor[i]).toBeGreaterThan(0); }
    }
    expect(flagged).toBeGreaterThan(0);
    expect(withFloor).toBeGreaterThan(0.5 * flagged);
  });
});

describe('right-sizing overlay: consolidation by a rule (target of zero or more)', () => {
  for (const slug of CITIES) {
    it(`moves the transform tier's residents into the stabilize tier and conserves the population (${slug})`, () => {
      const d = city(slug);
      const r = runSimulation(d, base(slug, (p) => { p.targetResidents = 0; p.rightsize.on = true; p.rightsize.threshold = 0.2; }));
      const rs = r.rightsize!;
      expect(rs.mode).toBe('consolidate');
      expect(rs.moved).toBeGreaterThan(0);
      expect(r.declinedResidents ?? 0).toBe(0);
      // Population is today's plus the target (zero), so everyone moved is housed again.
      expect(r.proposed.population).toBeCloseTo(r.baseline.population, 0);
      expect(sum(r.residents)).toBeCloseTo(r.baseline.population, 0);
      expect(r.shortfall).toBeCloseTo(0, 3);
      expect(r.consolidatedResidents).toBeCloseTo(rs.moved, 3);
      // They come from transform cells, and arrive in stabilize cells.
      for (let i = 0; i < d.n; i++) if (r.consolidatedPop![i] > 0) expect(rs.tier[i]).toBe(RS_TIER.transform);
      expect(rs.placedInStabilize).toBeCloseTo(rs.moved, 1);
      expect(rs.destCells).toBeGreaterThan(0);
      for (let i = 0; i < d.n; i++) if (r.consolidatedPop![i] > 0) expect(r.newFloor[i]).toBe(0);
    });
  }

  it('adds the target on top, as today', () => {
    const slug = 'boulder';
    const d = city(slug);
    const r = runSimulation(d, base(slug, (p) => { p.targetResidents = 3000; p.rightsize.on = true; }));
    expect(r.proposed.population).toBeCloseTo(r.baseline.population + 3000, 0);
  });

  it('reports the streets and service area that could be decommissioned, and the land freed', () => {
    const slug = 'boulder';
    const d = city(slug);
    const r = runSimulation(d, base(slug, (p) => { p.targetResidents = 0; p.rightsize.on = true; p.rightsize.threshold = 0.3; }));
    const rs = r.rightsize!;
    expect(rs.freedHa.total).toBeGreaterThan(0);
    expect(rs.emptiedCells).toBeGreaterThan(0);
    expect(rs.streetKm).toBeGreaterThan(0);
    expect(rs.serviceHa).toBeGreaterThanOrEqual(rs.emptiedCells * 0.5);
    expect(rs.freedHa.green + rs.freedHa.water + rs.freedHa.productive).toBeCloseTo(rs.freedHa.total, 6);
  });
});

describe('right-sizing overlay: what the freed land becomes', () => {
  const slug = 'boulder';
  const d = city(slug);
  const run = (reuse: Params['rightsize']['reuse'], over: (p: Params) => void = () => {}) =>
    runSimulation(d, base(slug, (p) => { p.targetResidents = -6000; p.rightsize.on = true; p.rightsize.threshold = 0.3; p.rightsize.reuse = reuse; over(p); }));
  const freedUses = (r: SimResult) => {
    const uses = new Set<number>();
    for (let i = 0; i < d.n; i++) {
      const used = r.rightsize!.reuse[i];
      if (used) uses.add(used);
    }
    return uses;
  };

  it('takes the use the setting names', () => {
    expect([...freedUses(run('green'))]).toEqual([RS_USE.green]);
    expect([...freedUses(run('water'))]).toEqual([RS_USE.water]);
    expect([...freedUses(run('productive'))]).toEqual([RS_USE.productive]);
    const g = run('green').rightsize!.freedHa, w = run('water').rightsize!.freedHa, pr = run('productive').rightsize!.freedHa;
    expect(g.green).toBeCloseTo(g.total, 6);
    expect(w.water).toBeCloseTo(w.total, 6);
    expect(pr.productive).toBeCloseTo(pr.total, 6);
    expect(g.total).toBeCloseTo(w.total, 6);
  });

  it('gives every cell that frees land a use, and no other', () => {
    const r = run('green');
    for (let i = 0; i < d.n; i++) {
      const frees = r.declinedPop![i] > 0 && r.lostResidents[i] > 0;
      if (r.rightsize!.reuse[i]) expect(frees).toBe(true);
    }
  });

  it('splits a mix by what the land is: stormwater where it is wet or low, food on large lots, green elsewhere', () => {
    const uses = freedUses(run('mixed'));
    expect(uses.size).toBeGreaterThanOrEqual(2);
    const mixed = run('mixed').rightsize!.freedHa;
    expect(mixed.green + mixed.water + mixed.productive).toBeCloseTo(mixed.total, 6);
  });

  it('counts productive landscape as half green space, and stormwater land as green that also lifts parking', () => {
    const g = run('green').proposed, pr = run('productive').proposed, w = run('water').proposed;
    expect(pr.greenHa).toBeLessThan(g.greenHa);
    expect(w.greenHa).toBeGreaterThanOrEqual(g.greenHa); // the parking it lifts is green too
    expect(w.imperviousShare).toBeLessThanOrEqual(g.imperviousShare);
  });

  it('sends freed land to stormwater use when the water overlay is on', () => {
    const withWater = (over: Params['rightsize']['reuse']) => run(over, (p) => { (p as unknown as { water: { on: boolean } }).water = { on: true }; });
    // A mix defers to the water overlay: all of it is stormwater land.
    expect([...freedUses(withWater('mixed'))]).toEqual([RS_USE.water]);
    expect([...freedUses(withWater('water'))]).toEqual([RS_USE.water]);
    // An explicit green or productive choice stays.
    expect([...freedUses(withWater('green'))]).toEqual([RS_USE.green]);
    const r = withWater('mixed');
    expect(r.rightsize!.freedHa.water).toBeCloseTo(r.rightsize!.freedHa.total, 6);
  });
});

describe('right-sizing overlay: growth', () => {
  it('moves only the grown city\'s thinnest cells, and keeps its residents', () => {
    // Tempe has room in its stabilize tier well past this threshold; Boulder's runs out just above 0.1 (#167, analysis/population).
    const d = city('tempe');
    const mk = (on: boolean) => base('tempe', (p) => { p.plan = 'growth'; p.targetResidents = 4000; p.rightsize.on = on; p.rightsize.threshold = 0.2; });
    const off = runSimulation(d, mk(false));
    const on = runSimulation(d, mk(true));
    const rs = on.rightsize!;
    expect(rs.mode).toBe('grown');
    expect(off.rightsize).toBeUndefined();
    expect(sum(on.residents)).toBeCloseTo(sum(off.residents), 0);
    expect(rs.moved).toBeGreaterThan(0);
    // Residents left transform cells, which are the thin ones: their median is below the stabilize tier's.
    const med = (tier: number) => {
      const v: number[] = [];
      for (let i = 0; i < d.n; i++) if (rs.tier[i] === tier && off.residents[i] > 0) v.push(off.residents[i]);
      v.sort((x, y) => x - y);
      return v[Math.floor(v.length / 2)];
    };
    expect(med(RS_TIER.transform)).toBeLessThan(med(RS_TIER.stabilize));
    for (let i = 0; i < d.n; i++) if (on.residents[i] < off.residents[i] - 1e-3) expect(rs.tier[i]).toBe(RS_TIER.transform);
    // Emptied cells are counted where they free land: one that is all road, open land and water today frees none.
    const f = d.fields;
    let emptied = 0;
    for (let i = 0; i < d.n; i++)
      if (rs.tier[i] === RS_TIER.transform && on.residents[i] === 0 && off.residents[i] > 0 && 1 - f.road[i] - f.open[i] - f.water[i] > 0) emptied++;
    expect(emptied).toBe(rs.emptiedCells);
  });

  it('everyone in the transform tier either moves or is counted as staying, and the note never says no one has to move when no one can', () => {
    for (const slug of ['boulder', 'tempe'] as const) {
      const d = city(slug);
      const mk = (on: boolean, threshold = 0.1) => base(slug, (p) => { p.plan = 'growth'; p.targetResidents = 4000; p.rightsize.on = on; p.rightsize.threshold = threshold; });
      const off = runSimulation(d, mk(false));
      for (const threshold of [0.05, 0.1, 0.2, 0.5]) {
        const on = runSimulation(d, mk(true, threshold));
        const rs = on.rightsize!;
        let tier = 0;
        for (let i = 0; i < d.n; i++) if (rs.tier[i] === RS_TIER.transform) tier += off.residents[i];
        expect(rs.moved + rs.stuck, `${slug} ${threshold}`).toBeCloseTo(tier, 0);
        expect(sum(on.residents), `${slug} ${threshold}`).toBeCloseTo(sum(off.residents), 0);
        const note = rightsizeNote(on)!;
        if (tier >= 0.5) expect(note).not.toMatch(/no one has to move/);
        if (rs.moved < 0.5 && rs.stuck >= 0.5) expect(note).toMatch(/no one moves: the stabilize tier has no room/);
      }
    }
    // With no room at all the note must say so, not "no one has to move" (#167). No prebuilt city is that full any more.
    const r = runSimulation(city('boulder'), base('boulder', (p) => { p.plan = 'growth'; p.targetResidents = 4000; p.rightsize.on = true; }));
    r.rightsize = { ...r.rightsize!, moved: 0, stuck: 1200 };
    expect(rightsizeNote(r)).toMatch(/no one moves: the stabilize tier has no room for the 1,200 residents/);
  }, 60_000);
});
