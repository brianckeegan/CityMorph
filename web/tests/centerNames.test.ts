import { describe, expect, it } from 'vitest';
import { baseName, distinctNames, eligibleClusters, insideCity, streetKey } from '../src/sim/centerNames';
import { chooseCenters } from '../src/sim/centers';
import { runCleanSlate } from '../src/sim/cleanSlate';
import { runGrowth } from '../src/sim/growth';
import { params, town } from './fixtures';

describe('center names and siting', () => {
  it('strips pipeline duplicate suffixes', () => {
    expect(baseName('Baseline Rd (3)')).toBe('Baseline Rd');
    expect(baseName('Pearl St')).toBe('Pearl St');
    // A cross street that is the same street again, under any spelling, is dropped.
    expect(baseName('Concord Ave & Concord Ave')).toBe('Concord Ave');
    expect(baseName('Martin Luther King Jr. Blvd & Martin Luther King Junior Blvd')).toBe('Martin Luther King Jr. Blvd');
    expect(baseName('Alewife Brook Pkwy & Alewife Brook Parkway Path')).toBe('Alewife Brook Pkwy');
    expect(baseName('Broadway & 13th St')).toBe('Broadway & 13th St');
    expect(streetKey('Martin Luther King Junior Boulevard')).toBe(streetKey('Martin Luther King Jr. Blvd'));
  });

  it('makes names distinct without numeric suffixes, using cross streets then compass', () => {
    const d = town();
    d.manifest.streetNames = ['Main St', 'Oak Ave'];
    // Oak Ave runs by the second center (cell col 25, row 5).
    d.fields.street[5 * 30 + 25] = 1;
    const cs = [
      { name: 'Main St', x: 1550, y: 1550 },
      { name: 'Main St (2)', x: 2550, y: 550 },
      { name: 'Main St (3)', x: 2550, y: 2550 },
    ];
    distinctNames(cs, d);
    expect(new Set(cs.map((c) => c.name)).size).toBe(3);
    expect(cs[0].name).toBe('Main St');
    expect(cs[1].name).toBe('Main St & Oak Ave');
  });

  it('drops activity clusters outside the city and merges near ones', () => {
    const d = town();
    for (let r = 0; r < 30; r++) d.fields.city[r * 30 + 25] = 0; // column 25 is another city
    d.manifest.centers = [
      { name: 'A', x: 1550, y: 1550, activity: 50 },
      { name: 'B', x: 1750, y: 1550, activity: 40 }, // 200 m from A
      { name: 'C', x: 2550, y: 550, activity: 30 }, // outside
      { name: 'D', x: 1550, y: 2650, activity: 20 },
    ];
    expect(insideCity(d, 2550, 550)).toBe(false);
    expect([...eligibleClusters(d)].sort()).toEqual([0, 3]);
    const p = params((q) => { q.regionalCores = 1; q.townCenters = 2; q.centerSiting = 'activity'; });
    const plan = chooseCenters(d, p, new Float32Array(d.n));
    expect(plan.centers.map((c) => c.name)).toEqual(['A', 'D']);
  });

  it('keeps clean-slate centers inside the city with distinct names', () => {
    const d = town();
    for (let r = 0; r < 30; r++) for (let c = 22; c < 30; c++) d.fields.city[r * 30 + c] = 0;
    const p = params((q) => { q.townCenters = 2; q.neighborhoodCenters = 3; });
    const r = runCleanSlate(d, p);
    expect(r.centers.length).toBeGreaterThan(0);
    for (const c of r.centers) expect(insideCity(d, c.x, c.y)).toBe(true);
    expect(new Set(r.centers.map((c) => c.name)).size).toBe(r.centers.length);
  });

  it('terrain siting stays inside the city', () => {
    const d = town();
    for (let r = 0; r < 30; r++) for (let c = 22; c < 30; c++) d.fields.city[r * 30 + c] = 0;
    const p = params((q) => { q.centerSiting = 'terrain'; q.townCenters = 3; });
    const plan = chooseCenters(d, p, new Float32Array(d.n));
    for (const c of plan.centers) expect(insideCity(d, c.x, c.y)).toBe(true);
  });

  it('keeps growth-plan centers inside the city with distinct names', () => {
    const d = town();
    for (let r = 0; r < 30; r++) for (let c = 22; c < 30; c++) d.fields.city[r * 30 + c] = 0;
    const r = runGrowth(d, params((p) => { p.plan = 'growth'; p.growth = { ...p.growth, seeds: 3, seed: 1 }; }));
    for (const c of r.centers) expect(insideCity(d, c.x, c.y)).toBe(true);
    expect(new Set(r.centers.map((c) => c.name)).size).toBe(r.centers.length);
  });
});
