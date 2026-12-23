/** Rules the overlays share with the plans they sit on (#186): one test per finding of the model audit. */
import { describe, expect, it } from 'vitest';
import { loadCity } from '../../analysis/sensitivity/lib/load';
import { runSimulation } from '../src/sim/model';
import { ARC_WIDTH } from '../src/sim/overlays/street';
import { RESERVE_SHARE } from '../src/sim/overlays/water';
import { HALF_ROW } from '../src/scene/placement';
import { clampParams, defaultParams } from '../src/sim/presets';
import { type CellData, FLAG_RETREAT, type Params, RS_TIER, RS_USE, type SimResult } from '../src/types';

const cache = new Map<string, CellData>();
const city = (slug: string) => cache.get(slug) ?? cache.set(slug, loadCity(slug)).get(slug)!;
const run = (slug: string, over: (p: Params) => void): SimResult => {
  const d = city(slug);
  const p = defaultParams(d.manifest.blueLine ?? null, d.manifest.baseline.population);
  over(p);
  return runSimulation(d, clampParams(p));
};
const cellAt = (d: CellData, c: { x: number; y: number }) => Math.floor(c.y / d.manifest.cellSize) * d.manifest.nx + Math.floor(c.x / d.manifest.cellSize);

describe('right-sizing', () => {
  it('sends no new homes to the transform tier, and leaves land no one lives on out of the tiers (F17)', () => {
    for (const slug of ['boulder', 'tempe']) {
      const d = city(slug);
      const r = run(slug, (p) => { p.rightsize.on = true; });
      let unranked = 0;
      for (let i = 0; i < d.n; i++) {
        if (r.rightsize!.tier[i] === RS_TIER.transform) expect(r.newFloor[i]).toBe(0);
        if (d.fields.pop0[i] === 0) { expect(r.rightsize!.tier[i]).toBe(RS_TIER.none); if (r.newFloor[i] > 0) unranked++; }
      }
      expect(unranked, 'parking lots and strips are still built on').toBeGreaterThan(30);
    }
  });

  it('moves only the residents the stabilize tier has room for once the other moves are housed (F68)', () => {
    const r = run('madison', (p) => {
      p.rightsize.on = true; p.rightsize.threshold = 0.6; p.consolidation = 0.5; p.profile.intensity = 0.5; p.targetResidents = 0;
      p.retreat = { flood: 1, fire: 1, nuisance: 1 };
    });
    const x = r.rightsize!;
    expect(x.moved).toBeGreaterThan(1000);
    expect(x.stuck).toBeGreaterThan(1000);
    expect(x.placedInStabilize).toBeCloseTo(x.moved, 0);
    expect(r.shortfall).toBeLessThan(1);
    expect(r.proposed.population).toBeCloseTo(r.baseline.population, -1);
  });

  it('does not count land under workplaces that stay as freed, or their cells as emptied (F69)', () => {
    const d = city('tempe'), f = d.fields;
    const r = run('tempe', (p) => { p.rightsize.on = true; });
    let mixed = 0, empty = 0;
    for (let i = 0; i < d.n; i++) {
      if (!(r.rightsize!.freed[i] > 0)) continue;
      const lots = 1 - f.road[i] - f.open[i] - f.water[i];
      const homes = f.floor_res[i] / (f.floor_res[i] + f.floor_nonres[i]);
      if (f.floor_nonres[i] > 500 && homes < 1) { mixed++; expect(r.rightsize!.freed[i]).toBeLessThanOrEqual(lots * homes + 1e-5); }
      if (f.floor_nonres[i] < 1 && r.lostResidents[i] >= 0.95 * f.pop0[i]) empty++;
    }
    expect(mixed).toBeGreaterThan(10);
    expect(Math.abs(r.rightsize!.emptiedCells - empty)).toBeLessThan(0.01 * empty); // rounding at the 95% line
  });

  it('empties whole cells in a grown city, homes and workplaces, and frees the land it says (F19)', () => {
    const d = city('tempe');
    const mk = (on: boolean) => run('tempe', (p) => { p.plan = 'growth'; p.growth.runs = 1; p.rightsize.on = on; });
    const off = mk(false), on = mk(true), x = on.rightsize!;
    expect(x.moved).toBeGreaterThan(1000);
    let left = 0;
    for (let i = 0; i < d.n; i++) if (x.freed[i] > 0) left += on.newFloor[i];
    expect(left).toBe(0);
    expect(off.proposed.developedHa - on.proposed.developedHa).toBeCloseTo(x.freedHa.total, 0);
    expect(on.proposed.greenHa).toBeGreaterThan(off.proposed.greenHa + 0.5 * x.freedHa.total);
    expect(on.proposed.jobs).toBeCloseTo(off.proposed.jobs, 0);
    expect(on.proposed.population).toBeCloseTo(off.proposed.population, 0);
  });

  it('gives storm water somewhere to go on the lots it hands to stormwater (F81)', () => {
    const mk = (reuse: 'water' | 'green') => run('boulder', (p) => { p.water.on = true; p.rightsize.on = true; p.rightsize.reuse = reuse; });
    const water = mk('water'), green = mk('green');
    expect(water.rightsize!.reuse.some((u) => u === RS_USE.water)).toBe(true);
    expect(water.proposed.stormStorageM3).toBeGreaterThan(green.proposed.stormStorageM3! + 100_000);
    expect(water.proposed.runoffIndex).toBeLessThan(green.proposed.runoffIndex!);
  });
});

