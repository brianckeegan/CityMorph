import { describe, expect, it } from 'vitest';
import { penalties } from '../src/sim/penalty';
import { runSimulation } from '../src/sim/model';
import { FLAG_NO_HOMES, Sector, Zone, type CellData, type FieldName } from '../src/types';
import { params, town } from './fixtures';

const extra = ['d_fire_station_min', 'd_fire_station_max', 'facility', 'school'] as const;

/** The town with a fire station at cell (10, 10), a hospital filling (20, 20), a school filling
 *  (12, 18), a park filling (8, 22) and half a park at (9, 22). */
function civicTown(): CellData {
  const d = town();
  const { nx } = d.manifest;
  const fields = { ...d.fields } as Record<FieldName, Float32Array>;
  for (const k of extra) fields[k] = new Float32Array(d.n);
  fields.park = new Float32Array(d.n);
  for (let i = 0; i < d.n; i++) {
    const c = i % nx, r = Math.floor(i / nx);
    const dist = Math.hypot(c - 10, r - 10) * 100;
    fields.d_fire_station_min[i] = Math.max(0, dist - 50);
    fields.d_fire_station_max[i] = dist + 50;
  }
  fields.facility[20 * nx + 20] = 1;
  fields.school[18 * nx + 12] = 1;
  fields.park[22 * nx + 8] = 1;
  fields.park[22 * nx + 9] = 0.4;
  return { ...d, fields, manifest: { ...d.manifest, fields: [...d.manifest.fields, ...extra] } };
}

const at = (d: CellData, c: number, r: number) => r * d.manifest.nx + c;
const big = (over: (p: ReturnType<typeof params>) => void = () => {}) => params((p) => { p.targetResidents = 300_000; over(p); });

describe('hospitals and emergency stations are quasi-nuisances (issue #36)', () => {
  const d = civicTown();
  const pen = (weight: number) => {
    const p = params((q) => { q.penalties.quasi.weight = weight; });
    const out = new Float32Array(d.n);
    penalties(d, p, out, new Float32Array(d.n));
    return out;
  };

  it('a cell next to a fire station gets a higher penalty, but is not barred to homes', () => {
    const near = at(d, 10, 11), far = at(d, 22, 5);
    expect(pen(0.3)[near]).toBeGreaterThan(pen(0)[near]);
    expect(pen(0.3)[far]).toBeCloseTo(pen(0)[far], 6);
    expect(pen(1)[near]).toBeGreaterThan(pen(0.3)[near]);
    const r = runSimulation(d, big());
    expect(r.flags[near] & FLAG_NO_HOMES).toBe(0);
  });

  it('retreat never moves the residents next to a station', () => {
    const near = at(d, 10, 11);
    const r = runSimulation(d, big((p) => { p.retreat = { ...p.retreat, nuisance: 1 }; }));
    expect(r.retreat.nuisance).toBe(0);
    expect(r.flags[near] & FLAG_NO_HOMES).toBe(0);
  });

  it('a hospital\'s own cell gets no new floor area, and its neighbors still can', () => {
    const r = runSimulation(d, big());
    expect(r.newFloor[at(d, 20, 20)]).toBe(0);
    expect(r.newFloor[at(d, 21, 20)]).toBeGreaterThan(0);
    expect(runSimulation(town(), big()).newFloor[at(d, 20, 20)]).toBeGreaterThan(0);
  });

  it('reports new homes inside the buffers', () => {
    const r = runSimulation(d, big());
    expect(r.proposed.quasiNewHomes).toBeGreaterThan(0);
    expect(r.baseline.quasiNewHomes).toBe(0);
  });
});

describe('school grounds and existing parks are ineligible for development in sprawl repair (issue #37)', () => {
  const d = civicTown();
  const r = runSimulation(d, big());
  const off = runSimulation(d, big((p) => { p.penalties.school.weight = 0; }));
  const plain = runSimulation(town(), big());

  it('a cell fully on school grounds gets no new floor area, and is reserved open land', () => {
    const i = at(d, 12, 18);
    expect(plain.newFloor[i]).toBeGreaterThan(0);
    expect(r.newFloor[i]).toBe(0);
    expect(r.zone[i]).toBe(Zone.T2);
    expect(r.sector[i]).toBe(Sector.O2);
  });

  it('a cell that is mostly existing park gets none either', () => {
    const i = at(d, 8, 22);
    expect(plain.newFloor[i]).toBeGreaterThan(0);
    expect(r.newFloor[i]).toBe(0);
    expect(r.sector[i]).toBe(Sector.O2);
  });

  it('a partial cell loses its share of capacity', () => {
    const i = at(d, 9, 22); // 40% park
    const existing = d.fields.floor_res[i] + d.fields.floor_nonres[i];
    expect(plain.newFloor[i]).toBeGreaterThan(0);
    // Total floor (existing plus new) scales with the 60% of the cell that is not park.
    expect((r.newFloor[i] + existing) / (plain.newFloor[i] + existing)).toBeCloseTo(0.6, 1);
  });

  it('no mostly-park or mostly-school cell gains floor area anywhere', () => {
    for (let i = 0; i < d.n; i++) if (d.fields.park[i] >= 0.5 || d.fields.school[i] >= 0.5) expect(r.newFloor[i]).toBe(0);
  });

  it('turning the protection off restores today\'s behavior', () => {
    for (const [c, row] of [[12, 18], [8, 22], [9, 22]]) expect(off.newFloor[at(d, c, row)]).toBeCloseTo(plain.newFloor[at(d, c, row)], 3);
  });

  it('a clean slate keeps school grounds as civic space', () => {
    const c = runSimulation(d, big((p) => { p.plan = 'clean'; }));
    expect(c.newFloor[at(d, 12, 18)]).toBe(0);
    expect(c.newFloor[at(d, 20, 20)]).toBe(0);
  });

  it('reports homes within 800 m of a school', () => {
    expect(r.proposed.schoolHomes).toBeGreaterThan(0);
    expect(r.baseline.schoolHomes).toBeGreaterThan(0);
  });
});
