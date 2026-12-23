import { describe, expect, it } from 'vitest';
import { CI_THRESHOLD, civicExempt, civicKept, civicKind, isCivic } from '../src/sim/civic';
import { runSimulation } from '../src/sim/model';
import { CIVIC_KEEP, planSites, type Site } from '../src/scene/redevelop';
import { SECTOR_COLORS, SECTOR_LABELS } from '../src/scene/palette';
import { Sector, type CellData, type FieldName, type Params } from '../src/types';
import { params, town } from './fixtures';

/** The synthetic town with civic land: a campus block (rows 8-11, columns 18-21), a hospital on the creek's
 *  floodway (5, 10), a school on the outlying sprawl (25, 25), a cell near the center (14, 12), and a cell
 *  that is 30% civic (22, 8). Each holds residents and jobs. */
function civicTown(withCivic = true): CellData {
  const d = town();
  const { nx } = d.manifest;
  const fields = { ...d.fields } as Record<FieldName, Float32Array>;
  fields.civic = new Float32Array(d.n);
  fields.civic_kind = new Float32Array(d.n);
  const mark = (c: number, r: number, share: number, kind: number) => {
    const i = r * nx + c;
    fields.civic[i] = share;
    fields.civic_kind[i] = kind;
    fields.pop0[i] = 40;
    fields.jobs0[i] = 25;
    fields.parking[i] = 0.3;
    fields.floor_nonres[i] = 1500;
  };
  for (let r = 8; r < 12; r++) for (let c = 18; c < 22; c++) mark(c, r, 1, 1);
  mark(5, 10, 0.9, 2);
  mark(25, 25, 0.6, 1);
  mark(14, 12, 1, 3);
  mark(22, 8, 0.3, 3);
  return withCivic ? { ...d, fields, manifest: { ...d.manifest, fields: [...d.manifest.fields, 'civic', 'civic_kind'] } } : d;
}

const at = (d: CellData, c: number, r: number) => r * d.manifest.nx + c;
const civicCells = (d: CellData) => Array.from({ length: d.n }, (_, i) => i).filter((i) => isCivic(d.fields, i));

/** Settings that push every removal and every build as hard as the model allows. */
const everything = (p: Params) => {
  p.targetResidents = 400_000;
  p.retreat = { flood: 1, fire: 1, nuisance: 1 };
  p.consolidation = 1;
  p.parkingReform = 1;
  p.concentration = 1;
  p.penalties.school.weight = 0; // the older school protection off: civic land is kept anyway
};

describe('civic and institutional land helpers (#135)', () => {
  it('a cell at the threshold is civic; below it only the civic share is exempt', () => {
    const d = civicTown();
    expect(isCivic(d.fields, at(d, 18, 8))).toBe(true);
    expect(civicExempt(d.fields, at(d, 18, 8))).toBe(1);
    expect(isCivic(d.fields, at(d, 22, 8))).toBe(false);
    expect(civicExempt(d.fields, at(d, 22, 8))).toBeCloseTo(0.3);
    expect(CI_THRESHOLD).toBe(0.5);
    expect(civicKind(d.fields, at(d, 5, 10))).toBe('health care');
    expect(civicKind(d.fields, at(d, 1, 1))).toBeNull();
  });

  it('bundles without the layer report none', () => {
    const d = civicTown(false);
    expect(civicCells(d)).toEqual([]);
    expect(civicKept(d)).toBeNull();
  });
});

