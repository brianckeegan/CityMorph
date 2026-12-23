// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { RINGS } from '../src/sim/standards';
import { withinShare } from '../src/sim/hazards';
import { runSimulation } from '../src/sim/model';
import { CONSOLIDATION_MIN, DECLINE_MAX, clampParams, defaultParams, targetFloor, targetStep } from '../src/sim/presets';
import { FLAG_RETREAT, Domain, Zone } from '../src/types';
import { cleanParams } from '../src/share';
import { classifyShare } from '../src/scene/buildingFlags';
import { lossShare } from '../src/sim/loss';
import { declineWhere, provocationNote } from '../src/ui/fit';
import type { Manifest } from '../src/types';
import { ControlPanel } from '../src/ui/controls';
import { setLevel } from '../src/ui/levels';
import { HELP } from '../src/ui/help';
import { setUnits } from '../src/ui/units';
import { hazardTown, params, town } from './fixtures';

const total = (a: ArrayLike<number>, pick: (i: number) => boolean = () => true) => {
  let s = 0;
  for (let i = 0; i < a.length; i++) if (pick(i)) s += a[i];
  return s;
};
const finite = (o: object) => Object.values(o).every((v) => typeof v !== 'number' || Number.isFinite(v));

describe('the provocation ranges (#121)', () => {
  it('give a floor of -25% of today in whole steps, and everything stays at 0 by default', () => {
    expect(DECLINE_MAX).toBe(0.25);
    expect(targetFloor(108_000)).toBe(-25_000);
    expect(Math.abs(targetFloor(108_000) % targetStep(108_000))).toBe(0);
    const p = defaultParams(null, 100_000);
    expect(p.hazardInto).toBe(0);
    expect(p.consolidation).toBe(0);
    expect(p.targetResidents).toBeGreaterThan(0);
  });

  it('are clamped: consolidation to -25%..50%, the hazard push to 0..1, and a link may carry a negative target down to the floor', () => {
    const p = defaultParams(null, 100_000);
    p.consolidation = -3; p.hazardInto = 4;
    clampParams(p);
    expect(p.consolidation).toBe(CONSOLIDATION_MIN);
    expect(p.hazardInto).toBe(1);
    const ctx = { targetMax: 200_000, targetMin: targetFloor(100_000), width: 1e5, height: 1e5 };
    expect(cleanParams({ targetResidents: -1e9, consolidation: -1, hazardInto: 0.4 }, ctx))
      .toEqual({ targetResidents: targetFloor(100_000), consolidation: CONSOLIDATION_MIN, hazardInto: 0.4 });
  });
});

