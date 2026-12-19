import { describe, expect, it } from 'vitest';
import { exposureLines, hazardCell } from '../src/sim/hazards';
import { HAZARD_FLOOD, HAZARD_FLOOD_LABELS } from '../src/scene/palette';
import { floodComparison } from '../src/sim/compare';
import { RESTORE_EFFECT, mitigatedCells } from '../src/sim/mitigate';
import { runSimulation } from '../src/sim/model';
import { applyProfile, assignInPlace, defaultParams } from '../src/sim/presets';
import { Sector, type CellData } from '../src/types';
import { calibratedCells } from '../src/sim/calibrate';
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
type Measure = 'channel' | 'levee' | 'detention' | 'fill' | 'restoration';
const withMit = (reduction: number, measure: Measure = 'channel', extra: { leveeFails?: boolean; penalty?: number; fillOrder?: 'populated' | 'farthest' } = {}) =>
  params((p) => { p.mitigation = { measure, reduction, leveeFails: false, penalty: 0.25, fillOrder: 'populated', ...extra }; });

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
    const both = runSimulation(d, params((q) => { retreat(q); q.mitigation = { measure: 'channel', reduction: 0.5, leveeFails: false, penalty: 0.25, fillOrder: 'populated' }; }));
    expect(only.retreatedResidents).toBeGreaterThan(0);
    expect(both.retreatedResidents).toBeLessThan(only.retreatedResidents);
    expect(both.proposed.mitigatedHa).toBeGreaterThan(0);
    expect(both.proposed.floodResidents).toBeLessThanOrEqual(only.baseline.floodResidents);
  });

  it('feeds the clean slate the same mitigated extents', () => {
    const base = runSimulation(d, params((q) => { q.plan = 'clean'; q.retreat.flood = 1; q.exposure.flood = '100yr'; }));
    const mit = runSimulation(d, params((q) => { q.plan = 'clean'; q.retreat.flood = 1; q.exposure.flood = '100yr'; q.mitigation = { measure: 'channel', reduction: 1, leveeFails: false, penalty: 0.25, fillOrder: 'populated' }; }));
    expect(mit.proposed.mitigatedHa).toBeGreaterThan(0);
    expect(mit.proposed.floodResidents).toBeLessThanOrEqual(base.proposed.floodResidents);
  });

  const MEASURES: Measure[] = ['channel', 'levee', 'detention', 'fill', 'restoration'];
  const fw = (c: CellData) => Array.from(c.fields.flood_fw);

  it('every measure is monotone in the reduction and leaves the floodway alone', () => {
    const t = withLand();
    for (const measure of MEASURES) {
      let prev = total(t.fields.flood_100);
      for (const r of [0.1, 0.2, 0.3]) {
        const m = mitigatedCells(t, withMit(r, measure));
        const now = total(m.fields.flood_100);
        expect(now, `${measure} ${r}`).toBeLessThan(prev);
        prev = now;
        expect(fw(m)).toEqual(fw(t));
        for (let i = 0; i < t.n; i++) expect(m.fields.flood_100[i]).toBeGreaterThanOrEqual(0);
      }
    }
  });

  it('detention turns whole unbuilt, unmapped cells near the channel into open space (sector O-2)', () => {
    const t = withLand();
    const m = mitigatedCells(t, withMit(0.1, 'detention'));
    const mit = m.mitigation!;
    const cells = Array.from(mit.basin).flatMap((v, i) => (v > 0 ? [i] : []));
    expect(cells.length).toBe(Math.ceil(0.3 * 0.1 * (total(t.fields.flood_100) + total(t.fields.flood_500))));
    for (const i of cells) {
      expect(t.fields.pop0[i]).toBe(0);
      expect(t.fields.flood_fw[i] + t.fields.flood_100[i] + t.fields.flood_500[i]).toBe(0);
      expect(m.fields.open[i]).toBe(1);
      expect(t.fields.d_stream_min[i]).toBeLessThanOrEqual(2000);
    }
    // Highest ground first.
    const minIn = Math.min(...cells.map((i) => t.fields.elev[i]));
    for (let i = 0; i < t.n; i++) if (landOk(t, i) && !cells.includes(i)) expect(t.fields.elev[i]).toBeLessThanOrEqual(minIn);
    expect(mit.achieved).toBe(1);
    const r = runSimulation(t, withMit(0.1, 'detention'));
    for (const i of cells) expect(r.sector[i]).toBe(Sector.O2);
    expect(r.proposed.detentionHa).toBeCloseTo((cells.length * 100 * 100) / 10_000, 6);
    // Every plan keeps the basins open.
    for (const plan of ['clean', 'growth'] as const) {
      const q = runSimulation(t, params((x) => { x.plan = plan; x.mitigation = { measure: 'detention', reduction: 0.1, leveeFails: false, penalty: 0.25, fillOrder: 'populated' }; }));
      for (const i of cells) expect(q.newFloor[i]).toBe(0);
    }
  });

  it('detention scales the reduction down when too little land fits, and reports it', () => {
    const t = withLand();
    const m = mitigatedCells(t, withMit(1, 'detention'));
    const mit = m.mitigation!;
    const land = Array.from({ length: t.n }, (_, i) => i).filter((i) => landOk(t, i)).length;
    expect(land).toBeGreaterThan(0);
    expect(mit.achieved).toBeLessThan(1);
    expect(mit.achieved).toBeCloseTo(land / (0.3 * (total(t.fields.flood_100) + total(t.fields.flood_500))), 6);
    expect(total(mit.basin)).toBe(land);
    expect(total(m.fields.flood_100)).toBeCloseTo(total(t.fields.flood_100) * (1 - mit.achieved), 3);
    expect(runSimulation(t, withMit(1, 'detention')).proposed.mitigationAchieved).toBeCloseTo(mit.achieved, 6);
    // No land at all: nothing removed.
    const none = mitigatedCells(d, withMit(0.5, 'detention'));
    expect(none.mitigation!.achieved).toBe(0);
    expect(total(none.fields.flood_100)).toBe(total(d.fields.flood_100));
  });

  it('fill raises the farthest 100-year cells first and pushes some 500-year land into the 100-year extent', () => {
    const m = mitigatedCells(d, withMit(0.5, 'fill', { fillOrder: 'farthest' }));
    const mit = m.mitigation!;
    const removed = total(mit.removed100);
    expect(removed).toBeCloseTo(0.5 * total(d.fields.flood_100), 3);
    // The farthest 100-year cells (highest d_stream_min) are raised before the nearer ones.
    const raised = Array.from(mit.removed100).flatMap((v, i) => (v > 0 ? [i] : []));
    const kept = Array.from(d.fields.flood_100).flatMap((v, i) => (v > 0 && !(mit.removed100[i] > 0) ? [i] : []));
    const minRaised = Math.min(...raised.map((i) => d.fields.d_stream_min[i]));
    for (const i of kept) expect(d.fields.d_stream_min[i]).toBeLessThanOrEqual(minRaised);
    // 15% of the footprint pushes the nearest 500-year cells into the 100-year extent.
    expect(total(mit.added100)).toBeCloseTo(0.15 * removed, 3);
    expect(total(m.fields.flood_500)).toBeCloseTo(total(d.fields.flood_500) - 0.15 * removed, 3);
    expect(total(m.fields.flood_100)).toBeCloseTo(total(d.fields.flood_100) - removed + 0.15 * removed, 3);
    for (let i = 0; i < d.n; i++) if (mit.added100[i] > 0) expect(d.fields.flood_500[i]).toBeGreaterThan(0);
    // Volume = footprint x 0.6 m; residual risk remains on the raised land.
    expect(mit.fillM3).toBeCloseTo(removed * 100 * 100 * 0.6, 3);
    expect(total(mit.residual)).toBeCloseTo(removed, 3);
  });

  it('levee failure restores the mapped extents and reports who is exposed again', () => {
    const held = runSimulation(d, withMit(1, 'levee'));
    const failed = runSimulation(d, withMit(1, 'levee', { leveeFails: true }));
    const base = runSimulation(d, params());
    const m = mitigatedCells(d, withMit(1, 'levee', { leveeFails: true }));
    expect(Array.from(m.fields.flood_100)).toEqual(Array.from(d.fields.flood_100));
    expect(total(m.mitigation!.residual)).toBe(0);
    expect(held.proposed.leveeAgainResidents).toBe(0);
    expect(failed.proposed.leveeAgainResidents).toBeGreaterThan(0);
    expect(failed.proposed.floodResidents).toBeGreaterThan(held.proposed.floodResidents);
    expect(failed.proposed.floodResidents).toBeGreaterThanOrEqual(base.proposed.floodResidents - 1e-6);
    expect(failed.proposed.mitigatedHa).toBe(0);
    // The toggle changes nothing for other measures.
    expect(mitigatedCells(d, withMit(0.5, 'channel', { leveeFails: true })).mitigation!.failed).toBe(false);
  });

  it('prices each measure as a relative cost index that grows with the reduction', () => {
    const cost = (r: number, k: Measure) => mitigatedCells(withLand(), withMit(r, k)).mitigation!.cost;
    for (const k of MEASURES) {
      expect(cost(0.1, k), k).toBeGreaterThan(0);
      expect(cost(0.3, k), k).toBeGreaterThan(cost(0.1, k));
    }
    const m = mitigatedCells(d, withMit(0.5, 'fill')).mitigation!;
    expect(m.cost).toBe(Math.round(m.fillM3 / 1000));
    const ch = mitigatedCells(d, withMit(0.5, 'channel')).mitigation!;
    expect(ch.channelKm).toBeCloseTo(0.5 * 3, 6); // 30 cells of channel at 100 m
    expect(runSimulation(d, withMit(0.5, 'channel')).proposed.mitigationCost).toBe(ch.cost);
    expect(runSimulation(d, params()).proposed.mitigationCost).toBe(0);
  });

  it('weighs residual-risk land with the mitigation penalty', () => {
    const run = (penalty: number) => runSimulation(d, withMit(1, 'channel', { penalty }));
    const zero = run(0), some = run(0.5), full = run(1);
    const onMitigated = (r: typeof zero) => {
      const res = mitigatedCells(d, withMit(1)).mitigation!.residual;
      let s = 0;
      for (let k = 0; k < d.n; k++) if (res[k] > 0.5) s += r.newFloor[k];
      return s;
    };
    expect(onMitigated(some)).toBeLessThanOrEqual(onMitigated(zero));
    expect(onMitigated(full)).toBeLessThanOrEqual(onMitigated(some));
    expect(onMitigated(full)).toBeLessThan(onMitigated(zero));
    // The effect shows in new homes on mitigated land, not in the totals, which follow the growth target.
    expect(zero.proposed.mitigatedNewHomes).toBeGreaterThan(0);
    expect(some.proposed.mitigatedNewHomes).toBeLessThan(zero.proposed.mitigatedNewHomes);
    expect(full.proposed.mitigatedNewHomes).toBeLessThanOrEqual(some.proposed.mitigatedNewHomes);
    expect(full.proposed.mitigatedNewHomes).toBeLessThan(0.5 * zero.proposed.mitigatedNewHomes);
    expect(Math.abs(full.proposed.homes - zero.proposed.homes)).toBeLessThan(0.01 * zero.proposed.homes);
    expect(runSimulation(d, params()).proposed.mitigatedNewHomes).toBe(0);
    expect(new Set(['channel', 'levee', 'detention', 'fill', 'restoration']).has(defaultParams(null).mitigation.measure)).toBe(true);
    expect(defaultParams(null).mitigation).toMatchObject({ reduction: 0, leveeFails: false, penalty: 0.25, fillOrder: 'populated' });
  });

  it('keeps the same calibrated copy across runs so the mitigation cache hits', () => {
    const cal = { ...d, manifest: { ...d.manifest, census2020: 40_000 } };
    const p = params((q) => { q.calibrateCensus = true; q.mitigation = { measure: 'channel', reduction: 0.5, leveeFails: false, penalty: 0.25, fillOrder: 'populated' }; });
    const a = calibratedCells(cal, p), b = calibratedCells(cal, p);
    expect(b).toBe(a);
    expect(b.fields).toBe(a.fields);
    expect(a.fields.pop0).not.toBe(cal.fields.pop0);
    expect(mitigatedCells(b, p)).toBe(mitigatedCells(a, p));
    // A different scale gives a new copy; the shared arrays stay untouched.
    const other = calibratedCells({ ...cal, manifest: { ...cal.manifest, census2020: 50_000 } }, p);
    expect(other).not.toBe(a);
    expect(calibratedCells(cal, p)).toBe(calibratedCells(cal, p));
  });

  it('assignInPlace keeps the mitigation settings the controls hold on to', () => {
    const p = params((q) => { q.mitigation.measure = 'fill'; q.mitigation.reduction = 0.4; });
    const held = p.mitigation;
    assignInPlace(p, applyProfile(p, 'optimistic_courtyard_city', 120_000));
    expect(p.mitigation).toBe(held);
    expect(held).toMatchObject({ measure: 'fill', reduction: 0.4, leveeFails: false, penalty: 0.25, fillOrder: 'populated' });
  });
});

