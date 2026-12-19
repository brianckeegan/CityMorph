// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { runSimulation } from '../src/sim/model';
import { defaultParams } from '../src/sim/presets';
import type { Manifest, PlanMode } from '../src/types';
import { ControlPanel } from '../src/ui/controls';
import { setUnits } from '../src/ui/units';
import { PLANS, actsIn, shownInPlan } from '../src/ui/plans';
import { hazardTown, params } from './fixtures';

const manifest = JSON.parse(readFileSync(resolve(process.cwd(), 'public/data/boulder/manifest.json'), 'utf8')) as Manifest;

/** The name a control goes by: its label, under the feature it belongs to ("Wildfire: Share who move"). */
function nameOf(e: Element): string {
  const feat = e.closest('.feature')?.querySelector(':scope > .feature-name')?.textContent?.replace(/\s*i$/, '').trim();
  let label = e.getAttribute('aria-label') ?? '';
  if (!label) {
    const id = e.getAttribute('id');
    label = (id && e.ownerDocument.querySelector(`label[for="${id}"]`)?.textContent) || e.closest('label.toggle')?.textContent || '';
  }
  label = label.trim();
  return feat && feat !== label ? `${feat}: ${label}` : label;
}

let panel: ControlPanel;
let params0 = defaultParams(manifest.blueLine ?? null, manifest.baseline.population);

function show(plan: PlanMode): Set<string> {
  const btn = [...panel.root.querySelectorAll<HTMLButtonElement>('.plan-switch button')][PLANS.indexOf(plan)];
  btn.click();
  const out = new Set<string>();
  const all = panel.root.querySelectorAll('input[type=range], select, input[type=checkbox], .segmented[role=radiogroup]');
  for (const e of all) {
    if (!shownInPlan(e, plan)) continue;
    // The plan switch itself and controls the page hides for another reason (a closed growth model) are not counted.
    if (e.closest('.plan-switch') || e.closest('[hidden]')) continue;
    out.add(nameOf(e));
  }
  return out;
}

beforeEach(() => {
  localStorage.clear();
  setUnits('metric');
  params0 = defaultParams(manifest.blueLine ?? null, manifest.baseline.population);
  panel = new ControlPanel(params0, manifest, () => {}, () => {});
  document.body.append(panel.root);
});
afterEach(() => { document.body.innerHTML = ''; });

/** Controls whose visibility depends on the plan: the plans each one acts in. */
const R = 'repair', C = 'clean', G = 'growth';
const ACTS: Record<string, PlanMode[]> = {
  'Regional urban cores': [R], 'Town centers': [R], 'Neighborhood centers': [R], 'Site centers by': [R],
  'Transit emphasis': [R, C],
  'Neighborhood bus routes': [C], 'Local stop spacing': [C], 'Keep airports and seaports': [C], 'Jobs to plan': [C],
  'Street conversion': [R],
  'Street pattern': [C, G],
  'Growth mode': [R, C],
  'Growth model': [G], 'Seeds': [G], 'Directedness': [G],
  'Public view parks': [R, C],
  'Retreat from flooding': [R, C], 'Retreat from wildfire': [R, C], 'Retreat from nuisances': [R, C],
  'Floodplains: Share who move': [R], 'Wildfire: Share who move': [R], 'Nuisances & aviation noise: Share who move': [R],
  'Flood extent': [R, C],
  // What every plan reads: shown in all three.
  'Wildfire extent': [R, C, G], 'Fire buffer': [R, C, G], 'Industrial land buffer': [R, C, G], 'Aviation noise at or above': [R, C, G],
  'Mitigate flooding': [R, C, G], 'Measure': [R, C, G], 'Floodplain reduction': [R, C, G], 'Residual-risk penalty': [R, C, G],
  'Intensity': [R, C, G], 'Height limit': [R, C, G], 'Green budget': [R, C, G], 'Terrain sensitivity': [R, C, G],
  'Floodplains (FEMA): Weight': [R, C, G], 'Floodplains (FEMA): Offset from 100-yr floodplain': [R, C, G],
  'New residents to welcome': [R, C, G],
  'Avoid wildfire land': [R, C, G], 'Avoid nuisance land': [R, C, G],
};

describe('which controls each plan shows', () => {
  for (const plan of PLANS) {
    it(`${plan}: shows what acts and hides what does nothing`, () => {
      const visible = show(plan);
      for (const [name, plans] of Object.entries(ACTS)) {
        const present = [...visible].some((v) => v === name || v.endsWith(`: ${name}`));
        expect(present, `${name} in ${plan}`).toBe(plans.includes(plan));
      }
    });
  }

  it('every plan tag names real plans', () => {
    for (const e of panel.root.querySelectorAll<HTMLElement>('[data-plans]'))
      for (const p of e.dataset.plans!.split(' ')) expect(PLANS).toContain(p);
  });

  it('growth shows the wildfire and nuisance settings that steer it, and no retreat setting', () => {
    const visible = [...show(G)].join('|');
    expect(visible).toMatch(/Wildfire extent/);
    expect(visible).toMatch(/Fire buffer/);
    expect(visible).toMatch(/Industrial land buffer/);
    expect(visible).not.toMatch(/Share who move|Retreat from/);
  });

  it('untagged controls act in every plan', () => {
    const div = document.createElement('div');
    for (const p of PLANS) expect(actsIn(div, p)).toBe(true);
  });
});

describe('a retreat share outside sprawl repair is inert', () => {
  const d = hazardTown();
  const sig = (r: ReturnType<typeof runSimulation>) => [Array.from(r.zone).join(''), Array.from(r.residents).map((v) => Math.round(v)).join(','), r.placedResidents, r.retreatedResidents].join('|');
  const run = (plan: PlanMode, retreat: { flood: number; fire: number; nuisance: number }) =>
    runSimulation(d, params((p) => { p.plan = plan; p.targetResidents = 3000; p.retreat = retreat; }));

  it('growth ignores every retreat share, on or off', () => {
    const off = sig(run('growth', { flood: 0, fire: 0, nuisance: 0 }));
    expect(sig(run('growth', { flood: 1, fire: 1, nuisance: 1 }))).toBe(off);
    expect(sig(run('growth', { flood: 0.25, fire: 0.5, nuisance: 0.75 }))).toBe(off);
  });

  it('clean slate reads only whether a hazard\u2019s switch is on, never the share', () => {
    const low = sig(run('clean', { flood: 0.05, fire: 0.05, nuisance: 0.05 }));
    expect(sig(run('clean', { flood: 1, fire: 1, nuisance: 1 }))).toBe(low);
    expect(sig(run('clean', { flood: 0.4, fire: 0.7, nuisance: 0.2 }))).toBe(low);
  });
});
