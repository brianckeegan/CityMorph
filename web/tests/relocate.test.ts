import { describe, expect, it } from 'vitest';
import { loadCity } from '../../analysis/sensitivity/lib/load';
import { applyParams, cleanParams, diffParams } from '../src/share';
import { cleanExclusions, exposureMaps } from '../src/sim/hazards';
import { classifyDomains } from '../src/sim/domains';
import { runSimulation } from '../src/sim/model';
import { RELOCATE_DEFAULTS, clampParams, defaultParams } from '../src/sim/presets';
import { footprintCells, relocatedCells, relocatedKinds, withRelocation } from '../src/sim/relocate';
import { Domain, type CellData, type FieldName, type Manifest, type Params, RELOCATABLE, type Relocatable, type SimResult } from '../src/types';
import { params, town } from './fixtures';

const sum = (a: ArrayLike<number>) => { let s = 0; for (let i = 0; i < a.length; i++) s += a[i]; return s; };
const same = (a: ArrayLike<number>, b: ArrayLike<number>) => a.length === b.length && Array.from(a as number[]).every((v, i) => v === (b as number[])[i]);

/** The synthetic town with one facility of `kind`: a 5 x 5 footprint in the south-east corner, open grounds, 10 jobs a cell. */
function facilityTown(kind: Relocatable): CellData {
  const d = town();
  const { nx, n } = { nx: d.manifest.nx, n: d.n };
  const lo = `d_${kind}_min` as FieldName, hi = `d_${kind}_max` as FieldName;
  const fields = { ...d.fields } as Record<FieldName, Float32Array>;
  fields[lo] = new Float32Array(n);
  fields[hi] = new Float32Array(n);
  fields.open = Float32Array.from(d.fields.open);
  fields.jobs0 = Float32Array.from(d.fields.jobs0);
  for (let i = 0; i < n; i++) {
    const c = i % nx, r = Math.floor(i / nx);
    const g = Math.hypot(Math.max(0, 25 - c), Math.max(0, 25 - r)) * 100;
    fields[lo][i] = g > 0 ? Math.max(0, g - 50) : 0;
    fields[hi][i] = g > 0 ? g + 50 : 0;
    if (g === 0) { fields.open[i] = 0.8; fields.jobs0[i] = 10; }
  }
  return { ...d, fields, manifest: { ...d.manifest, fields: [...d.manifest.fields, lo, hi] as Manifest['fields'] } };
}

const withKind = (kind: Relocatable, on: boolean, over: (p: Params) => void = () => {}) =>
  params((p) => {
    p.exposure.nuisance[kind] = 300;
    p.exposure.noise = 0;
    p.retreat.nuisance = 1;
    p.relocate[kind] = on;
    over(p);
  });

describe('relocate: settings', () => {
  it('is off for every kind by default, and ports and industry are not offered', () => {
    const p = defaultParams(null, 100_000);
    expect(p.relocate).toEqual({ airport: false, landfill: false, wastewater: false, power: false });
    expect([...RELOCATABLE]).toEqual(['airport', 'landfill', 'wastewater', 'power']);
    expect(Object.keys(p.relocate)).not.toContain('port');
    expect(Object.keys(p.relocate)).not.toContain('industry');
  });

  it('clamps non-booleans and fills in settings an old link lacks', () => {
    const p = defaultParams(null, 100_000);
    (p as unknown as { relocate: unknown }).relocate = { airport: 1, landfill: 'yes', power: true };
    clampParams(p);
    expect(p.relocate).toEqual({ airport: false, landfill: false, wastewater: false, power: true });
    delete (p as unknown as { relocate?: unknown }).relocate;
    clampParams(p);
    expect(p.relocate).toEqual(RELOCATE_DEFAULTS());
  });

  it('travels in a link, and a link with a wrong type is dropped', () => {
    const d = defaultParams(null, 100_000);
    const p = defaultParams(null, 100_000);
    p.relocate.airport = true;
    const diff = diffParams(p, d);
    expect(diff).toEqual({ 'relocate.airport': true });
    const ctx = { targetMax: 1e6, targetMin: 0, width: 1e5, height: 1e5 };
    expect(cleanParams(diff, ctx)).toEqual(diff);
    expect(cleanParams({ 'relocate.airport': 'x', 'relocate.port': true }, ctx)).toEqual({});
    const q = defaultParams(null, 100_000);
    applyParams(q, diff);
    expect(q.relocate.airport).toBe(true);
  });

  it('withRelocation returns the same settings object when nothing is on, and zeroes only the relocated buffers when on', () => {
    const p = defaultParams(null, 100_000);
    expect(withRelocation(p)).toBe(p);
    p.relocate.airport = true;
    p.relocate.power = true;
    const e = withRelocation(p);
    expect(relocatedKinds(p)).toEqual(['airport', 'power']);
    expect(e.exposure.nuisance).toEqual({ ...p.exposure.nuisance, airport: 0, power: 0 });
    expect(e.exposure.noise).toBe(0);
    expect(p.exposure.nuisance.airport).toBe(300); // the user's settings are not touched
    p.relocate.airport = false;
    expect(withRelocation(p).exposure.noise).toBe(p.exposure.noise);
  });
});

