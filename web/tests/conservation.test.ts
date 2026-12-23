import { describe, expect, it } from 'vitest';
import { civicKept } from '../src/sim/civic';
import { runSimulation } from '../src/sim/model';
import { defaultParams } from '../src/sim/presets';
import { PER_RESIDENT, ZONE_STANDARDS } from '../src/sim/standards';
import { type CellData, Domain, type Params, type PlanMode, type SimResult } from '../src/types';
import { realCity } from './realCity';

/** Nothing is lost or counted twice: residents, floor area and land add up in every plan, whatever is switched on. */
const CASES: [string, (p: Params) => void][] = [
  ['the defaults', () => {}],
  ['every overlay', (p) => { p.access.on = true; p.water.on = true; p.water.depave = 1; p.street.on = true; p.street.mode = 'superblocks'; p.street.reclaim = 1; p.rightsize.on = true; p.parkingReform = 1; }],
  ['retreat, flood works and consolidation', (p) => {
    p.retreat = { flood: 1, fire: 1, nuisance: 1 }; p.exposure.flood = '100yr'; p.mitigation.measure = 'fill'; p.mitigation.reduction = 0.5; p.consolidation = 0.5; p.maxStories = 3;
  }],
  ['a falling population', (p) => { p.targetResidents = -8000; p.rightsize.on = true; p.water.on = true; }],
];
const sum = (a: ArrayLike<number>) => { let s = 0; for (let i = 0; i < a.length; i++) s += a[i]; return s; };
const near = (got: number, want: number, what: string, part = 1e-5) => expect(Math.abs(got - want), `${what}: ${got} for ${want}`).toBeLessThan(part * Math.max(Math.abs(want), 1) + 1e-6);

function checkResidents(p: Params, r: SimResult): void {
  // Everyone here today is still here, plus those placed, less those who found no room or whom a falling population took.
  const gone = (r.declinedResidents ?? 0) + (r.cleanFit?.displaced ?? 0) + (r.growth?.displaced ?? 0);
  const placed = r.plan === 'repair' ? r.placedResidents - gone : r.placedResidents - (r.cleanFit?.displaced ?? r.growth?.displaced ?? 0);
  near(r.proposed.population, r.baseline.population + placed, 'residents');
  near(sum(r.residents), r.proposed.population, 'residents by cell');
  if (p.targetResidents > 0) near(r.placedResidents + r.shortfall, p.targetResidents, 'the target');
}

function checkFloor(d: CellData, r: SimResult): void {
  const f = d.fields, kept = civicKept(d);
  for (let i = 0; i < d.n; i++) {
    const today = f.floor_res[i] + f.floor_nonres[i];
    const stays = r.plan === 'repair' ? today - r.lostFloor![i] : (kept?.share[i] ?? 0) * today;
    if (Math.abs(r.totalFloor[i] - stays - r.newFloor[i]) > 0.01 * Math.max(1, today / 100)) throw new Error(`floor area of cell ${i}: ${r.totalFloor[i]} for ${stays} + ${r.newFloor[i]}`);
  }
  if (r.plan !== 'repair') return;
  // The new floor holds everyone placed and everyone who moved.
  let homes = 0;
  for (let i = 0; i < d.n; i++) if (r.newFloor[i] > 0) homes += (r.newFloor[i] * ZONE_STANDARDS[r.zone[i]].resShare) / PER_RESIDENT;
  near(homes, r.proposed.population - (r.baseline.population - sum(r.lostResidents)), 'residents of the new floor');
}

function checkLand(d: CellData, r: SimResult): void {
  const f = d.fields, a = d.manifest.cellSize ** 2 / 10_000, c = r.landCover;
  let green = 0, paved = 0, developed = 0, land = 0, today = 0;
  for (let i = 0; i < d.n; i++) {
    if (r.domain[i] === Domain.Outside) continue;
    const ha = a * f.city[i];
    land += ha;
    green += c.green[i] * ha;
    paved += c.paved[i] * ha;
    developed += c.developed[i] * ha;
    // Dry land is developed or open: what is not developed is green, but for the pavement on it. Land people left keeps its streets, and
    // counts half where right-sizing makes it productive, so it is checked by the totals only.
    const wet = Math.min(1, f.water[i]), missing = 1 - wet - c.developed[i] - c.green[i] - (c.developed[i] > 0 ? 0 : c.paved[i]);
    if ((missing > 1e-5 && !(r.lostResidents[i] > 0)) || c.developed[i] > 1 - wet + 1e-6) throw new Error(`cell ${i}: ${c.developed[i]} developed, ${c.green[i]} green, ${wet} water`);
    // Today's layers overlap in places (a paved path in a park). A plan never adds to that.
    const overlap = r.plan === 'repair' ? Math.max(0, Math.min(1, Math.max(f.open[i], f.park[i])) + Math.min(1, f.bldg_cov[i] + f.road[i] + f.parking[i]) - 1) : 0;
    today += overlap * ha;
    if (c.green[i] < 0 || c.paved[i] < 0 || c.green[i] + c.paved[i] > 1 + overlap + 1e-6) throw new Error(`land cover of cell ${i}: ${c.green[i]} green and ${c.paved[i]} paved, ${overlap} of it twice today`);
  }
  near(r.proposed.greenHa, green, 'green space');
  near(r.proposed.developedHa, developed, 'developed land');
  near(r.proposed.imperviousShare, paved / land, 'impervious share');
  expect(green + paved).toBeLessThanOrEqual(land + today + 1e-6);
}

describe('residents, floor area and land are conserved', () => {
  for (const slug of ['boulder', 'tempe']) for (const plan of ['repair', 'clean', 'growth'] as PlanMode[]) for (const [name, set] of CASES)
    it(`${slug}, ${plan}, with ${name}`, () => {
      const d = realCity(slug);
      const p = defaultParams(d.manifest.blueLine, d.manifest.baseline.population);
      p.plan = plan;
      set(p);
      const r = runSimulation(d, p);
      checkResidents(p, r);
      checkFloor(d, r);
      checkLand(d, r);
    }, 60_000);
});