describe('civic land is kept as it is in sprawl repair', () => {
  const d = civicTown();
  const ci = civicCells(d);
  const run = (over: (p: Params) => void) => runSimulation(d, params(over));

  it('has civic cells in the fixture', () => expect(ci.length).toBeGreaterThan(15));

  for (const [name, over] of [
    ['defaults', () => {}],
    ['every removal and every build at full', everything],
    ['buildout', (p: Params) => { p.growthMode = 'buildout'; }],
    ['population decline', (p: Params) => { p.targetResidents = -40_000; }],
    ['dispersal', (p: Params) => { p.consolidation = -1; p.targetResidents = 5000; }],
    // The overlays (#126-#129) respect civic land too: right-sizing never ranks or empties it.
    ['every overlay on, right-sizing a large share', (p: Params) => {
      p.rightsize = { on: true, threshold: 0.6, reuse: 'mixed' };
      p.water = { ...p.water, on: true }; p.street = { ...p.street, on: true, mode: 'superblocks' }; p.access = { ...p.access, on: true };
    }],
    ['every overlay on with a population decline', (p: Params) => {
      p.targetResidents = -40_000;
      p.rightsize = { on: true, threshold: 0.6, reuse: 'green' };
      p.water = { ...p.water, on: true }; p.street = { ...p.street, on: true }; p.access = { ...p.access, on: true };
    }],
  ] as [string, (p: Params) => void][]) {
    it(`civic cells gain no floor area and lose nothing: ${name}`, () => {
      const r = run(over);
      for (const i of ci) {
        expect(r.newFloor[i], `new floor in cell ${i}`).toBe(0);
        expect(r.lostResidents[i], `residents lost in cell ${i}`).toBe(0);
        expect(r.lostFloor[i]).toBe(0);
        expect(r.residents[i]).toBeCloseTo(d.fields.pop0[i], 4);
        expect(r.sector[i]).toBe(Sector.CI);
        expect(r.parkingRecovered?.[i] ?? 0).toBe(0);
      }
    });
  }

  it('the same cells are not kept when the bundle has no civic layer', () => {
    const r = runSimulation(civicTown(false), params(everything));
    expect(ci.some((i) => r.newFloor[i] > 0 || r.lostResidents[i] > 0)).toBe(true);
  });

  it('a partly civic cell exempts only its civic share', () => {
    const i = at(d, 22, 8);
    const plain = runSimulation(civicTown(false), params((p) => { p.targetResidents = 400_000; }));
    const r = run((p) => { p.targetResidents = 400_000; });
    expect(plain.newFloor[i]).toBeGreaterThan(0);
    expect(r.newFloor[i]).toBeLessThan(plain.newFloor[i]);
    expect(r.newFloor[i]).toBeGreaterThan(0);
    expect(r.sector[i]).not.toBe(Sector.CI);
    const x = run(everything);
    expect(x.lostResidents[i]).toBeLessThanOrEqual(d.fields.pop0[i] * 0.7 + 1e-4);
  });

  it('a hospital in the floodway keeps its residents under retreat, and the plan relocates fewer', () => {
    const i = at(d, 5, 10);
    const noCivic = runSimulation(civicTown(false), params((p) => { p.retreat = { flood: 1, fire: 0, nuisance: 0 }; }));
    const r = run((p) => { p.retreat = { flood: 1, fire: 0, nuisance: 0 }; });
    expect(noCivic.lostResidents[i]).toBeGreaterThan(0);
    expect(r.lostResidents[i]).toBeLessThanOrEqual(d.fields.pop0[i] * 0.1 + 1e-4);
    expect(r.retreatedResidents).toBeLessThan(noCivic.retreatedResidents);
  });

  it('adds a zero civic field with no change at all', () => {
    const base = civicTown(false);
    const zero = { ...base, fields: { ...base.fields, civic: new Float32Array(base.n) } };
    const a = runSimulation(base, params((p) => { p.targetResidents = 3000; }));
    const b = runSimulation(zero, params((p) => { p.targetResidents = 3000; }));
    expect(b.proposed).toEqual(a.proposed);
    expect(Array.from(b.newFloor)).toEqual(Array.from(a.newFloor));
    expect(Array.from(b.sector)).toEqual(Array.from(a.sector));
  });

  it('the campus domain is the civic land when the layer is present', () => {
    const r = run(() => {});
    for (const i of ci) expect(r.domain[i]).toBe(5); // Domain.Campus
  });
});

