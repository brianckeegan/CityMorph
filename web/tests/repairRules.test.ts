/** The rules of a repair plan and its hazards that #186 corrected, one test per audit finding. */
import { describe, expect, it } from 'vitest';
import { loadCity } from '../../analysis/sensitivity/lib/load';
import { freedLand, lotShare } from '../src/sim/domains';
import { isSchoolGround, reservedLots } from '../src/sim/hazards';
import { mitigatedCells } from '../src/sim/mitigate';
import { runSimulation } from '../src/sim/model';
import { newFootprint } from '../src/sim/metrics';
import { penalties } from '../src/sim/penalty';
import { INTENSITY_RANGE, defaultParams } from '../src/sim/presets';
import { relocatedCells } from '../src/sim/relocate';
import { pickSites } from '../src/sim/siting';
import { PENALTY_LIMITS, RINGS } from '../src/sim/standards';
import { floodComparison } from '../src/sim/compare';
import { FLAG_FIRE, FLAG_FLOOD, Sector, Zone, type CellData, type Params } from '../src/types';

const cache = new Map<string, CellData>();
const city = (slug: string): CellData => { if (!cache.has(slug)) cache.set(slug, loadCity(slug)); return cache.get(slug)!; };
const settings = (d: CellData, over: (p: Params) => void = () => {}): Params => {
  const p = defaultParams(d.manifest.blueLine, d.manifest.baseline.population);
  over(p);
  return p;
};
const run = (d: CellData, over?: (p: Params) => void) => runSimulation(d, settings(d, over));
const T = 60_000;
const inCity = (d: CellData, i: number) => d.fields.city[i] > 0.5;

describe('zones', () => {
  it('are not lowered by the 500-year floodplain alone, which still lowers how much land holds (F3)', () => {
    const d = city('tempe'), r = run(d);
    expect(r.zone.filter((z) => z === Zone.T5).length).toBeGreaterThan(20);
    const p = settings(d), pen = new Float32Array(d.n), zoned = new Float32Array(d.n);
    penalties(d, p, pen, new Float32Array(d.n), zoned);
    let held = 0;
    for (let i = 0; i < d.n; i++) {
      expect(zoned[i]).toBeLessThanOrEqual(pen[i] + 1e-6);
      if (pen[i] > PENALTY_LIMITS.midRise && zoned[i] <= PENALTY_LIMITS.midRise && inCity(d, i)) held++;
    }
    expect(held).toBeGreaterThan(5000);
  }, T);

  it('reach T6 only around a regional core (F26)', () => {
    for (const slug of ['boulder', 'madison']) for (const plan of ['repair', 'clean'] as const) {
      const d = city(slug), r = run(d, (p) => { p.plan = plan; });
      const cores = r.centers.filter((c) => c.tier === 'core');
      for (let i = 0; i < d.n; i++) if (r.zone[i] === Zone.T6) expect(cores.some((c) => r.centerDist[c.index * d.n + i] <= RINGS.core.t6)).toBe(true);
    }
  }, T);

  it('try a smaller center when a larger one has no room (F28)', () => {
    const d = city('cambridge');
    const tiers = [...Array(2).fill('core'), ...Array(6).fill('town'), ...Array(16).fill('neighborhood')];
    const score = Float32Array.from(d.fields.city, (v, i) => (v > 0.9 ? 0.5 + (i % 7) / 100 : 0));
    const picked = pickSites(d, score, tiers, new Set());
    expect(picked.filter((s) => s.tier === 'neighborhood').length).toBeGreaterThan(8);
  });
});

