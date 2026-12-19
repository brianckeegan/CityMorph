import { describe, expect, it } from 'vitest';
import { exposureLines, hazardCell, retreatReasons } from '../src/sim/hazards';
import { runSimulation } from '../src/sim/model';
import { retreatedLine } from '../src/ui/fit';
import { FLAG_FIRE, FLAG_FLOOD, FLAG_NUISANCE } from '../src/types';
import { hazardTown, params } from './fixtures';

const nx = 30;
const at = (c: number, r: number) => r * nx + c;

describe('hazard exposure reports', () => {
  const d = hazardTown();

  it('lists each hazard a cell is exposed to, with its share', () => {
    const p = params();
    const lines = exposureLines(d.fields, at(5, 0), p); // floodway column, in wildland
    expect(lines.map((l) => l.label)).toEqual(['Regulatory floodway', 'Wildfire: transmission zone']);
    expect(lines.every((l) => l.share === 1 && l.counts)).toBe(true);
    const noise = exposureLines(d.fields, at(22, 20), p);
    expect(noise.some((l) => l.hazard === 'noise' && l.counts)).toBe(true);
    // Noise below the threshold shows, but does not count.
    const quiet = exposureLines(d.fields, at(22, 20), params((q) => { q.exposure.noise = 75; }));
    expect(quiet.find((l) => l.hazard === 'noise')?.counts).toBe(false);
  });

  it('marks classes the chosen extent leaves out', () => {
    const wild = params();
    const direct = (q: typeof wild) => exposureLines({ ...d.fields, fire_wild: d.fields.fire_wild.map(() => 0), fire_direct: d.fields.fire_direct.map(() => 1) }, at(1, 1), q)
      .find((l) => l.label === 'Wildfire: directly exposed')!;
    expect(direct(wild).inExtent).toBe(false);
    expect(direct(params((q) => { q.exposure.fire = 'exposed'; })).counts).toBe(true);
  });

  it('names the nearest buffer by type and honors a zero buffer', () => {
    const near = at(28, 28);
    const on = exposureLines(d.fields, near, params((q) => { q.exposure.nuisance.airport = 300; }));
    expect(on.find((l) => l.hazard === 'nuisance')?.label).toMatch(/airport/);
    const off = exposureLines(d.fields, near, params((q) => { q.exposure.nuisance.airport = 0; }));
    expect(off.some((l) => l.hazard === 'nuisance')).toBe(false);
  });

  it('classifies cells for the hazard map', () => {
    const p = params();
    expect(hazardCell(d.fields, at(5, 12), p, 0)?.cls).toBe('floodway');
    expect(hazardCell(d.fields, at(4, 12), p, 0)?.cls).toBe('flood100');
    expect(hazardCell(d.fields, at(27, 3), p, 0)?.cls).toBe('fire');
    expect(hazardCell(d.fields, at(22, 20), p, 0)?.cls).toBe('noise');
    expect(hazardCell(d.fields, at(15, 12), p, 0)).toBeNull();
    // A retreat flag picks the reason and marks the cell as retreating.
    const both = hazardCell(d.fields, at(5, 0), p, FLAG_FIRE);
    expect(both).toMatchObject({ cls: 'fire', retreat: true });
    expect(hazardCell(d.fields, at(5, 0), p, 0)?.retreat).toBe(false);
  });

  it('labels terrain-estimated floodplain apart from FEMA zones (the loader adds it to flood_100)', () => {
    const p = params((q) => { q.exposure.flood = '100yr'; });
    const n = d.n;
    const est = new Float32Array(n);
    est[at(4, 12)] = 1; // the whole 100-year cell is an estimate (FEMA unmapped there)
    const f = { ...d.fields, flood_est: est };
    const lines = exposureLines(f, at(4, 12), p).filter((l) => l.hazard === 'flood');
    expect(lines.map((l) => l.label)).toEqual(['Estimated floodplain (from terrain; FEMA has not mapped this land)']);
    expect(lines[0]).toMatchObject({ share: 1, counts: true });
    expect(hazardCell(f, at(4, 12), p, 0)?.cls).toBe('floodEst');
    // Where FEMA maps the 100-year zone, no estimate: unchanged.
    expect(exposureLines(f, at(6, 12), p).map((l) => l.label)).toContain('100-year floodplain');
    expect(hazardCell(f, at(6, 12), p, 0)?.cls).toBe('flood100');
  });

  it('flood extent widens what retreat acts on', () => {
    const run = (extent: '100yr' | 'floodway') =>
      runSimulation(d, params((q) => { q.retreat.flood = 0.5; q.exposure.flood = extent; })).retreat.flood;
    expect(run('100yr')).toBeGreaterThan(run('floodway'));
  });

  it('names retreat reasons from flags', () => {
    expect(retreatReasons(FLAG_FLOOD | FLAG_NUISANCE)).toEqual(['flood', 'nuisance or aviation noise']);
    expect(retreatReasons(0)).toEqual([]);
  });
});

describe('residents exposed and retreated', () => {
  const d = hazardTown();

  it('counts aviation-noise residents apart from buffer residents', () => {
    const r = runSimulation(d, params((p) => { p.exposure.nuisance.airport = 0; }));
    expect(r.baseline.nuisanceResidents).toBe(0);
    expect(r.baseline.noiseResidents).toBe(5 * 30); // five cells in the 70 dB contour
    const none = runSimulation(d, params((p) => { p.exposure.nuisance.airport = 0; p.exposure.noise = 0; }));
    expect(none.baseline.noiseResidents).toBe(0);
  });

  it('noise retreat moves residents out of the contour and the retreated line totals each hazard', () => {
    const r = runSimulation(d, params((p) => { p.retreat.nuisance = 0.5; p.retreat.fire = 0.5; p.exposure.nuisance.airport = 0; }));
    expect(r.proposed.noiseResidents).toBeLessThan(r.baseline.noiseResidents);
    expect(r.retreat.nuisance).toBeCloseTo(5 * 30 * 0.5, 0);
    const line = retreatedLine(r);
    expect(line).toMatch(/^Retreated: [\d,]+ residents \(wildfire [\d,]+, nuisance & noise 75\)\.$/);
    expect(retreatedLine(runSimulation(d, params((p) => { p.retreat.flood = 0; })))).toMatch(/no one/);
  });
});
