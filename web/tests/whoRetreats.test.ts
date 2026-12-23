// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { groupDemographics, hasDemographics, incomeBand, whoRetreats } from '../src/sim/demographics';
import { runSimulation } from '../src/sim/model';
import { Domain, type CellData, type FieldName, type SimResult } from '../src/types';
import { incomeText, whoBlock, whoRows } from '../src/ui/whoRetreats';
import { HELP } from '../src/ui/help';
import { hazardTown, params } from './fixtures';
import { realCity } from './realCity';

const ACS = ['acs_owner', 'acs_renter', 'acs_burden', 'acs_detached', 'acs_income'] as const;

/** The hazard town with ACS fields: renters and lower incomes in the floodway column (5), owners and higher incomes elsewhere. */
function withAcs(d: CellData = hazardTown()): CellData {
  const { n } = d, nx = d.manifest.nx;
  const fields = { ...d.fields } as Record<FieldName, Float32Array>;
  for (const k of ACS) fields[k] = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const hh = d.fields.pop0[i] / 2.3;
    const flood = d.fields.flood_fw[i] > 0.5;
    fields.acs_renter[i] = hh * (flood ? 0.8 : 0.3);
    fields.acs_owner[i] = hh * (flood ? 0.2 : 0.7);
    fields.acs_burden[i] = fields.acs_renter[i] * (flood ? 0.6 : 0.4);
    fields.acs_detached[i] = hh * (flood ? 0.1 : 0.6);
    fields.acs_income[i] = d.fields.pop0[i] > 0 ? (flood ? 40_000 : 90_000) + (i % nx) * 100 : 0;
  }
  return { ...d, fields, manifest: { ...d.manifest, fields: [...d.manifest.fields, ...ACS] } };
}

const strip = (r: SimResult) => JSON.stringify({
  proposed: r.proposed, baseline: r.baseline, retreat: r.retreat, retreated: r.retreatedResidents, placed: r.placedResidents,
  newFloor: Array.from(r.newFloor), zone: Array.from(r.zone), lost: Array.from(r.lostResidents), residents: Array.from(r.residents),
  flags: Array.from(r.flags),
});

describe('who retreats: the model does not change', () => {
  const bare = hazardTown();
  const rich = withAcs(bare);
  const settings: [string, (p: ReturnType<typeof params>) => void][] = [
    ['defaults', () => {}],
    ['flood retreat at the default', (p) => { p.retreat.flood = 0.25; }],
    ['all three retreats', (p) => { p.retreat.flood = 0.5; p.retreat.fire = 0.5; p.retreat.nuisance = 0.5; }],
  ];
  for (const [name, over] of settings) {
    it(`gives identical results with and without the ACS fields: ${name}`, () => {
      const a = runSimulation(bare, params(over));
      const b = runSimulation(rich, params(over));
      expect(strip(b)).toBe(strip(a));
      expect(a.who).toBeUndefined();
      expect(b.who).toBeDefined();
    });
  }
});

describe('who retreats: the figures', () => {
  const d = withAcs();
  const p = params((q) => { q.retreat.flood = 1; q.retreat.fire = 0; q.retreat.nuisance = 0; });
  const r = runSimulation(d, p);

  it('detects the fields', () => {
    expect(hasDemographics(d.fields)).toBe(true);
    expect(hasDemographics(hazardTown().fields)).toBe(false);
  });

  it('weights the moved residents by the cells they leave', () => {
    const w = r.who!;
    expect(w.moved.flood).not.toBeNull();
    expect(w.moved.flood!.residents).toBeCloseTo(r.retreat.flood, 3);
    // Only floodway cells retreat, and they are the renter, lower-income ones.
    expect(w.moved.flood!.renterShare).toBeCloseTo(0.8, 2);
    expect(w.moved.flood!.burdenedShare).toBeCloseTo(0.6, 2);
    expect(w.moved.flood!.detachedShare).toBeCloseTo(0.1, 2);
    expect(w.moved.flood!.incomeMedian).toBeLessThan(45_000);
    expect(w.city!.renterShare).toBeLessThan(w.moved.flood!.renterShare);
    expect(w.city!.incomeMedian).toBeGreaterThan(w.moved.flood!.incomeMedian);
    expect(w.moved.fire).toBeNull();
    expect(w.moved.nuisance).toBeNull();
  });

  it('counts the whole city from today\u2019s residents', () => {
    let pop = 0;
    for (let i = 0; i < d.n; i++) if (r.domain[i] !== Domain.Outside) pop += d.fields.pop0[i];
    expect(r.who!.city!.residents).toBeCloseTo(pop, 1);
  });

  it('reports who is left exposed after the retreat', () => {
    const none = runSimulation(d, params());
    const left = r.who!.left.flood, before = none.who!.left.flood;
    expect(before).not.toBeNull();
    // Full retreat of the floodway leaves fewer exposed residents than no retreat.
    expect((left?.residents ?? 0)).toBeLessThan(before!.residents);
    expect(none.who!.moved.any).toBeNull();
  });

  it('reports nothing for a group with too few residents, and nothing without the fields', () => {
    expect(groupDemographics(d.fields, new Float32Array(d.n))).toBeNull();
    const out = whoRetreats(hazardTown(), p, r.domain, r.retreat as never, r.residents, () => 0);
    expect(out).toBeNull();
  });

  it('is only reported for sprawl repair', () => {
    for (const plan of ['clean', 'growth'] as const) {
      const other = runSimulation(d, params((q) => { q.plan = plan; q.retreat.flood = 1; }));
      expect(other.who).toBeUndefined();
    }
  });

  it('weights the income band by residents', () => {
    const band = incomeBand([{ v: 10, w: 1 }, { v: 20, w: 1 }, { v: 30, w: 8 }]);
    expect(band).toEqual({ incomeLow: 30, incomeMedian: 30, incomeHigh: 30 });
    expect(incomeBand([])).toEqual({ incomeLow: 0, incomeMedian: 0, incomeHigh: 0 });
    expect(incomeBand([{ v: 1, w: 1 }, { v: 2, w: 1 }, { v: 3, w: 1 }, { v: 4, w: 1 }])).toEqual({ incomeLow: 1, incomeMedian: 2, incomeHigh: 3 });
  });
});