describe('capacity', () => {
  it('counts a park once, though it is mapped as open space too (F38)', () => {
    const d = city('boulder'), f = d.fields, p = settings(d);
    let n = 0;
    for (let i = 0; i < d.n; i++) if (f.park[i] > 0.1 && f.park[i] < 0.4 && f.open[i] >= f.park[i] && !(f.school![i] > 0) && !(f.civic![i] > 0)) {
      if (reservedLots(f, i, p) === 0) n++;
    }
    expect(n).toBeGreaterThan(20);
  });

  it('prices a lack of intensity at the top of the slider (F6)', () => {
    const d = city('boulder');
    const at = (k: number) => run(d, (p) => { p.growthMode = 'buildout'; p.profile.intensity = k; });
    const r = at(1), top = at(INTENSITY_RANGE.max);
    const gain = top.placedResidents - r.placedResidents;
    expect(r.limits!.intensity).toBeGreaterThan(gain * 0.9);
    expect(r.limits!.intensity).toBeLessThan(gain * 1.15);
  }, T);

  it('is filled wherever there is any at build-out, poor sites too (F104)', () => {
    const d = city('madison'), r = run(d, (p) => { p.growthMode = 'buildout'; });
    let poor = 0;
    for (let i = 0; i < d.n; i++) if (r.newFloor[i] > 0 && r.suitability[i] <= 0.05) poor++;
    expect(poor).toBeGreaterThan(50);
  }, T);

  it('puts no more parking under buildings than the new floor covers (F103)', () => {
    const d = city('tempe'), p = settings(d, (q) => { q.parkingReform = 1; }), r = runSimulation(d, p);
    let most = 0;
    for (let i = 0; i < d.n; i++) if (r.newFloor[i] > 0) most += newFootprint(r.newFloor[i], r.zone[i], 99, p);
    expect(r.parkingToBuildHa!).toBeGreaterThan(0);
    expect(r.parkingToBuildHa!).toBeLessThanOrEqual(most / 10_000);
  }, T);
});

describe('people who move', () => {
  it('leave their centers growing: moving 1% to the edge does not stop new homes there (F4)', () => {
    const d = city('cambridge');
    const at = (c: number) => { const r = run(d, (p) => { p.consolidation = c; }); return { r, share: r.proposed.walkShedShare }; };
    const none = at(0), one = at(-0.01), all = at(-0.25);
    expect(one.r.shortfall).toBe(0);
    expect(none.share - one.share).toBeLessThan(0.02);
    expect(all.share).toBeLessThan(one.share);
  }, T);

  it('are reported when they find no home, at build-out too (F27)', () => {
    const d = city('tempe');
    for (const mode of ['target', 'buildout'] as const) {
      const r = run(d, (p) => { p.growthMode = mode; p.targetResidents = 0; p.maxStories = 2; p.profile.intensity = 0.3; p.consolidation = 0.5; });
      expect(r.placedResidents).toBeGreaterThanOrEqual(0);
      expect(r.proposed.population).toBeCloseTo(r.baseline.population - r.shortfall + (mode === 'buildout' ? r.placedResidents : 0), -1);
    }
  }, T);

  it('free the lots under their homes: not streets, open land or workplaces (F34, F35, F102)', () => {
    const d = city('boulder'), f = d.fields;
    const r = run(d, (p) => { p.exposure.flood = '100yr'; p.retreat.flood = 1; p.retreat.fire = 1; });
    let ha = 0;
    for (let i = 0; i < d.n; i++) if (r.domain[i] !== 0 && f.pop0[i] > 0) ha += freedLand(f, i, 1) * f.city[i];
    expect(r.retreat.openHa).toBeGreaterThan(20);
    expect(r.retreat.openHa).toBeLessThan(ha);
    for (let i = 0; i < d.n; i++) if (r.lostResidents[i] > 0) expect(r.landCover.developed[i] + r.landCover.green[i]).toBeLessThanOrEqual(1 + 1e-6);
    // A cell of offices with a few homes frees next to nothing.
    const k = f.floor_nonres.findIndex((v, i) => v > 5000 && f.floor_res[i] > 0 && f.floor_res[i] < 500);
    expect(freedLand(f, k, 1)).toBeLessThan(0.1 * lotShare(f, k) + 1e-9);
  }, T);

  it('shrink developed land where they leave it empty (F39)', () => {
    const d = city('boulder'), r = run(d, (p) => { p.targetResidents = -25_000; });
    expect(r.proposed.developedHa).toBeLessThan(r.baseline.developedHa - 100);
  }, T);

  it('turn a cell into reserved open land only once most of them go (F36)', () => {
    const d = city('boulder'), r = run(d);
    let lived = 0;
    for (let i = 0; i < d.n; i++) if (r.sector[i] === Sector.O2 && r.flags[i] & (FLAG_FLOOD | FLAG_FIRE) && d.fields.bldg_cov[i] >= 0.08 && !isSchoolGround(d.fields, i, settings(d), true)) {
      expect(r.lostResidents[i]).toBeGreaterThanOrEqual(0.5 * d.fields.pop0[i] - 1e-3);
      lived++;
    }
    expect(lived).toBeLessThan(20);
  }, T);

  it('leave the least central land first, parks and reserved land judged by where they are too (F101)', () => {
    const d = city('cambridge'), r = run(d, (p) => { p.targetResidents = -25_000; });
    for (let i = 0; i < d.n; i++) if (r.declinedPop![i] > 0 && (r.zone[i] === Zone.T1 || r.zone[i] === Zone.T2)) {
      expect(r.centerDist[r.centers.find((c) => c.tier === 'core')!.index * d.n + i]).toBeGreaterThan(400);
    }
  }, T);
});