/** The town with an unbuilt, unmapped hill (no residents or jobs in columns 0-3, rows 24-29). */
function withLand(): CellData {
  const t = floodTown();
  const pop0 = new Float32Array(t.fields.pop0);
  const nx = t.manifest.nx;
  for (let i = 0; i < t.n; i++) if (i % nx < 4 && Math.floor(i / nx) > 23) pop0[i] = 0;
  return { ...t, fields: { ...t.fields, pop0 } };
}

const landOk = (c: CellData, i: number): boolean => {
  const f = c.fields;
  return f.pop0[i] <= 0 && f.jobs0[i] <= 0 && f.bldg_cov[i] < 0.05 && f.flood_fw[i] + f.flood_100[i] + f.flood_500[i] <= 0 &&
    f.open[i] + f.water[i] <= 0.6 && f.d_stream_min[i] <= 2000 && f.city[i] >= 0.5;
};

/** The town where the 100-year column nearest the creek (4) is populated and the far column (6) is empty and far away. */
function lopsided(): CellData {
  const t = floodTown();
  const nx = t.manifest.nx;
  const pop0 = new Float32Array(t.fields.pop0), dist = new Float32Array(t.fields.d_stream_min);
  for (let i = 0; i < t.n; i++) {
    const c = i % nx;
    if (c === 4) pop0[i] = 60;
    if (c === 6) { pop0[i] = 0; dist[i] = 900; }
  }
  return { ...t, fields: { ...t.fields, pop0, d_stream_min: dist } };
}