describe('relocate: defaults give identical results', () => {
  for (const slug of ['boulder', 'tempe', 'madison']) {
    for (const plan of ['repair', 'clean', 'growth'] as const) {
      it(`${slug}, ${plan}: all switches off match a run with no setting at all`, () => {
        const d = loadCity(slug);
        const mk = () => { const p = defaultParams(d.manifest.blueLine ?? null, d.manifest.baseline.population); p.plan = plan; if (plan === 'growth') p.growth.seeds = 1; return p; };
        const a = runSimulation(d, mk());
        const old = mk();
        delete (old as unknown as { relocate?: unknown }).relocate; // a parameter set from before the setting existed
        const b = runSimulation(d, old);
        expect(a.relocated).toBeUndefined();
        expect(a.proposed).toEqual(b.proposed);
        expect(same(a.newFloor, b.newFloor)).toBe(true);
        expect(same(a.sector, b.sector)).toBe(true);
        expect(same(a.flags, b.flags)).toBe(true);
      });
    }
  }
});

describe('relocate: each kind, on a synthetic bundle', () => {
  for (const kind of RELOCATABLE) {
    describe(kind, () => {
      const d = facilityTown(kind);
      const off = runSimulation(d, withKind(kind, false));
      const on = runSimulation(d, withKind(kind, true));

      it('lifts the buffer from the exposure, the retreat and the metrics', () => {
        expect(off.retreat.nuisance).toBeGreaterThan(0);
        expect(off.baseline.nuisanceResidents).toBeGreaterThan(0);
        expect(off.proposed.nuisanceResidents).toBeCloseTo(0, 3); // a full retreat leaves no one in the buffer
        expect(on.retreat.nuisance).toBe(0);
        expect(on.proposed.nuisanceResidents).toBe(0);
        expect(on.baseline.nuisanceResidents).toBe(off.baseline.nuisanceResidents); // today it is still there
        expect(sum(on.lostResidents)).toBe(0);
      });

      it('turns the footprint into developable land', () => {
        const foot = footprintCells(d, withKind(kind, true));
        expect(sum(foot)).toBe(25);
        const keep = classifyDomains(d, withKind(kind, false));
        const free = classifyDomains(relocatedCells(d, withKind(kind, true)), withKind(kind, true));
        for (let i = 0; i < d.n; i++) {
          if (foot[i]) { expect(keep[i]).toBe(Domain.Preserve); expect(free[i]).not.toBe(Domain.Preserve); } else expect(free[i]).toBe(keep[i]);
        }
      });

      it('reports the land freed, the residents no longer exposed and the jobs at the site', () => {
        const x = on.relocated!;
        expect(off.relocated).toBeUndefined();
        expect(x.kinds).toEqual([kind]);
        expect(x.footprintHa).toBeCloseTo(25, 6); // 25 cells of 1 ha
        expect(x.bufferHa).toBeGreaterThan(0);
        expect(x.jobs).toBe(250);
        expect(x.residentsFreed).toBeCloseTo(off.baseline.nuisanceResidents, 6);
        expect(x.residentsFreed).toBeGreaterThan(0);
        expect(x.byKind[kind]!.footprintHa).toBeCloseTo(25, 6);
        expect(Number.isInteger(x.centersOnFreed)).toBe(true);
      });

      it('leaves the other kinds alone', () => {
        const other = RELOCATABLE.find((k) => k !== kind)!;
        const p = withKind(kind, true, (q) => { q.exposure.nuisance[other] = 300; });
        expect(withRelocation(p).exposure.nuisance[other]).toBe(300);
        expect(withRelocation(p).exposure.nuisance[kind]).toBe(0);
      });
    });
  }

  it('the facility stops weighing on Step 2, so new homes can use the land', () => {
    const d = facilityTown('landfill');
    const off = runSimulation(d, withKind('landfill', false, (p) => { p.retreat.nuisance = 0; p.penalties.nuisance.weight = 1; }));
    const on = runSimulation(d, withKind('landfill', true, (p) => { p.retreat.nuisance = 0; p.penalties.nuisance.weight = 1; }));
    let worse = 0, better = 0;
    for (let i = 0; i < d.n; i++) { if (on.penalty[i] > off.penalty[i] + 1e-6) worse++; if (on.penalty[i] < off.penalty[i] - 1e-6) better++; }
    expect(worse).toBe(0);
    expect(better).toBeGreaterThan(0);
  });

  it('switching every kind on at once is finite', () => {
    const d = facilityTown('airport');
    const r = runSimulation(d, params((p) => { for (const k of RELOCATABLE) p.relocate[k] = true; p.retreat.nuisance = 1; }));
    for (const v of Object.values(r.relocated!)) if (typeof v === 'number') expect(Number.isFinite(v)).toBe(true);
    expect(Object.values(r.proposed).every((v) => typeof v !== 'number' || Number.isFinite(v))).toBe(true);
  });

  it('runs on a clean slate and in growth', () => {
    const d = facilityTown('power');
    for (const plan of ['clean', 'growth'] as const) {
      const off = runSimulation(d, withKind('power', false, (p) => { p.plan = plan; p.growth.seeds = 1; }));
      const on = runSimulation(d, withKind('power', true, (p) => { p.plan = plan; p.growth.seeds = 1; }));
      expect(on.relocated!.footprintHa).toBeCloseTo(25, 6);
      expect(on.proposed.nuisanceResidents).toBeLessThanOrEqual(off.proposed.nuisanceResidents);
    }
  });
});