describe('flood works', () => {
  const share = (d: CellData, over: (p: Params) => void) => {
    const m = mitigatedCells(d, settings(d, over)).mitigation!;
    let got = 0, all = 0;
    for (let i = 0; i < d.n; i++) if (inCity(d, i)) { got += m.removed100[i]; all += d.fields.flood_100[i]; }
    return { got: got / all, m };
  };

  it('take their share of the floodplain inside the city, and spend nothing outside it (F5)', () => {
    for (const slug of ['madison', 'cambridge', 'tempe']) for (const measure of ['channel', 'levee', 'fill'] as const) {
      const d = city(slug), { got, m } = share(d, (p) => { p.mitigation.measure = measure; p.mitigation.reduction = 0.5; });
      expect(got).toBeCloseTo(0.5, 2);
      for (let i = 0; i < d.n; i++) if (!inCity(d, i)) expect(m.removed100[i] + m.removed500[i] + m.added100[i]).toBe(0);
    }
  }, T);

  it('lift the flood setback along with the floodplain (F25)', () => {
    const d = city('boulder'), p = settings(d, (q) => { q.mitigation.measure = 'channel'; q.mitigation.reduction = 1; });
    const after = mitigatedCells(d, p), pen = new Float32Array(d.n);
    penalties(after, { ...p, mitigation: { ...p.mitigation, penalty: 0 }, penalties: { ...p.penalties, stream: { weight: 0, buffer: 0 }, slope: { weight: 0, buffer: 15 }, fire: { weight: 0 }, nuisance: { weight: 0 }, quasi: { weight: 0, buffer: 0 }, hilltop: { weight: 0, buffer: 12 }, lake: { weight: 0, buffer: 0 } } }, pen, new Float32Array(d.n));
    let clear = 0, n = 0;
    for (let i = 0; i < d.n; i++) if (inCity(d, i) && d.fields.flood_100[i] === 1) { n++; if (pen[i] < 0.01) clear++; }
    expect(clear / n).toBeGreaterThan(0.6);
  });

  it('are compared with a real retreat while people are drawn onto hazard land (F31)', async () => {
    const d = city('boulder'), p = settings(d, (q) => { q.mitigation.reduction = 0.5; q.hazardInto = 0.5; });
    const c = await floodComparison(d, p, runSimulation(d, p));
    expect(c!.columns.retreat.relocated).toBeGreaterThan(100);
  }, T);
});

describe('a relocated facility', () => {
  it('frees people in the city only (F32)', () => {
    const d = city('madison'), r = run(d, (p) => { p.relocate.airport = true; });
    const outside = { ...d, fields: { ...d.fields, pop0: d.fields.pop0.map((v, i) => (inCity(d, i) ? v : 0)) } };
    expect(r.relocated!.residentsFreed).toBeCloseTo(runSimulation(outside, settings(d, (p) => { p.relocate.airport = true; })).relocated!.residentsFreed, 0);
  }, T);

  it('leaves bare land, not a park, where its grounds were mapped as open (F40)', () => {
    const d = city('madison'), p = settings(d, (q) => { q.relocate.airport = true; });
    const after = relocatedCells(d, p);
    let ha = 0;
    for (let i = 0; i < d.n; i++) if (d.fields.d_airport_min[i] <= 0 && inCity(d, i)) { ha += d.fields.open[i]; expect(after.fields.open[i]).toBeLessThanOrEqual(d.fields.park[i]); }
    expect(ha).toBeGreaterThan(200);
    expect(relocatedCells(d, settings(d))).toBe(d);
  });
});