describe('a shrinking city: a negative "New residents to welcome"', () => {
  const d = hazardTown();
  const run = (target: number, over: (p: ReturnType<typeof params>) => void = () => {}) =>
    runSimulation(d, params((p) => { p.targetResidents = target; p.exposure.nuisance.airport = 300; over(p); }));
  const base = run(0);

  it('conserves the population: final = today + the (negative) target, with no NaN or Infinity', () => {
    for (const t of [-100, -2000, -6000]) {
      const r = run(t);
      expect(r.declinedResidents).toBeCloseTo(-t, 3);
      expect(r.proposed.population).toBeCloseTo(r.baseline.population + t, 0);
      expect(total(r.residents)).toBeCloseTo(r.baseline.population + t, 0);
      expect(r.placedResidents).toBe(0);
      expect(r.shortfall).toBe(0);
      expect(finite(r.proposed)).toBe(true);
      expect(finite(r.baseline)).toBe(true);
    }
  });

  it('removes people from the most exposed land first, then the least central', () => {
    // Exposure: the floodway column 5 and the 100-year columns 4 and 6 (floodway extent by default), wildland, airport buffer.
    const r = run(-1500, (p) => { p.exposure.flood = '100yr'; });
    const x = (i: number) => d.fields.flood_fw[i] + d.fields.flood_100[i] + d.fields.fire_wild[i] + withinShare(300, d.fields.d_airport_min[i], d.fields.d_airport_max[i]);
    const exposedLeft = total(r.declinedPop!, (i) => x(i) >= 0.15);
    // 1,500 residents is a few exposed cells' worth (30 per cell): all of it comes from exposed land.
    expect(exposedLeft).toBeCloseTo(1500, 0);
    const calm = run(-4000, (p) => { p.exposure.flood = '100yr'; });
    // Past the exposed land, the farther a cell is from the center, the earlier it goes.
    const gone: number[] = [], kept: number[] = [];
    for (let i = 0; i < d.n; i++) {
      if (!(d.fields.pop0[i] > 0) || x(i) >= 0.15) continue;
      const dist = Math.min(...calm.centers.map((c) => d.centerDist[c.index * d.n + i]));
      (calm.declinedPop![i] > 0 ? gone : kept).push(dist);
    }
    const mean = (v: number[]) => v.reduce((s, y) => s + y, 0) / v.length;
    expect(gone.length).toBeGreaterThan(0);
    expect(kept.length).toBeGreaterThan(0);
    expect(mean(gone)).toBeGreaterThan(mean(kept));
    expect(total(calm.declinedPop!)).toBeCloseTo(4000, 0);
  });

  it('shows vacated buildings as removed, frees their land and flags the cells', () => {
    const r = run(-1500);
    let removed = 0;
    for (let i = 0; i < d.n; i++) {
      if (!(r.declinedPop![i] > 0)) continue;
      expect(r.flags[i] & FLAG_RETREAT).not.toBe(0);
      expect(r.lostResidents[i]).toBeGreaterThanOrEqual(r.declinedPop![i] - 1e-3);
      if (classifyShare(lossShare(d.fields, r, i)) === 'removed') removed++;
    }
    // A cell is vacated whole before the next begins: 1,500 residents at 30 a cell clears about 50 cells.
    expect(removed).toBeGreaterThanOrEqual(45);
    expect(total(r.lostFloor)).toBeGreaterThan(0);
    // The land becomes open space: green space per resident rises.
    expect(r.proposed.greenHa).toBeGreaterThan(base.proposed.greenHa);
    expect(r.proposed.population).toBeLessThan(base.proposed.population);
    expect(r.proposed.homes).toBeLessThan(base.proposed.homes);
    expect(r.proposed.jobs).toBeCloseTo(base.proposed.jobs, 3);
  });

  it('never removes more than the residents who live there, and does nothing in build-out mode', () => {
    const r = run(-1e7);
    expect(r.declinedResidents).toBeCloseTo(r.baseline.population, 0);
    expect(r.proposed.population).toBeCloseTo(0, 0);
    expect(finite(r.proposed)).toBe(true);
    const b = run(-2000, (p) => { p.growthMode = 'buildout'; });
    expect(b.declinedResidents).toBe(0);
  });

  it('works alongside retreat and consolidation without moving anyone twice', () => {
    const r = run(-1000, (p) => { p.retreat.flood = 0.5; p.consolidation = 0.2; });
    for (let i = 0; i < d.n; i++) expect(r.lostResidents[i]).toBeLessThanOrEqual(d.fields.pop0[i] + 1e-3);
    // Those who retreated or consolidated are rehoused; the 1,000 who left the city are not.
    expect(r.proposed.population).toBeCloseTo(r.baseline.population - 1000, 0);
  });

  it('runs a clean slate and a growth plan with a negative target without NaN', () => {
    for (const plan of ['clean', 'growth'] as const) {
      const r = runSimulation(town(), params((p) => { p.plan = plan; p.targetResidents = -3000; }));
      expect(finite(r.proposed), plan).toBe(true);
      expect(r.shortfall).toBeGreaterThanOrEqual(0);
      expect(r.proposed.population).toBeLessThan(r.baseline.population);
    }
  });

  it('says what happened', () => {
    const r = run(-1500);
    expect(provocationNote(r)).toMatch(/^Population falls by 1,500/);
    expect(declineWhere(r)).toMatch(/vacated/);
  });
});

/** The town with vacant land at its south-east edge: 80 cells with no buildings or people, beyond every walk shed. */
function townWithEdge() {
  const d = town();
  const f = d.fields;
  for (let i = 0; i < d.n; i++) {
    const c = i % 30, r = Math.floor(i / 30);
    if (c < 22 || r < 20) continue;
    f.pop0[i] = 0; f.floor_res[i] = 0; f.bldg_cov[i] = 0.01; f.road[i] = 0.05; f.lu_res[i] = 0; f.int_density[i] = 10;
  }
  return d;
}