describe('who retreats: the panel rows', () => {
  const d = withAcs();
  const r = runSimulation(d, params((q) => { q.retreat.flood = 0.5; q.retreat.fire = 0.5; q.retreat.nuisance = 0.5; }));

  it('shows the city, each hazard that moved anyone, and all together', () => {
    const labels = whoRows(r.who!).map((x) => x.label);
    expect(labels[0]).toBe('Whole city today');
    expect(labels.filter((l) => l.startsWith('Moved by')).length).toBeGreaterThan(1);
    expect(labels).toContain('All residents moved');
  });

  it('builds a table with the help text, and nothing for another plan or no fields', () => {
    expect(whoBlock(r).length).toBe(4);
    expect(HELP.whoRetreats.text).toMatch(/block-group estimates/);
    expect(HELP.whoRetreats.text).toMatch(/margin of error/);
    expect(HELP.whoRetreats.text).toMatch(/never shown for a single cell/);
    expect(whoBlock({ ...r, plan: 'clean' })).toEqual([]);
    expect(whoBlock(runSimulation(hazardTown(), params()))).toEqual([]);
  });

  it('formats an income band, or a dash when none is known', () => {
    const g = { residents: 100, renterShare: 0.5, burdenedShare: 0.5, detachedShare: 0.5 };
    expect(incomeText({ ...g, incomeLow: 70_400, incomeMedian: 94_000, incomeHigh: 130_000 })).toBe('$94K ($70K\u2013$130K)');
    expect(incomeText({ ...g, incomeLow: 0, incomeMedian: 0, incomeHigh: 0 })).toBe('\u2013');
  });
});

describe('who retreats: a shipped city', () => {
  const boulder = realCity('boulder');
  const without = { ...boulder, fields: Object.fromEntries(Object.entries(boulder.fields).filter(([k]) => !k.startsWith('acs_'))) } as CellData;

  it('carries the ACS fields, with households that add up to a believable city', () => {
    expect(hasDemographics(boulder.fields)).toBe(true);
    const f = boulder.fields;
    let households = 0, pop = 0;
    for (let i = 0; i < boulder.n; i++) { households += f.acs_owner[i] + f.acs_renter[i]; pop += f.pop0[i]; }
    expect(pop / households).toBeGreaterThan(1.5);
    expect(pop / households).toBeLessThan(3.5);
  });

  it('changes nothing at the default settings, and reports the three shares in range', () => {
    const a = runSimulation(without, params());
    const b = runSimulation(boulder, params());
    expect(strip(b)).toBe(strip(a));
    expect(a.who).toBeUndefined();
    for (const g of [b.who!.city!, b.who!.left.flood].filter(Boolean)) {
      for (const v of [g!.renterShare, g!.burdenedShare, g!.detachedShare]) { expect(v).toBeGreaterThanOrEqual(0); expect(v).toBeLessThanOrEqual(1); }
      expect(g!.incomeMedian).toBeGreaterThan(20_000);
    }
  });
});
