import { describe, expect, it } from 'vitest';
import { civicExempt } from '../src/sim/civic';
import { mitigatedCells } from '../src/sim/mitigate';
import { floodComparison } from '../src/sim/compare';
import { cleanExclusions } from '../src/sim/hazards';
import { runSimulation } from '../src/sim/model';
import { defaultParams } from '../src/sim/presets';
import { planTransport, snapshot } from '../src/sim/transport';
import { type CellData, type Params, type PlanMode, Sector } from '../src/types';
import { movesNote, planFitNote } from '../src/ui/fit';
import { realCity } from './realCity';

/** Figures the audit (#185) found measured wrongly while the plan was right. The finding is named with each test. */
const PLANS: PlanMode[] = ['repair', 'clean', 'growth'];
const run = (d: CellData, plan: PlanMode, set: (p: Params) => void = () => {}) => {
  const p = defaultParams(d.manifest.blueLine, d.manifest.baseline.population);
  p.plan = plan;
  set(p);
  return runSimulation(d, p);
};

describe('residents left on exposed land', () => {
  it('after a full retreat only civic land and slivers under 15% still count (F1)', () => {
    const d = realCity('boulder'), f = d.fields;
    const r = run(d, 'repair', (p) => { p.targetResidents = 0; p.retreat = { flood: 1, fire: 0, nuisance: 0 }; p.exposure.flood = '100yr'; });
    let left = 0;
    for (let i = 0; i < d.n; i++) {
      const share = Math.min(1, f.flood_fw[i] + f.flood_100[i]);
      if (share > 0 && f.city[i] >= 0.5) left += f.pop0[i] * share * (share < 0.15 ? 1 : civicExempt(f, i));
    }
    // Movers are rehoused off the floodplain, except where a new home's cell has a sliver of it.
    expect(r.proposed.floodResidents).toBeGreaterThan(0.95 * left);
    expect(r.proposed.floodResidents).toBeLessThan(1.1 * left);
    expect(r.proposed.floodResidents).toBeLessThan(0.25 * r.baseline.floodResidents);
    // Who retreats counts the same people (F99).
    expect(r.who!.left.flood!.residents).toBeCloseTo(r.proposed.floodResidents, -1);
  }, 60_000);

  it('a retreat of a half leaves at least half of those who can move (F1)', () => {
    const d = realCity('boulder');
    const at = (share: number) => run(d, 'repair', (p) => { p.targetResidents = 0; p.retreat = { flood: share, fire: 0, nuisance: 0 }; p.exposure.flood = '100yr'; });
    const none = at(0).proposed.floodResidents, half = at(0.5), all = at(1).proposed.floodResidents;
    expect(half.proposed.floodResidents).toBeCloseTo((none + all) / 2, -3);
  }, 60_000);

  it('says how many movers the centers had room for (F7)', () => {
    const d = realCity('tempe');
    const r = run(d, 'repair', (p) => { p.targetResidents = 0; p.consolidation = 0.5; });
    expect(r.movedToCenters!).toBeLessThan(0.6 * (r.consolidatedResidents! + r.retreatedResidents));
    expect(movesNote(r)).toMatch(/The centers have room for [\d,]+ of them; the rest go wherever homes fit\./);
    const b = run(realCity('boulder'), 'repair', (p) => { p.targetResidents = 0; p.consolidation = 0.5; });
    expect(movesNote(b)).toMatch(/, into the centers\. .+ of the outlying land they leave become open space\.$/);
  }, 60_000);
});

describe("today's city", () => {
  it('has the same figures in every plan, whatever the plan does with centers, flood works or protections (F2, F51, F52, F109)', () => {
    const d = realCity('madison');
    const today = run(d, 'repair').baseline;
    expect(today.transitSupportiveCenters).toBe(1);
    for (const plan of PLANS) {
      expect(run(d, plan).baseline).toEqual(today);
      expect(run(d, plan, (p) => {
        p.mitigation.measure = 'channel'; p.mitigation.reduction = 0.3; p.centerSiting = 'terrain'; p.addedCenters = [{ x: 9000, y: 9000, tier: 'town' }]; p.penalties.flood.weight = 1; p.scaffold.siting = 0.5;
      }).baseline).toEqual(today);
    }
  }, 60_000);
});

