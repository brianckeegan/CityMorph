/** The rules of the clean slate and growth that #186 corrected, one test per audit finding. */
import { describe, expect, it } from 'vitest';
import { loadCity } from '../../analysis/sensitivity/lib/load';
import { runGrowthEnsemble } from '../src/sim/ensemble';
import { pickSeeds, runGrowth } from '../src/sim/growth';
import { runSimulation } from '../src/sim/model';
import { landform } from '../src/sim/newCity';
import { defaultParams } from '../src/sim/presets';
import { terrainScore } from '../src/sim/siting';
import { sumTodayJobs } from '../src/sim/today';
import { growthFitNote } from '../src/ui/fit';
import { FLAG_VIEW_PARK, Sector, type CellData, type GrowthModel, type Params, type PlanMode } from '../src/types';

const cache = new Map<string, CellData>();
const city = (slug: string): CellData => { if (!cache.has(slug)) cache.set(slug, loadCity(slug)); return cache.get(slug)!; };
const settings = (d: CellData, plan: PlanMode, over: (p: Params) => void = () => {}): Params => {
  const p = defaultParams(d.manifest.blueLine, d.manifest.baseline.population);
  p.plan = plan;
  over(p);
  return p;
};
const run = (d: CellData, plan: PlanMode, over?: (p: Params) => void) => runSimulation(d, settings(d, plan, over));
const T = 60_000;
const NEW: PlanMode[] = ['clean', 'growth'];

describe('land a new city leaves alone', () => {
  it('wildfire and nuisance land stays unbuilt at any weight above 0, not only at the default (F14)', () => {
    const d = city('fort-collins');
    for (const plan of NEW) for (const w of [0.6, 0.59, 0.2]) {
      const r = run(d, plan, (p) => { p.penalties.fire.weight = w; });
      expect(r.proposed.fireResidents).toBeLessThan(1);
    }
    expect(run(d, 'clean', (p) => { p.penalties.fire.weight = 0; p.growthMode = 'buildout'; }).proposed.fireResidents).toBeGreaterThan(1000);
  }, T);

  it('airports and seaports stay in growth too, unless they are moved (F50)', () => {
    const d = city('boulder');
    const onField = (over: (p: Params) => void) => {
      const r = run(d, 'growth', (p) => { p.penalties.nuisance.weight = 0; over(p); });
      let floor = 0;
      for (let i = 0; i < d.n; i++) if (d.fields.city[i] > 0.5 && d.fields.d_airport_min[i] <= 0) { floor += r.newFloor[i]; if (r.newFloor[i] === 0 && !(d.fields.civic![i] >= 0.5)) expect([Sector.SD, Sector.O1, Sector.O2]).toContain(r.sector[i]); }
      return floor;
    };
    expect(onField(() => {})).toBe(0);
    expect(onField((p) => { p.relocate.airport = true; })).toBeGreaterThan(0);
  }, T);

  it('view parks are made in every plan (F120)', () => {
    const d = city('boulder');
    for (const plan of ['repair', ...NEW] as PlanMode[]) {
      const r = run(d, plan, (p) => { p.viewParks = 10; });
      let parks = 0;
      for (let i = 0; i < d.n; i++) if (r.flags[i] & FLAG_VIEW_PARK) { parks++; expect(r.newFloor[i]).toBe(0); }
      expect(parks).toBe(10);
    }
  }, T);
});

describe('the clean slate', () => {
  it('builds neighborhoods outward from the core: no town far off while nearer land waits (F9)', () => {
    for (const [slug, km] of [['boulder', 4], ['madison', 8], ['fort-collins', 4]] as const) {
      const r = run(city(slug), 'clean'), core = r.centers[0];
      expect(Math.max(...r.centers.map((c) => Math.hypot(c.x - core.x, c.y - core.y)))).toBeLessThan(km * 1000);
    }
  }, T);

  it('plans today\u2019s jobs, not whatever its mixed-use blocks hold (F42)', () => {
    for (const slug of ['chapel-hill', 'fort-collins', 'new-haven']) {
      const d = city(slug), r = run(d, 'clean');
      expect(r.proposed.jobs / sumTodayJobs(d)).toBeCloseTo(1, 2);
      expect(r.shortfall).toBeLessThan(1);
    }
  }, T);

  it('claims the pockets of land the lattice missed at build-out (F43)', () => {
    const d = city('chapel-hill'), out = run(d, 'clean', (p) => { p.growthMode = 'buildout'; });
    expect(out.cleanFit!.infillCenters).toBeGreaterThan(5);
    const target = run(d, 'clean', (p) => { p.targetResidents = d.manifest.baseline.population; });
    if (target.cleanFit!.intensity.hi === 1) expect(out.proposed.population).toBeGreaterThanOrEqual(target.proposed.population - 1);
  }, T);

  it('runs transit only between neighborhoods that are built (F44)', () => {
    for (const slug of ['madison', 'fort-collins', 'boulder']) {
      const r = run(city(slug), 'clean');
      const at = new Set(r.centers.map((c) => `${c.x},${c.y}`));
      for (const lines of [r.corridors, r.localRoutes!]) {
        expect(lines.length).toBeGreaterThan(0);
        for (let k = 0; k < lines.length; k += 2) expect(at.has(`${lines[k]},${lines[k + 1]}`)).toBe(true);
      }
    }
  }, T);

  it('puts every center on ground it can build on, with homes of its own (F54)', () => {
    for (const slug of ['cambridge', 'new-haven', 'madison']) {
      const d = city(slug), p = settings(d, 'clean'), r = runSimulation(d, p), { land } = landform(d, p);
      for (const c of r.centers) expect(land[Math.floor(c.y / 100) * d.manifest.nx + Math.floor(c.x / 100)]).toBeGreaterThan(0.3);
      const core = pickSeeds(d, land, terrainScore(d, p, true), 1)[0];
      expect(r.centers[0].id).toBe(`n${core}`); // growth starts where the clean slate does
    }
  }, T);
});

