// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { runSimulation } from '../src/sim/model';
import { defaultParams } from '../src/sim/presets';
import type { Nuisance, Params } from '../src/types';
import { ControlPanel } from '../src/ui/controls';
import { overridden } from '../src/ui/overridden';
import { loadBundle } from './bundle';

/** A note that a setting has no effect is true: with it showing, moving the setting leaves the plan as it was (#188). */
const CASES: [note: string, over: (p: Params) => void, move: (p: Params) => void, kind?: Nuisance][] = [
  ...(['flood', 'stream', 'lake', 'slope', 'quasi'] as const).map((k): (typeof CASES)[number] =>
    [`${k}.b`, (p) => { p.penalties[k].weight = 0; }, (p) => { p.penalties[k].buffer = k === 'slope' ? 5 : 200; }]),
  ['flood.w', (p) => { p.hazardInto = 1; }, (p) => { p.penalties.flood.weight = 0; }],
  ['fire.w', (p) => { p.hazardInto = 1; }, (p) => { p.penalties.fire.weight = 0; }],
  ['nuisance.w', (p) => { p.hazardInto = 1; }, (p) => { p.penalties.nuisance.weight = 0; }],
  ['natFloodway', (p) => { p.hazardInto = 0.3; }, (p) => { p.natural.floodway = false; }],
  ['mitigation.penalty', (p) => { p.mitigation.reduction = 0; }, (p) => { p.mitigation.penalty = 1; }],
  ['buffer.nuisance', (p) => { p.relocate.airport = true; p.retreat.nuisance = 0.5; }, (p) => { p.exposure.nuisance.airport = 1000; }, 'airport'],
  ['noise', (p) => { p.relocate.airport = true; p.retreat.nuisance = 0.5; p.exposure.noise = 65; }, (p) => { p.exposure.noise = 45; }],
  ['buffer.nuisance', (p) => { p.plan = 'clean'; p.clean.keepInfrastructure = false; p.retreat.nuisance = 0.5; }, (p) => { p.exposure.nuisance.airport = 1000; }, 'airport'],
  ['noise', (p) => { p.plan = 'clean'; p.clean.keepInfrastructure = false; p.retreat.nuisance = 0.5; p.exposure.noise = 65; }, (p) => { p.exposure.noise = 45; }],
  ['street', (p) => { p.plan = 'clean'; }, (p) => { p.street.on = true; p.street.reclaim = 1; }],
  ['street', (p) => { p.plan = 'growth'; }, (p) => { p.street.on = true; p.street.reclaim = 1; }],
];

describe('notes on settings another setting overrides', () => {
  it.each(CASES)('%s has no effect when its note says so', (key, over, move, kind = 'industry') => {
    for (const slug of ['boulder', 'tempe']) {
      const d = loadBundle(slug), p = defaultParams(d.manifest.blueLine, d.manifest.baseline.population);
      expect(overridden(p, kind)[key]?.off && key !== 'mitigation.penalty', 'no note at the defaults').toBeFalsy();
      over(p);
      expect(overridden(p, kind)[key]).toMatchObject({ off: true });
      const a = runSimulation(d, p);
      move(p);
      const b = runSimulation(d, p);
      expect(b.zone, slug).toEqual(a.zone);
      expect(b.newFloor, slug).toEqual(a.newFloor);
      expect(b.residents, slug).toEqual(a.residents);
      if (key === 'street') expect(b.landCover, slug).toEqual(a.landCover);
    }
  });

  it('shows the note under the control, and takes it away', () => {
    const d = loadBundle('boulder'), p = defaultParams(d.manifest.blueLine, d.manifest.baseline.population);
    const panel = new ControlPanel(p, d.manifest, () => {}, () => {});
    document.body.append(panel.root);
    const notes = () => [...panel.root.querySelectorAll<HTMLElement>('.idle-note')].filter((e) => !e.hidden).map((e) => e.textContent);
    expect(notes()).toEqual(['No effect until flood mitigation is on.']);
    p.penalties.slope.weight = 0;
    panel.sync();
    expect(notes()).toContain('No effect while its weight is off.');
    p.penalties.slope.weight = 0.7;
    panel.sync();
    expect(notes()).toEqual(['No effect until flood mitigation is on.']);
  });
});