describe('relocate: the airport on a clean slate', () => {
  it('is no longer kept infrastructure: its footprint is not withheld', () => {
    const d = facilityTown('airport');
    const kept = cleanExclusions(d, withKind('airport', false), true);
    const gone = cleanExclusions(d, withRelocation(withKind('airport', true)), true);
    expect(sum(kept.noBuild)).toBe(25);
    expect(sum(gone.noBuild)).toBe(0);
    expect(sum(gone.noHomes)).toBe(0);
    const off = runSimulation(d, withKind('airport', false, (p) => { p.plan = 'clean'; p.growthMode = 'buildout'; p.retreat.nuisance = 0; }));
    const on = runSimulation(d, withKind('airport', true, (p) => { p.plan = 'clean'; p.growthMode = 'buildout'; p.retreat.nuisance = 0; }));
    const foot = footprintCells(d, withKind('airport', true));
    const built = (r: SimResult) => { let s = 0; for (let i = 0; i < d.n; i++) if (foot[i]) s += r.newFloor[i]; return s; };
    expect(built(off)).toBe(0);
    expect(built(on)).toBeGreaterThan(0);
    expect(on.cleanFit!.bufferHa).toBe(0);
  });

  it('seaports stay kept either way', () => {
    const d = facilityTown('airport');
    const p = withKind('airport', true);
    // A port with the same geometry as the airport is still fixed infrastructure.
    const f = { ...d.fields } as Record<FieldName, Float32Array>;
    f.d_port_min = d.fields.d_airport_min; f.d_port_max = d.fields.d_airport_max;
    p.exposure.nuisance.port = 300;
    expect(sum(cleanExclusions({ ...d, fields: f }, withRelocation(p), true).noBuild)).toBe(25);
  });
});

describe('relocate: Boulder and its airport', () => {
  const d = loadCity('boulder');
  const mk = (on: boolean, over: (p: Params) => void = () => {}) => {
    const p = defaultParams(d.manifest.blueLine ?? null, d.manifest.baseline.population);
    p.relocate.airport = on;
    over(p);
    return clampParams(p);
  };

  it('finds the airport footprint in the bundle', () => {
    expect(sum(footprintCells(d, mk(true)))).toBeGreaterThan(0);
    expect(sum(footprintCells(d, mk(false)))).toBe(0);
  });

  it('takes the airport buffer and noise out of the exposure', () => {
    const before = exposureMaps(d, mk(false)).nuisance, after = exposureMaps(d, withRelocation(mk(true))).nuisance;
    expect(sum(after)).toBeLessThan(sum(before));
    for (let i = 0; i < d.n; i++) expect(after[i]).toBeLessThanOrEqual(before[i]);
  });

  const run = (plan: Params['plan'], on: boolean): SimResult => runSimulation(d, mk(on, (p) => { p.plan = plan; if (plan === 'growth') p.growth.seeds = 1; p.retreat.nuisance = 0.5; }));

  it('repair: reports land, residents and jobs, and retreats fewer residents from nuisances', () => {
    const off = run('repair', false), on = run('repair', true);
    const x = on.relocated!;
    expect(x.footprintHa).toBeGreaterThan(0);
    expect(x.bufferHa + x.footprintHa).toBeGreaterThan(x.footprintHa - 1e-9);
    expect(x.residentsFreed).toBeGreaterThan(0);
    expect(x.jobs).toBeGreaterThanOrEqual(0);
    expect(on.retreat.nuisance).toBeLessThan(off.retreat.nuisance);
    expect(on.proposed.nuisanceResidents).toBeLessThan(off.proposed.nuisanceResidents);
    expect(on.proposed.noiseResidents).toBe(0);
  });

  it('clean slate: the airport grounds are built on', () => {
    const off = run('clean', false), on = run('clean', true);
    const foot = footprintCells(d, mk(true));
    const built = (r: SimResult) => { let s = 0; for (let i = 0; i < d.n; i++) if (foot[i]) s += r.newFloor[i]; return s; };
    expect(built(on)).toBeGreaterThan(built(off));
    expect(on.relocated!.footprintHa).toBeGreaterThan(0);
  });

  it('growth: the buffers lift too', () => {
    const on = run('growth', true), off = run('growth', false);
    expect(on.relocated).toBeDefined();
    const near = (r: SimResult) => d.fields.d_airport_min.reduce((a, v, i) => a + (v <= 0 && d.fields.city[i] > 0.5 ? r.penalty[i] : 0), 0);
    expect(near(on)).toBeLessThan(near(off));
  });
});