describe('growth', () => {
  it('raises intensity only once it has run out of land (F8)', () => {
    for (const slug of ['boulder', 'ann-arbor', 'fort-collins', 'new-haven', 'cambridge']) {
      const d = city(slug), p = settings(d, 'growth'), r = runSimulation(d, p);
      const buildable = landform(d, p).land.reduce((a, v) => a + (v > 0.02 ? 1 : 0), 0);
      if (r.growth!.intensity.hi > 1) expect(r.growth!.reached).toBeGreaterThan(0.98 * buildable);
      else expect(r.growth!.jobsShortfall).toBeLessThan(1);
    }
  }, T);

  it('stops when homes and jobs fit, and says how much it builds on (F46)', () => {
    const d = city('madison'), r = run(d, 'growth'), g = r.growth!;
    let ha = 0;
    for (let i = 0; i < d.n; i++) if (r.newFloor[i] > 0) ha += d.fields.city[i];
    expect(g.builtHa).toBeCloseTo(ha, 0);
    expect(g.builtHa).toBeLessThan(g.cells);
    expect(growthFitNote(r)).toMatch(/spanning .* of greenways and gaps/);
  }, T);

  it('measures its form on the land it builds on and the greenways that link it (F161)', () => {
    const d = city('boulder');
    const at = (directedness: number) => run(d, 'growth', (p) => { p.growth.directedness = directedness; }).growth!;
    const blob = at(0), tips = at(1);
    for (const g of [blob, tips]) {
      expect(g.reached).toBeGreaterThan(7000); // Boulder runs out of land, so growth joins everything it can cross to
      expect(g.cells).toBeLessThan(0.75 * g.reached);
      expect(g.cells).toBeGreaterThan(g.builtHa);
    }
    expect(blob.fractalDim).not.toBeCloseTo(tips.fractalDim, 3);
  }, T);

  it('lays out as many sites as the city needs, so the pattern on the map is the one it worked out (F47)', () => {
    // With the number of sites right, a city that settles into a pattern has about as much floor area as it needs, and little is trimmed.
    const d = city('fort-collins');
    const at = (model: GrowthModel, set: (p: Params) => void) => runGrowth(d, settings(d, 'growth', (p) => { p.growth.model = model; set(p); })).growth!;
    expect(at('annealing', (p) => { p.growth.temperature = 1.5; }).clusters).toBeGreaterThan(at('annealing', (p) => { p.growth.temperature = 0.05; }).clusters * 1.5);
    expect(at('gravity', (p) => { p.growth.spring = 1; }).clusters).toBeGreaterThan(at('gravity', (p) => { p.growth.spring = 0; }).clusters);
  }, T);

  it('averages the shape of the city over the runs, not only its figures (F45)', async () => {
    const d = city('boulder'), p = settings(d, 'growth', (q) => { q.growth.model = 'annealing'; q.growth.runs = 3; });
    const r = (await runGrowthEnsemble(d, p))!;
    const each = r.growth!.ensemble!.seeds.map((seed) => runSimulation(d, { ...p, growth: { ...p.growth, runs: 1, seed } }).growth!);
    for (const k of ['fractalDim', 'clusters', 'largestShare', 'cells', 'builtHa'] as const) expect(r.growth![k]).toBeCloseTo(each.reduce((a, g) => a + g[k], 0) / 3, 4);
    expect(r.growth!.intensity.hi).toBeCloseTo(each.reduce((a, g) => a + g.intensity.hi, 0) / 3, 6);
  }, T);

  it('rates land the same way whatever the growth settings (F125)', () => {
    const d = city('boulder');
    const a = run(d, 'growth', (p) => { p.growth.stick = 0.2; }), b = run(d, 'growth', (p) => { p.growth.stick = 0.9; });
    expect(Array.from(a.suitability)).toEqual(Array.from(b.suitability));
  }, T);
});

it('counts street figures over the built land, slivers at its edge included (F123)', () => {
  const d = city('boulder');
  const r = run(d, 'clean', (p) => { p.clean.pattern = 'hex'; });
  let built = 0;
  for (let i = 0; i < d.n; i++) if (r.newFloor[i] > 0) built++;
  const deg = new Map<number, number>();
  for (const v of r.network!.edges) deg.set(v, (deg.get(v) ?? 0) + 1);
  const nodes = [...deg.values()].filter((k) => k >= 3).length;
  expect(r.streetStats!.intersectionsPerKm2).toBeCloseTo(nodes / (built / 100), 4);
}, T);