describe('fill trade-off (issue #57)', () => {
  const t = lopsided();

  it('raises the most populated land first by default, and the farthest first on request', () => {
    expect(defaultParams(null).mitigation.fillOrder).toBe('populated');
    const pop = mitigatedCells(t, withMit(0.5, 'fill')).mitigation!;
    const far = mitigatedCells(t, withMit(0.5, 'fill', { fillOrder: 'farthest' })).mitigation!;
    const nx = t.manifest.nx;
    const share = (m: typeof pop, col: number) => { let s = 0; for (let i = 0; i < t.n; i++) if (i % nx === col) s += m.removed100[i]; return s; };
    expect(share(pop, 4)).toBeGreaterThan(0);
    expect(share(pop, 6)).toBe(0);
    expect(share(far, 6)).toBeGreaterThan(0);
    expect(share(far, 4)).toBe(0);
    // Same footprint, volume and cost either way.
    expect(total(pop.removed100)).toBeCloseTo(total(far.removed100), 4);
    expect(pop.cost).toBe(far.cost);
  });

  it('reports residents newly exposed next to those protected; the default leaves fewer exposed than before', () => {
    const base = runSimulation(t, params());
    const pop = runSimulation(t, withMit(0.5, 'fill'));
    const far = runSimulation(t, withMit(0.5, 'fill', { fillOrder: 'farthest' }));
    for (const r of [pop, far]) {
      expect(r.proposed.fillExposedResidents).toBeGreaterThan(0);
      expect(r.proposed.fillExposedHa).toBeGreaterThan(0);
    }
    expect(pop.proposed.mitigatedProtected).toBeGreaterThan(far.proposed.mitigatedProtected);
    expect(pop.proposed.mitigatedProtected).toBeGreaterThan(pop.proposed.fillExposedResidents);
    expect(pop.proposed.floodResidents).toBeLessThan(base.proposed.floodResidents);
    expect(pop.proposed.floodResidents).toBeLessThan(far.proposed.floodResidents);
    // Other measures push nobody in.
    expect(runSimulation(t, withMit(0.5, 'channel')).proposed.fillExposedResidents).toBe(0);
    expect(base.proposed.fillExposedResidents).toBe(0);
  });

  it('shows the displaced land on the hazards map as its own hatched class, with its own legend color', () => {
    const m = mitigatedCells(t, withMit(0.5, 'fill'));
    const mit = m.mitigation!;
    const p = withMit(0.5, 'fill');
    const i = Array.from(mit.added100).findIndex((v) => v > 0.2);
    expect(i).toBeGreaterThanOrEqual(0);
    expect(hazardCell(m.fields, i, p, 0, undefined, mit.residual, mit.added100)?.cls).toBe('displaced');
    // Without the displaced layer the same cell reads as ordinary 100-year land.
    expect(hazardCell(m.fields, i, p, 0, undefined, mit.residual)?.cls).toBe('flood100');
    const lines = exposureLines(m.fields, i, p, undefined, mit);
    expect(lines.some((l) => /displaced by fill/.test(l.label))).toBe(true);
    // The terrain estimate deliberately shares the 100-year blue and is told apart by its stripes.
    const colors = Object.entries(HAZARD_FLOOD).filter(([k]) => k !== 'floodEst').map(([, c]) => c.join());
    expect(new Set(colors).size).toBe(colors.length);
    expect(HAZARD_FLOOD_LABELS.displaced).toMatch(/displaced by fill/);
  });
});