describe('civic land is kept as it is in a clean slate and a grown city', () => {
  const d = civicTown();
  const ci = civicCells(d);
  for (const plan of ['clean', 'growth'] as const) {
    for (const keep of [true, false]) {
      it(`${plan}${plan === 'clean' ? ` (keep infrastructure ${keep})` : ''}: no new floor, residents and jobs stay`, () => {
        if (plan === 'growth' && !keep) return;
        const r = runSimulation(d, params((p) => {
          p.plan = plan;
          p.targetResidents = 2000;
          p.clean.keepInfrastructure = keep;
        }));
        for (const i of ci) {
          expect(r.newFloor[i]).toBe(0);
          expect(r.sector[i]).toBe(Sector.CI);
          expect(r.residents[i]).toBeCloseTo(d.fields.pop0[i], 4);
        }
        const kept = civicKept(d)!;
        expect(r.proposed.population).toBeGreaterThanOrEqual(kept.totalPop - 1e-3);
        expect(r.proposed.jobs).toBeGreaterThanOrEqual(kept.totalJobs - 1e-3);
      });
    }
  }

  it('housing the same people: the new city places what the civic land does not hold', () => {
    const plain = runSimulation(civicTown(false), params((p) => { p.plan = 'clean'; p.targetResidents = 2000; }));
    const r = runSimulation(d, params((p) => { p.plan = 'clean'; p.targetResidents = 2000; }));
    const kept = civicKept(d)!;
    const total = (x: typeof r) => Array.from(x.residents).reduce((s, v) => s + v, 0);
    expect(total(r)).toBeCloseTo(total(plain), -1);
    expect(total(r) - total(plain)).toBeLessThan(kept.totalPop * 0.2);
  });
});

describe('block-scale redevelopment never replaces civic blocks (#119)', () => {
  const sites = (civic: number): Site[] => Array.from({ length: 6 }, (_, k) => ({
    id: k, district: 0, area: 10_000, use: 'residential' as Site['use'], score: 1 - k * 0.1, floor: 8000, civic: k === 0 ? civic : 0,
  }));

  it('a block in a cell with civic land is kept as built, where the same block is otherwise redeveloped', () => {
    const plain = planSites(sites(0), 1)[0];
    const civic = planSites(sites(0.4), 1)[0];
    expect(plain.kept && plain.redevelop).toBe(true);
    expect(civic.kept).toBe(true);
    expect(civic.redevelop).toBe(false);
    expect(civic.form).not.toBe('block');
    expect(CIVIC_KEEP).toBeGreaterThan(0);
  });

  it('is unchanged without civic land', () => {
    expect(planSites(sites(0), 1)).toEqual(planSites(sites(0).map((s) => ({ ...s, civic: undefined })), 1));
  });
});

describe('sector map', () => {
  it('has a CI class with a label and a color that is neither red nor the new-development green', () => {
    expect(Sector.CI).toBe(9);
    expect(SECTOR_LABELS[9]).toMatch(/Civic/);
    const hex = SECTOR_COLORS[9];
    const [r, g, b] = [1, 3, 5].map((k) => parseInt(hex.slice(k, k + 2), 16));
    // Hue (degrees): outside the red family (under 20 or over 330) and the green family (90 to 170). It is a dark
    // brown (#133's ramp took the slate blues for O-2 and G-5).
    const mx = Math.max(r, g, b), mn = Math.min(r, g, b), dd = mx - mn;
    const hue = dd === 0 ? 0 : mx === r ? ((((g - b) / dd) % 6) + 6) % 6 * 60 : mx === g ? ((b - r) / dd + 2) * 60 : ((r - g) / dd + 4) * 60;
    expect(hue < 20 || hue > 330).toBe(false);
    expect(hue >= 90 && hue <= 170).toBe(false);
    expect(Object.values(SECTOR_COLORS).filter((c) => c === hex)).toHaveLength(1);
  });
});
