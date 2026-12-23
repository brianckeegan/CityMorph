// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { lossShare } from '../src/sim/loss';
import { RINGS } from '../src/sim/standards';
import { runSimulation } from '../src/sim/model';
import { CONSOLIDATION_MAX, clampParams, defaultParams } from '../src/sim/presets';
import { FLAG_RETREAT, type Manifest, type PlanMode, Domain, Zone } from '../src/types';
import { ControlPanel } from '../src/ui/controls';
import { CONTROL_LEVELS } from '../src/ui/levels';
import { PLANS, shownInPlan } from '../src/ui/plans';
import { setUnits } from '../src/ui/units';
import { movesNote } from '../src/ui/fit';
import { hazardTown, params, town } from './fixtures';

const total = (a: ArrayLike<number>, pick: (i: number) => boolean = () => true) => {
  let s = 0;
  for (let i = 0; i < a.length; i++) if (pick(i)) s += a[i];
  return s;
};

describe('consolidation (#116)', () => {
  const d = town();
  const run = (share: number, over: (p: ReturnType<typeof params>) => void = () => {}, data = d) =>
    runSimulation(data, params((p) => { p.targetResidents = 2000; p.consolidation = share; over(p); }));

  it('is off by default, and 0 gives exactly the results without it', () => {
    expect(defaultParams(null, 100_000).consolidation).toBe(0);
    const off = runSimulation(d, params((p) => { p.targetResidents = 2000; }));
    const zero = run(0);
    expect(zero.consolidatedResidents).toBe(0);
    expect(total(zero.consolidatedPop)).toBe(0);
    expect(zero.proposed).toEqual(off.proposed);
    expect(Array.from(zero.newFloor)).toEqual(Array.from(off.newFloor));
    expect(Array.from(zero.lostResidents)).toEqual(Array.from(off.lostResidents));
    expect(Array.from(zero.sector)).toEqual(Array.from(off.sector));
    expect(zero.placedResidents).toBe(off.placedResidents);
  });

  it('sends residents from outlying sprawl cells, never from a walk shed or a protected cell', () => {
    const r = run(0.3);
    expect(r.consolidatedResidents).toBeGreaterThan(0);
    let cells = 0;
    for (let i = 0; i < d.n; i++) {
      if (!(r.consolidatedPop[i] > 0)) continue;
      cells++;
      expect(r.domain[i]).toBe(Domain.SprawlResidential);
      expect(r.zone[i]).toBe(Zone.T3);
      // Outside the T4 walk shed of every center.
      for (const c of r.centers) expect(d.centerDist[c.index * d.n + i]).toBeGreaterThan(RINGS[c.tier].t4);
      expect(r.consolidatedPop[i]).toBeCloseTo(0.3 * d.fields.pop0[i], 3);
      expect(r.flags[i] & FLAG_RETREAT).not.toBe(0);
    }
    expect(cells).toBeGreaterThan(0);
    // Cells in the centers' own walk sheds stay put.
    for (const c of r.centers) for (let i = 0; i < d.n; i++) if (d.centerDist[c.index * d.n + i] <= RINGS[c.tier].t4) expect(r.consolidatedPop[i]).toBe(0);
    expect(total(r.consolidatedPop)).toBeCloseTo(r.consolidatedResidents, 3);
  });

  it('rehouses them first in the core and town walk sheds, and conserves the population', () => {
    const r = run(0.3);
    const moved = r.consolidatedResidents;
    expect(r.shortfall).toBe(0);
    expect(r.placedResidents).toBeCloseTo(2000, 0);
    // Total = today + new: those who left are housed again.
    expect(r.proposed.population).toBeCloseTo(r.baseline.population + 2000, 0);
    expect(total(r.residents)).toBeCloseTo(r.baseline.population + 2000, 0);
    // The new floor reaches the centers: more of it lands in the walk sheds than without consolidation.
    const near = (x: typeof r) => total(x.newFloor, (i) => x.centers.some((c) => c.tier !== 'neighborhood' && d.centerDist[c.index * d.n + i] <= 800));
    const base = run(0);
    expect(near(r)).toBeGreaterThan(near(base));
    // A bigger share houses more people in the centers: floor grows by about what moved.
    expect(total(r.newFloor) - total(base.newFloor)).toBeGreaterThan(0);
    expect(moved).toBeGreaterThan(100);
  });

  it('grows with the share, and the share tops out at the slider maximum', () => {
    const a = run(0.1).consolidatedResidents, b = run(0.3).consolidatedResidents;
    expect(b).toBeGreaterThan(a);
    expect(b / a).toBeCloseTo(3, 1);
    const p = params((q) => { q.consolidation = 9; });
    expect(clampParams(p).consolidation).toBe(CONSOLIDATION_MAX);
  });

  it('shows on the change map like retreat: loss share, removed floor, no new homes on the cells that lose people', () => {
    const r = run(0.3);
    for (let i = 0; i < d.n; i++) {
      if (!(r.consolidatedPop[i] > 0)) continue;
      expect(r.lostResidents[i]).toBeCloseTo(r.consolidatedPop[i], 4);
      expect(r.lostFloor[i]).toBeGreaterThan(0);
      expect(lossShare(d.fields, r, i)).toBeCloseTo(0.3, 3);
      expect(r.newFloor[i]).toBe(0);
      expect(r.residents[i]).toBeCloseTo(d.fields.pop0[i] * 0.7, 3);
    }
    expect(total(r.lostResidents)).toBeCloseTo(r.consolidatedResidents + r.retreatedResidents, 3);
  });

  it('turns the freed lots into open space', () => {
    const base = run(0), r = run(0.3);
    expect(r.consolidatedOpenHa).toBeGreaterThan(0);
    expect(r.proposed.greenHa).toBeGreaterThan(base.proposed.greenHa);
  });

  it('counts a resident once when retreat and consolidation overlap', () => {
    const haz = hazardTown();
    const both = (c: number, fire: number) => runSimulation(haz, params((p) => {
      p.targetResidents = 2000; p.consolidation = c; p.retreat.fire = fire; p.retreat.flood = 0.5;
    }));
    const r = both(0.4, 0.5);
    expect(r.retreatedResidents).toBeGreaterThan(0);
    expect(r.consolidatedResidents).toBeGreaterThan(0);
    let overlap = 0;
    for (let i = 0; i < haz.n; i++) {
      // Nobody loses more than they have, and consolidation takes its share of what retreat left behind.
      expect(r.lostResidents[i]).toBeLessThanOrEqual(haz.fields.pop0[i] + 1e-3);
      expect(r.residents[i]).toBeGreaterThanOrEqual(-1e-3);
      if (r.consolidatedPop[i] > 0) {
        const retreat = r.lostResidents[i] - r.consolidatedPop[i];
        expect(r.consolidatedPop[i]).toBeCloseTo(0.4 * (haz.fields.pop0[i] - retreat), 3);
        if (retreat > 0) overlap++;
      }
    }
    // Retreat alone, and consolidation alone, move the same people they do together, never more than a cell has.
    const alone = both(0, 0.5), only = both(0.4, 0);
    expect(r.retreatedResidents).toBeCloseTo(alone.retreatedResidents, 3);
    expect(r.consolidatedResidents).toBeLessThanOrEqual(only.consolidatedResidents + 1e-3);
    expect(total(r.lostResidents)).toBeLessThan(alone.retreatedResidents + only.consolidatedResidents + 1e-3);
    expect(r.proposed.population).toBeCloseTo(r.baseline.population + 2000, 0);
    expect(r.shortfall).toBe(0);
    expect(overlap).toBeGreaterThan(0); // the fixture has outlying cells that are also exposed
  });

  it('does nothing in the clean slate and growth plans', () => {
    for (const plan of ['clean', 'growth'] as PlanMode[]) {
      const a = runSimulation(d, params((p) => { p.plan = plan; p.targetResidents = 1500; }));
      const b = runSimulation(d, params((p) => { p.plan = plan; p.targetResidents = 1500; p.consolidation = 0.4; }));
      expect(b.consolidatedResidents).toBe(0);
      expect(b.proposed.population).toBeCloseTo(a.proposed.population, 3);
    }
  });

  it('reports the two moves separately in the fit note', () => {
    const haz = hazardTown();
    const r = runSimulation(haz, params((p) => { p.targetResidents = 2000; p.consolidation = 0.4; p.retreat.fire = 0.5; }));
    const note = movesNote(r)!;
    expect(note).toMatch(/move out of hazard zones/);
    expect(note).toMatch(/move from outlying areas/);
    expect(movesNote(runSimulation(d, params()))).toBeNull();
  });
});