describe('a new city', () => {
  it('keeps airports as developed land, not green space (F48)', () => {
    const d = realCity('madison');
    const p = defaultParams(d.manifest.blueLine, d.manifest.baseline.population);
    const ex = cleanExclusions(d, p, true), r = run(d, 'clean');
    let cells = 0;
    for (let i = 0; i < d.n; i++) if (ex.infrastructure[i] && r.sector[i] !== Sector.CI) { cells++; expect(r.sector[i]).toBe(Sector.SD); expect(r.landCover.green[i]).toBeLessThanOrEqual(Math.max(d.fields.open[i], d.fields.park[i]) + 1e-6); }
    expect(cells).toBeGreaterThan(500);
  }, 60_000);

  it('has no one near an airport it cleared (F49)', () => {
    const d = realCity('boulder');
    const at = (keep: boolean) => run(d, 'clean', (p) => { p.clean.keepInfrastructure = keep; }).proposed;
    expect(at(false).nuisanceResidents).toBeLessThanOrEqual(at(true).nuisanceResidents);
  }, 60_000);

  it('too small for the people here today says so, and never reports negative newcomers (F53)', () => {
    const r = run(realCity('boulder'), 'clean', (p) => { p.targetResidents = 25_000; p.exposure.fire = 'exposed'; p.retreat.fire = 1; p.exposure.fireBuffer = 5000; p.maxStories = 2; });
    expect(r.cleanFit!.displaced).toBeGreaterThan(0);
    expect(r.placedResidents).toBe(0);
    expect(r.shortfall).toBe(25_000);
    expect(planFitNote(r)).toMatch(/only [\d,]+ of today\u2019s [\d,]+ residents fit/);
  }, 60_000);

  it('counts the floor area of the civic buildings that stay (F60)', () => {
    const d = realCity('boulder');
    for (const plan of ['clean', 'growth'] as const) {
      const r = run(d, plan);
      for (let i = 0; i < d.n; i++) if (r.residents[i] > 1) expect(r.totalFloor[i]).toBeGreaterThan(0);
    }
  }, 60_000);

  it('counts only homes it builds as new behind flood works (F159)', () => {
    const d = realCity('boulder');
    const r = run(d, 'clean', (p) => { p.mitigation.measure = 'fill'; p.mitigation.reduction = 0.5; });
    const p = defaultParams(d.manifest.blueLine, d.manifest.baseline.population);
    p.plan = 'clean'; p.mitigation.measure = 'fill'; p.mitigation.reduction = 0.5;
    const works = mitigatedCells(d, p).mitigation!;
    let built = 0, all = 0;
    for (let i = 0; i < d.n; i++) {
      const kept = d.fields.city[i] > 0.5 ? d.fields.pop0[i] * civicExempt(d.fields, i) : 0;
      built += ((r.residents[i] - kept) / 2.1) * works.residual[i];
      all += (r.residents[i] / 2.1) * works.residual[i];
    }
    expect(all - built).toBeGreaterThan(100);
    expect(r.proposed.mitigatedNewHomes).toBeCloseTo(built, -1);
  }, 60_000);
});

describe('land cover', () => {
  it('counts parks once, and land with next to nothing on it as open, by the same rule in every plan (F92, F13)', () => {
    const d = realCity('cambridge'), f = d.fields, ha = d.manifest.cellSize ** 2 / 10_000;
    let green = 0;
    for (let i = 0; i < d.n; i++) if (f.city[i] >= 0.5) {
      const mapped = Math.min(1, Math.max(f.open[i], f.park[i])), paved = f.bldg_cov[i] + f.road[i] + f.parking[i];
      const urban = (paved > 0.12 && f.open[i] < 0.5) || (f.d_airport_min[i] <= 0) || (f.d_port_min[i] <= 0);
      green += (urban ? mapped : Math.max(mapped, 1 - f.water[i] - Math.min(1, paved))) * f.city[i] * ha;
    }
    expect(run(d, 'repair').baseline.greenHa / green).toBeCloseTo(1, 2);
  }, 60_000);

  it('a lower height limit never lowers paved cover in Madison (F37)', () => {
    const at = (stories: number) => run(realCity('madison'), 'repair', (p) => { p.maxStories = stories; }).proposed.imperviousShare;
    expect(at(2)).toBeGreaterThan(at(5));
  }, 60_000);

  it('corridors on land a new city leaves open add no green space (F16)', () => {
    const d = realCity('boulder');
    const r = run(d, 'clean', (p) => { p.water.on = true; });
    // What it adds is planted streets, and strips across blocks: not the 209 ha of corridor on land that is green already.
    let onOpen = 0;
    for (let i = 0; i < d.n; i++) if (d.fields.city[i] >= 0.5 && !(r.newFloor[i] > 0)) onOpen += r.water!.corridor[i];
    expect(onOpen).toBeGreaterThan(150);
    for (let i = 0; i < d.n; i++) expect(r.landCover.green[i] + r.landCover.paved[i]).toBeLessThan(1 + 1e-9);
  }, 60_000);
});