describe('access hubs', () => {
  it('stay off the land right-sizing empties (F67)', () => {
    for (const slug of ['madison', 'boulder']) {
      const r = run(slug, (p) => { p.access.on = true; p.access.hubs = 12; p.rightsize.on = true; p.rightsize.threshold = 0.3; });
      expect(r.access!.hubs.length).toBeGreaterThan(3);
      for (const h of r.access!.hubs) { expect(r.rightsize!.tier[h.cell]).not.toBe(RS_TIER.transform); expect(r.flags[h.cell] & FLAG_RETREAT).toBe(0); }
    }
  });

  it('are marked when the plan builds nothing at them (F20)', () => {
    const none = run('boulder', (p) => { p.access.on = true; p.targetResidents = 0; });
    expect(none.access!.hubs.length).toBeGreaterThan(0);
    expect(none.access!.hubs.every((h) => h.unbuilt)).toBe(true);
    const some = run('boulder', (p) => { p.access.on = true; });
    expect(some.access!.hubs.some((h) => !h.unbuilt)).toBe(true);
  });
});

describe('the water network', () => {
  it('takes the strip it says, so every corridor width changes the plan (F65)', () => {
    const placed = [40, 60, 80, 100].map((w) => run('boulder', (p) => { p.water.on = true; p.water.corridorWidth = w; p.growthMode = 'buildout'; }).placedResidents);
    for (let k = 1; k < placed.length; k++) expect(placed[k]).toBeLessThan(placed[k - 1]);
  });

  it('keeps centers out with the default siting too (F74)', () => {
    for (const slug of ['chapel-hill', 'new-haven']) {
      const d = city(slug);
      const r = run(slug, (p) => { p.water.on = true; });
      expect(r.centers.length).toBeGreaterThan(5);
      for (const c of r.centers) expect(r.water!.corridor[cellAt(d, c)], c.name).toBeLessThan(RESERVE_SHARE);
    }
  });
});

describe('street space', () => {
  it('uses the street widths of the data (F71)', () => {
    expect(ARC_WIDTH).toEqual([0, 2 * HALF_ROW.local, 2 * HALF_ROW.collector, 2 * HALF_ROW.arterial]);
  });

  it('adds the street given back in a superblock plan to green space, and takes it off hard surfaces (F80)', () => {
    const mk = (on: boolean) => run('boulder', (p) => { p.plan = 'clean'; p.clean.pattern = 'superblock'; p.street = { ...p.street, on, mode: 'superblocks' }; });
    const off = mk(false), on = mk(true), back = on.street!.stats.reclaimedHa;
    expect(back).toBeGreaterThan(50);
    expect(on.proposed.greenHa - off.proposed.greenHa).toBeCloseTo(back, 1);
    expect(on.proposed.imperviousShare).toBeLessThan(off.proposed.imperviousShare);
    expect(on.proposed.population).toBe(off.proposed.population);
    expect(on.newFloor).toEqual(off.newFloor);
  });
});