describe('the consolidation slider', () => {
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
  afterEach(() => { document.body.innerHTML = ''; });

  const find = () => [...panel.root.querySelectorAll('label')].find((l) => l.textContent === 'Move outlying residents to centers')!.closest('.slider') as HTMLElement;

  it('sits at Beginner, with Beginner help, and acts in sprawl repair only', () => {
    expect(CONTROL_LEVELS.consolidation).toBe('beginner');
    const s = find();
    expect(s.dataset.level).toBe('beginner');
    expect(shownInPlan(s, 'repair')).toBe(true);
    expect(shownInPlan(s, 'clean')).toBe(false);
    expect(shownInPlan(s, 'growth')).toBe(false);
    expect(PLANS).toEqual(['repair', 'clean', 'growth']);
    expect(s.querySelector('.explain')!.textContent!.length).toBeGreaterThan(40);
  });

  it('writes the share, in 0-50%', () => {
    const input = find().querySelector('input')!;
    expect(input.min).toBe('0');
    expect(input.max).toBe(String(CONSOLIDATION_MAX));
    input.value = '0.25';
    input.dispatchEvent(new Event('input'));
    expect(p.consolidation).toBe(0.25);
  });

  it('shows the count once the model has run', () => {
    const input = find().querySelector('input')!;
    input.value = '0.2';
    input.dispatchEvent(new Event('input'));
    const r = runSimulation(town(), params((q) => { q.consolidation = 0.2; q.targetResidents = 1000; }));
    panel.showResult(r);
    expect(find().querySelector('.move-note')!.textContent).toMatch(/residents move from outlying areas toward centers/);
    expect(find().querySelector('output')!.textContent).toBe('20%');
  });

  it('follows a profile or a shared link back to its value', () => {
    p.consolidation = 0.35;
    panel.sync();
    expect(find().querySelector('input')!.value).toBe('0.35');
  });
});