describe('one definition for every plan', () => {
  it('counts homes per acre over developed land, for the city and for each center (F10, F11)', () => {
    const d = realCity('boulder'), ha = d.manifest.cellSize ** 2 / 10_000;
    for (const plan of PLANS) {
      const r = run(d, plan), m = r.proposed;
      expect(m.densityDuAc).toBeCloseTo(m.homes / (m.developedHa * 2.4710538), 1);
      // A center's walk shed can hold no more homes per acre than its densest block, and its acres are the city's developed land.
      let shed = 0, all = 0;
      for (let i = 0; i < d.n; i++) {
        const a = r.landCover.developed[i] * d.fields.city[i] * ha;
        all += a;
        if (r.centerDist[r.centers[0].index * d.n + i] <= 400) shed += a;
      }
      expect(all).toBeCloseTo(m.developedHa, 0);
      expect(shed).toBeGreaterThan(0);
    }
  }, 60_000);

  it('fills no block of a grown city past the planned intensity it needed, offices included (F12)', () => {
    const r = run(realCity('boulder'), 'growth');
    const { hi, lo } = r.growth!.intensity;
    const planned = { 3: 0.15, 4: 0.5, 5: 1.1, 6: 2.2 } as Record<number, number>;
    for (let i = 0; i < r.newFloor.length; i++) if (r.newFloor[i] > 0) expect(r.newFloor[i]).toBeLessThanOrEqual(planned[r.zone[i]] * (r.zone[i] >= 4 ? hi : lo) * 10_000 * defaultParams(null, 1).profile.intensity * 1.001);
  }, 60_000);

  it('gives an unchanged city no more homes for the people who stay put (F57)', () => {
    const d = realCity('tempe'), r = run(d, 'clean');
    let kept = 0;
    for (let i = 0; i < d.n; i++) if (d.fields.city[i] > 0.5) kept += d.fields.pop0[i] * civicExempt(d.fields, i);
    expect(r.proposed.homes).toBeCloseTo((r.proposed.population - kept) / 2.1 + kept / 2.3, -1);
  }, 60_000);

  it('means the same by a sector in every plan (F56)', () => {
    const d = realCity('boulder');
    for (const plan of PLANS) {
      const r = run(d, plan);
      for (let i = 0; i < d.n; i++) {
        if (r.sector[i] === Sector.G3) expect(r.zone[i]).toBeGreaterThanOrEqual(5);
        if (r.sector[i] === Sector.G4 || r.sector[i] === Sector.G3) expect(r.newFloor[i]).toBeGreaterThan(0);
      }
    }
  }, 60_000);

  it('keeps a relocated airport in the Today column (F33)', () => {
    const d = realCity('boulder');
    for (const plan of PLANS) expect(run(d, plan, (p) => { p.relocate.airport = true; }).baseline).toEqual(run(d, plan).baseline);
  }, 60_000);

  it('compares retreat with flood works only where a plan can retreat (F58)', async () => {
    const d = realCity('boulder');
    const p = defaultParams(d.manifest.blueLine, d.manifest.baseline.population);
    p.mitigation.reduction = 0.5;
    p.plan = 'growth';
    expect(await floodComparison(d, p, runSimulation(d, p))).toBeNull();
  }, 60_000);

  it('puts a stop about every 500 m along every line (F133)', () => {
    const d = realCity('tempe'), p = defaultParams(d.manifest.blueLine, d.manifest.baseline.population);
    p.plan = 'clean';
    const net = planTransport(d, snapshot(runSimulation(d, p)), p).networks.ot!;
    const per = (net.metrics.km * 1000) / net.metrics.stops;
    expect(per).toBeGreaterThan(300);
    expect(per).toBeLessThan(700);
  }, 60_000);
});
