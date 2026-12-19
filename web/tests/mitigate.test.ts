import { describe, expect, it } from 'vitest';
import { exposureLines, hazardCell } from '../src/sim/hazards';
import { mitigatedCells } from '../src/sim/mitigate';
import { runSimulation } from '../src/sim/model';
import type { CellData } from '../src/types';
import { params, town } from './fixtures';

/** The synthetic town with a 500-year band (columns 2-3 and 7-8) beside its 100-year band (4 and 6). */
function floodTown(): CellData {
  const d = town();
  const nx = d.manifest.nx;
  const f500 = new Float32Array(d.n);
  for (let i = 0; i < d.n; i++) {
    const c = i % nx;
    if (c === 2 || c === 3 || c === 7 || c === 8) f500[i] = 1;
  }
  return { ...d, fields: { ...d.fields, flood_500: f500 } };
}

const total = (a: Float32Array) => a.reduce((s, v) => s + v, 0);
const withMit = (reduction: number, measure: 'channel' | 'levee' = 'channel') =>
  params((p) => { p.mitigation = { measure, reduction }; });

describe('flood mitigation', () => {
  const d = floodTown();

  it('at zero reduction returns the city untouched and reproduces every result', () => {
    expect(mitigatedCells(d, withMit(0))).toBe(d);
    const base = runSimulation(d, params());
    const zero = runSimulation(d, withMit(0));
    expect(zero.proposed).toEqual(base.proposed);
    expect(zero.baseline).toEqual(base.baseline);
    expect(Array.from(zero.newFloor)).toEqual(Array.from(base.newFloor));
    expect(zero.proposed.mitigatedHa).toBe(0);
    expect(zero.proposed.floodResidentsBefore).toBe(zero.proposed.floodResidents);
  });

  it('shrinks the 100- and 500-year extents monotonically with intensity', () => {
    let prev100 = total(d.fields.flood_100), prev500 = total(d.fields.flood_500);
    let prevRes = 0;
    for (const r of [0.25, 0.5, 0.75, 1]) {
      const m = mitigatedCells(d, withMit(r));
      const a = total(m.fields.flood_100), b = total(m.fields.flood_500);
      expect(a).toBeLessThan(prev100);
      expect(b).toBeLessThan(prev500);
      expect(a).toBeCloseTo(total(d.fields.flood_100) * (1 - r), 3);
      expect(total(m.mitigation!.residual)).toBeGreaterThan(prevRes);
      prev100 = a; prev500 = b; prevRes = total(m.mitigation!.residual);
    }
    expect(prev100).toBeCloseTo(0, 3);
  });

  it('never shrinks the regulatory floodway and takes the land nearest the channel first', () => {
    const m = mitigatedCells(d, withMit(0.5));
    expect(Array.from(m.fields.flood_fw)).toEqual(Array.from(d.fields.flood_fw));
    const nx = d.manifest.nx;
    // The 500-year band nearest the creek (columns 3 and 7) goes before the far one (2 and 8).
    const rem = (c: number) => m.mitigation!.removed500[c];
    expect(rem(3)).toBeGreaterThanOrEqual(rem(2));
    expect(rem(7)).toBeGreaterThanOrEqual(rem(8));
    expect(rem(3) + rem(7)).toBeGreaterThan(0);
    // Never removes more than a cell holds.
    for (let i = 0; i < d.n; i++) {
      expect(m.fields.flood_100[i]).toBeGreaterThanOrEqual(0);
      expect(m.fields.flood_500[i]).toBeGreaterThanOrEqual(0);
    }
    expect(nx).toBe(30);
  });

  it('levees take land out of the 100-year extent only', () => {
    const m = mitigatedCells(d, withMit(1, 'levee'));
    expect(total(m.fields.flood_100)).toBeCloseTo(0, 3);
    expect(Array.from(m.fields.flood_500)).toEqual(Array.from(d.fields.flood_500));
  });

  it('counts mitigated land as residual risk, not as safe', () => {
    const r = runSimulation(d, withMit(1));
    const p = r.proposed;
    expect(p.floodResidents).toBeLessThan(r.baseline.floodResidents);
    expect(p.mitigatedHa).toBeGreaterThan(0);
    expect(p.mitigatedResidents).toBeGreaterThan(0);
    // Before mitigation the metric reads as today's mapped floodplain would for the same residents.
    expect(p.floodResidentsBefore).toBeGreaterThanOrEqual(p.floodResidents);
    // Floodplain residents after + residents moved into residual risk cover what was mapped before (floodway included).
    expect(p.floodResidents + p.mitigatedResidents).toBeGreaterThanOrEqual(p.floodResidentsBefore - 1e-3);
    // The baseline ("today") is measured on the map as is.
    expect(r.baseline.mitigatedHa).toBe(0);
  });

  it('shows residual risk on the hazards map and in the inspector, and lets homes come to mitigated land', () => {
    const p = withMit(1);
    const m = mitigatedCells(d, p);
    const nx = d.manifest.nx;
    const i = 10 * nx + 4; // a 100-year column cell, fully mitigated
    const cell = hazardCell(m.fields, i, p, 0, undefined, m.mitigation!.residual);
    expect(cell?.cls).toBe('mitigated');
    expect(exposureLines(m.fields, i, p, undefined, m.mitigation).some((l) => /Mitigated: residual risk/.test(l.label) )).toBe(true);
    // A mapped floodplain cell still reads as flood.
    expect(hazardCell(d.fields, i, p, 0)?.cls).toBe('flood100');
    const base = runSimulation(d, params());
    const mit = runSimulation(d, p);
    const onFlood = (r: typeof base) => { let s = 0; for (let k = 0; k < d.n; k++) if (d.fields.flood_100[k] > 0.5) s += r.newFloor[k]; return s; };
    expect(onFlood(mit)).toBeGreaterThanOrEqual(onFlood(base));
  });

  it('combines with retreat: both act, and retreat sees the shrunken extent', () => {
    const retreat = (q: ReturnType<typeof params>) => { q.retreat.flood = 1; q.exposure.flood = '100yr'; };
    const only = runSimulation(d, params(retreat));
    const both = runSimulation(d, params((q) => { retreat(q); q.mitigation = { measure: 'channel', reduction: 0.5 }; }));
    expect(only.retreatedResidents).toBeGreaterThan(0);
    expect(both.retreatedResidents).toBeLessThan(only.retreatedResidents);
    expect(both.proposed.mitigatedHa).toBeGreaterThan(0);
    expect(both.proposed.floodResidents).toBeLessThanOrEqual(only.baseline.floodResidents);
  });

  it('feeds the clean slate the same mitigated extents', () => {
    const base = runSimulation(d, params((q) => { q.plan = 'clean'; q.retreat.flood = 1; q.exposure.flood = '100yr'; }));
    const mit = runSimulation(d, params((q) => { q.plan = 'clean'; q.retreat.flood = 1; q.exposure.flood = '100yr'; q.mitigation = { measure: 'channel', reduction: 1 }; }));
    expect(mit.proposed.mitigatedHa).toBeGreaterThan(0);
    expect(mit.proposed.floodResidents).toBeLessThanOrEqual(base.proposed.floodResidents);
  });
});