describe('stream restoration (issue #57)', () => {
  const t = withLand();

  it('shrinks the floodplain less than a channel project and never touches the floodway', () => {
    const ch = mitigatedCells(t, withMit(0.4, 'channel'));
    const rs = mitigatedCells(t, withMit(0.4, 'restoration'));
    expect(Array.from(rs.fields.flood_fw)).toEqual(Array.from(t.fields.flood_fw));
    const left = (c: CellData) => total(c.fields.flood_100);
    expect(left(rs)).toBeLessThan(left(t));
    expect(left(rs)).toBeGreaterThan(left(ch));
    expect(left(rs)).toBeCloseTo(left(t) * (1 - 0.4 * RESTORE_EFFECT), 3);
    expect(total(rs.fields.flood_500)).toBeCloseTo(total(t.fields.flood_500) * (1 - 0.4 * RESTORE_EFFECT), 3);
  });

  it('gains greenway: unbuilt land beside the channel becomes open space (sector O-2) in every plan', () => {
    const m = mitigatedCells(t, withMit(0.5, 'restoration')).mitigation!;
    const cells = Array.from(m.basin).flatMap((v, i) => (v > 0 ? [i] : []));
    expect(cells.length).toBeGreaterThan(0);
    expect(m.greenwayHa).toBeCloseTo((cells.length * 100 * 100) / 10_000, 6);
    expect(m.basinHa).toBe(0);
    for (const i of cells) {
      expect(t.fields.pop0[i]).toBe(0);
      expect(t.fields.d_stream_min[i]).toBeLessThanOrEqual(300);
    }
    // More reduction widens the corridor.
    expect(mitigatedCells(t, withMit(1, 'restoration')).mitigation!.greenwayHa).toBeGreaterThan(m.greenwayHa);
    for (const plan of ['repair', 'clean', 'growth'] as const) {
      const r = runSimulation(t, params((x) => { x.plan = plan; x.mitigation = { measure: 'restoration', reduction: 0.5, leveeFails: false, penalty: 0.25, fillOrder: 'populated' }; }));
      for (const i of cells) expect(r.sector[i], plan).toBe(Sector.O2);
      expect(r.proposed.greenwayHa).toBeCloseTo(m.greenwayHa, 6);
      expect(r.proposed.detentionHa).toBe(0);
    }
    const base = runSimulation(t, params());
    const rs = runSimulation(t, withMit(0.5, 'restoration'));
    expect(rs.proposed.greenHa).toBeGreaterThan(base.proposed.greenHa);
  });

  it('has a cost index entry between the cheap and the expensive measures, and leaves residual risk', () => {
    const rs = mitigatedCells(t, withMit(0.5, 'restoration')).mitigation!;
    const ch = mitigatedCells(t, withMit(0.5, 'channel')).mitigation!;
    expect(rs.cost).toBeGreaterThan(0);
    expect(rs.cost).toBeLessThan(ch.cost);
    expect(rs.channelKm).toBeCloseTo(0.5 * 3, 6);
    expect(rs.cost).toBe(Math.round(rs.channelKm * 600 + rs.greenwayHa * 10));
    expect(total(rs.residual)).toBeGreaterThan(0);
    expect(runSimulation(t, withMit(0.5, 'restoration')).proposed.mitigationCost).toBe(rs.cost);
    const cell = Array.from(rs.residual).findIndex((v) => v > 0.5);
    const line = exposureLines(mitigatedCells(t, withMit(0.5, 'restoration')).fields, cell, withMit(0.5, 'restoration'), undefined, rs);
    expect(line.some((l) => /restored stream corridor/.test(l.label))).toBe(true);
  });
});