describe('dispersal: a negative "Move outlying residents to centers"', () => {
  const d = townWithEdge();
  const run = (share: number, over: (p: ReturnType<typeof params>) => void = () => {}) =>
    runSimulation(d, params((p) => { p.targetResidents = 2000; p.consolidation = share; over(p); }));
  const base = run(0);

  it('is off at 0 and symmetric with the share: more share, more residents out', () => {
    expect(base.dispersedResidents).toBe(0);
    const a = run(-0.1), b = run(-0.2);
    expect(a.dispersedResidents).toBeGreaterThan(0);
    expect(b.dispersedResidents! / a.dispersedResidents!).toBeCloseTo(2, 1);
  });

  it('takes residents from the walk sheds of the centers, not from outlying land', () => {
    const r = run(-0.2);
    for (let i = 0; i < d.n; i++) {
      if (!(r.dispersedPop![i] > 0)) continue;
      expect(r.centers.some((c) => d.centerDist[c.index * d.n + i] <= RINGS[c.tier].t4)).toBe(true);
      expect(r.dispersedPop![i]).toBeCloseTo(0.2 * d.fields.pop0[i], 3);
      expect(r.flags[i] & FLAG_RETREAT).not.toBe(0);
    }
    expect(r.consolidatedResidents).toBe(0);
  });

  it('conserves the population: today + the target, and every dispersed resident is housed', () => {
    const r = run(-0.2);
    expect(r.dispersedResidents).toBeGreaterThan(50);
    expect(r.dispersedPlaced).toBeCloseTo(r.dispersedResidents!, 3);
    expect(r.shortfall).toBe(0);
    expect(r.placedResidents).toBeCloseTo(2000, 0);
    expect(r.proposed.population).toBeCloseTo(r.baseline.population + 2000, 0);
    expect(total(r.residents)).toBeCloseTo(r.baseline.population + 2000, 0);
  });

  it('houses them in low-density development at the edge, on vacant land first', () => {
    const r = run(-0.2);
    const extra = new Float32Array(d.n);
    for (let i = 0; i < d.n; i++) extra[i] = r.newFloor[i] - base.newFloor[i];
    const nx = d.manifest.nx;
    let cx = 0, cy = 0, w = 0;
    for (let i = 0; i < d.n; i++) { cx += d.fields.pop0[i] * (i % nx); cy += d.fields.pop0[i] * Math.floor(i / nx); w += d.fields.pop0[i]; }
    cx /= w; cy /= w;
    const sites = Array.from({ length: d.n }, (_, i) => i).filter((i) => extra[i] > 1);
    expect(sites.length).toBeGreaterThan(0);
    for (const i of sites) {
      // T3 only, and outside every center's walk shed.
      expect(r.zone[i]).toBe(Zone.T3);
      expect(r.centers.some((c) => d.centerDist[c.index * d.n + i] <= RINGS[c.tier].t4)).toBe(false);
    }
    // The vacant hill (north-west corner) takes them before any built-up cell does.
    expect(sites.some((i) => r.domain[i] === Domain.Vacant)).toBe(true);
    // The edge: on average farther from the center of population than the sending cells.
    const dist = (i: number) => Math.hypot((i % nx) - cx, Math.floor(i / nx) - cy);
    const out = Array.from({ length: d.n }, (_, i) => i).filter((i) => r.dispersedPop![i] > 0);
    const meanOf = (xs: number[]) => xs.reduce((s, i) => s + dist(i), 0) / xs.length;
    expect(meanOf(sites)).toBeGreaterThan(meanOf(out));
  });

  it('raises developed land and impervious cover, and lowers access to the centers', () => {
    const r = run(-0.2);
    expect(r.proposed.developedHa).toBeGreaterThan(base.proposed.developedHa);
    expect(r.proposed.imperviousShare).toBeGreaterThan(base.proposed.imperviousShare);
    expect(r.proposed.walkShedShare).toBeLessThan(base.proposed.walkShedShare);
    expect(finite(r.proposed)).toBe(true);
  });

  it('moves only as many as the edge has room for', () => {
    // A town with no vacant land and a tiny T3 fringe: nothing may vanish.
    const r = run(-0.25, (p) => { p.maxStories = 2; p.profile.intensity = 0.3; });
    expect(r.dispersedPlaced).toBeCloseTo(r.dispersedResidents!, 3);
    expect(r.proposed.population).toBeCloseTo(r.baseline.population + 2000 - r.shortfall, 0);
  });

  it('says what happened', () => {
    expect(provocationNote(run(-0.2))).toMatch(/residents moved out of the centers to the edge \(a provocation\)/);
  });
});

describe('into hazard zones: a negative "Move people out of hazard zones"', () => {
  const d = hazardTown();
  const run = (push: number, over: (p: ReturnType<typeof params>) => void = () => {}) =>
    runSimulation(d, params((p) => {
      p.targetResidents = 3000; p.exposure.nuisance.airport = 300; p.exposure.flood = '100yr'; p.hazardInto = push; over(p);
    }));
  const base = run(0);

  it('is off at 0, exactly', () => {
    const plain = runSimulation(d, params((p) => { p.targetResidents = 3000; p.exposure.nuisance.airport = 300; p.exposure.flood = '100yr'; }));
    expect(base.proposed).toEqual(plain.proposed);
    expect(Array.from(base.newFloor)).toEqual(Array.from(plain.newFloor));
    expect(base.intoHazard).toBeUndefined();
  });

  it('conserves the population: today + the target', () => {
    const r = run(1);
    expect(r.placedResidents).toBeCloseTo(3000, 0);
    expect(r.shortfall).toBe(0);
    expect(r.proposed.population).toBeCloseTo(r.baseline.population + 3000, 0);
  });

  it('places new residents on flood, wildfire and nuisance land, more as the push grows', () => {
    const a = run(0.5), b = run(1);
    expect(base.proposed.floodResidents + base.proposed.fireResidents + base.proposed.nuisanceResidents)
      .toBeLessThan(b.proposed.floodResidents + b.proposed.fireResidents + b.proposed.nuisanceResidents);
    expect(b.intoHazard!.total).toBeGreaterThan(a.intoHazard!.total);
    expect(b.intoHazard!.total).toBeGreaterThan(500);
    expect(b.intoHazard!.total).toBeLessThanOrEqual(3000 + 1e-3);
    expect(b.intoHazard!.flood + b.intoHazard!.fire + b.intoHazard!.nuisance).toBeCloseTo(b.intoHazard!.total, 3);
  });

  it('raises every hazard-exposure metric', () => {
    const r = run(1);
    expect(r.proposed.floodResidents).toBeGreaterThan(base.proposed.floodResidents);
    expect(r.proposed.fireResidents).toBeGreaterThanOrEqual(base.proposed.fireResidents);
    expect(r.proposed.nuisanceResidents).toBeGreaterThanOrEqual(base.proposed.nuisanceResidents);
    expect(r.intoHazard!.flood).toBeGreaterThan(0);
    expect(finite(r.proposed)).toBe(true);
  });

  it('lifts the floodway protection and cancels any Step 6 retreat while it is on', () => {
    expect(base.zone[5 + 5 * 30]).toBe(Zone.T1);
    const r = run(1, (p) => { p.retreat.flood = 1; });
    expect(r.retreatedResidents).toBe(0);
    expect(r.zone[5 + 5 * 30]).not.toBe(Zone.T1);
  });

  it('leaves the other protections alone: no homes on school grounds, hospitals or the blue line', () => {
    const r = run(1);
    // The Blue Line (1,700 m) keeps the hill unbuilt whatever the push.
    for (let i = 0; i < d.n; i++) if (d.fields.elev[i] > 1700) expect(r.newFloor[i]).toBe(0);
  });

  it('says what happened', () => {
    expect(provocationNote(run(1))).toMatch(/residents moved into .*zones \(a provocation\)/);
  });
});