describe('retreat versus mitigation (issue #57)', () => {
  const t = lopsided();
  const setup = (flood: number, measure: Measure = 'channel') => params((q) => {
    q.retreat.flood = flood; q.exposure.flood = '100yr';
    q.mitigation = { measure, reduction: 0.5, leveeFails: false, penalty: 0.25, fillOrder: 'populated' };
  });

  it('is empty while mitigation is off', async () => {
    const p = params((q) => { q.retreat.flood = 0.5; });
    expect(await floodComparison(t, p, runSimulation(t, p))).toBeNull();
  });

  it('compares retreat alone, the measure alone and both, and reuses the main run for the combined column', async () => {
    const p = setup(0.5);
    const main = runSimulation(t, p);
    const c = (await floodComparison(t, p, main))!;
    expect(c.shareAssumed).toBe(false);
    expect(c.share).toBe(0.5);
    const { retreat, measure, both } = c.columns;
    expect(retreat.relocated).toBeGreaterThan(0);
    expect(retreat.protectedNet).toBe(0);
    expect(retreat.cost).toBeNull();
    expect(retreat.residual).toBe(0);
    expect(measure.relocated).toBe(0);
    expect(measure.protectedNet).toBeGreaterThan(0);
    expect(measure.cost).toBe(main.proposed.mitigationCost);
    expect(measure.residual).toBeGreaterThan(0);
    expect(both.relocated).toBeGreaterThan(0);
    expect(both.relocated).toBeLessThan(retreat.relocated); // retreat sees the shrunken extent
    expect(both.cost).toBe(measure.cost);
    expect(both.relocated).toBe(main.retreat.flood);
    expect(both.stillExposed).toBe(main.proposed.floodResidents);
    expect(both.stillExposed).toBeLessThanOrEqual(retreat.stillExposed);
    expect(both.stillExposed).toBeLessThanOrEqual(measure.stillExposed);
  });

  it('assumes half the residents when flood retreat is off, and counts fill net of the residents it newly exposes', async () => {
    const p = setup(0, 'fill');
    const c = (await floodComparison(t, p, runSimulation(t, p)))!;
    expect(c.shareAssumed).toBe(true);
    expect(c.share).toBe(0.5);
    expect(c.columns.retreat.relocated).toBeGreaterThan(0);
    const m = runSimulation(t, { ...p, retreat: { ...p.retreat, flood: 0 } }).proposed;
    expect(c.columns.measure.protectedNet).toBeCloseTo(m.mitigatedProtected - m.fillExposedResidents, 6);
  });

  it('gives way when a newer request arrives', async () => {
    const p = setup(0.5);
    let calls = 0;
    expect(await floodComparison(t, p, runSimulation(t, p), async () => ++calls < 2)).toBeNull();
  });
});