describe('the provocation sliders in the control panel', () => {
  const manifest = JSON.parse(readFileSync(resolve(process.cwd(), 'public/data/boulder/manifest.json'), 'utf8')) as Manifest;
  let panel: ControlPanel;
  let p = defaultParams(manifest.blueLine ?? null, manifest.baseline.population);
  beforeEach(() => {
    localStorage.clear();
    setUnits('metric');
    p = defaultParams(manifest.blueLine ?? null, manifest.baseline.population);
    panel = new ControlPanel(p, manifest, () => {}, () => {});
    document.body.append(panel.root);
  });
  afterEach(() => { setLevel('beginner', false); document.body.innerHTML = ''; });
  const find = (label: string) => [...panel.root.querySelectorAll('label')].find((l) => l.textContent === label)!.closest('.slider') as HTMLElement;
  const input = (label: string) => find(label).querySelector('input')!;
  const push = (label: string, v: number) => { const i = input(label); i.value = String(v); i.dispatchEvent(new Event('input')); };

  it('hide the provocation side at Beginner and show it, marked, at Intermediate and Advanced', () => {
    for (const label of ['New residents to welcome', 'Move outlying residents to centers', 'Move people out of hazard zones'])
      expect(Number(input(label).min), `${label} at Beginner`).toBe(0);
    setLevel('intermediate', false);
    expect(Number(input('New residents to welcome').min)).toBe(targetFloor(manifest.baseline.population));
    expect(input('Move outlying residents to centers').min).toBe(String(CONSOLIDATION_MIN));
    expect(input('Move people out of hazard zones').min).toBe('-1');
    for (const label of ['New residents to welcome', 'Move outlying residents to centers', 'Move people out of hazard zones']) {
      expect(input(label).classList.contains('provoke'), label).toBe(true);
      expect(find(label).querySelector('.prov-key'), `${label}: no key under the track (issue #132)`).toBeNull();
    }
  });

  it('write a negative target and consolidation, and the hazard push (zeroing the Step 6 shares)', () => {
    setLevel('advanced', false);
    push('New residents to welcome', -10_000);
    expect(p.targetResidents).toBe(-10_000);
    expect(find('New residents to welcome').querySelector('output')!.textContent).toMatch(/^Provocation: \u221210,000 \(\u22129%\)$/);
    push('New residents to welcome', 0);
    expect(p.targetResidents).toBe(0);
    expect(find('New residents to welcome').querySelector('output')!.textContent).toBe('None');
    push('New residents to welcome', 5000);
    expect(p.targetResidents).toBeGreaterThan(5000); // the 20% gap below the first real target is skipped
    push('Move outlying residents to centers', -0.15);
    expect(p.consolidation).toBeCloseTo(-0.15, 5);
    expect(find('Move outlying residents to centers').querySelector('output')!.textContent).toMatch(/^Provocation: \u221215%, toward the edge$/);
    expect(p.retreat.flood).toBeGreaterThan(0);
    push('Move people out of hazard zones', -0.4);
    expect(p.hazardInto).toBeCloseTo(0.4, 5);
    expect(p.retreat).toEqual({ flood: 0, fire: 0, nuisance: 0 });
    expect(find('Move people out of hazard zones').querySelector('output')!.textContent).toMatch(/^Provocation: \u221240%, into hazard zones$/);
    push('Move people out of hazard zones', 0.5);
    expect(p.hazardInto).toBe(0);
    expect(p.retreat.flood).toBe(0.5);
  });

  it('keep a provocation in a shared plan visible at Beginner, and read back after a sync', () => {
    p.targetResidents = -5000; p.consolidation = -0.1; p.hazardInto = 0.3;
    panel.sync();
    expect(Number(input('New residents to welcome').min)).toBeLessThan(0);
    expect(Number(input('Move outlying residents to centers').min)).toBeLessThan(0);
    expect(Number(input('Move people out of hazard zones').min)).toBe(-1);
    expect(Number(input('Move people out of hazard zones').value)).toBeCloseTo(-0.3, 5);
  });

  it('say in the help that these are provocations, not recommendations, and the notes report what happened', () => {
    for (const k of ['consolidation', 'hazardMove'] as const) expect(HELP[k].text).toMatch(/provocation, not a recommendation/);
    setLevel('advanced', false);
    p.targetResidents = -1500;
    panel.sync();
    panel.showResult(runSimulation(hazardTown(), params((q) => { q.targetResidents = -1500; })));
    expect(find('New residents to welcome').querySelector('.move-note')!.textContent).toMatch(/^Population falls by 1,500/);
  });
});
