// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { runSimulation } from '../src/sim/model';
import { defaultParams } from '../src/sim/presets';
import { FLAG_VIEW_CAPPED, FLAG_VIEW_PARK, FloorWhy, type Params, Zone, ZoneWhy } from '../src/types';
import { whyCell } from '../src/ui/why';
import { loadBundle } from './bundle';

/** Every cell can say why it came out as it did, in the model's own reasons (#188). */
const CASES: [string, (p: Params) => void][] = [
  ['repair', () => {}],
  ['repair, low limits and building out', (p) => { p.maxStories = 2; p.growthMode = 'buildout'; p.water.on = true; }],
  ['repair, moves and right-sizing', (p) => { p.consolidation = 0.4; p.rightsize.on = true; p.retreat.fire = 0.5; p.retreat.nuisance = 0.5; }],
  ['clean', (p) => { p.plan = 'clean'; }],
  ['growth', (p) => { p.plan = 'growth'; }],
];

describe('why a cell has its zone and floor area', () => {
  for (const slug of ['boulder', 'tempe']) it.each(CASES)(`${slug}: %s`, (_, set) => {
    const d = loadBundle(slug), p = defaultParams(d.manifest.blueLine, d.manifest.baseline.population);
    set(p);
    const r = runSimulation(d, p), why = r.why!;
    let full = 0;
    for (let i = 0; i < d.n; i++) {
      const z = why.zone[i] as ZoneWhy, f = why.floor[i] as FloorWhy, at = `cell ${i}, zone ${r.zone[i]}, why ${z}/${f}`;
      if (!r.zone[i]) { expect(whyCell(r, i, p), at).toEqual([]); continue; }
      // Every cell of the city has a reason for each, and the two agree with the result.
      if (!z || !f) expect.fail(`no reason: ${at}`);
      const none = f <= FloorWhy.NotNeeded || f >= FloorWhy.NoLand;
      if (none !== !(r.newFloor[i] > 0)) expect.fail(`${r.newFloor[i]} m2 of new floor: ${at}`);
      if ((z === ZoneWhy.ViewPark) !== ((r.flags[i] & FLAG_VIEW_PARK) !== 0)) expect.fail(`view park: ${at}`);
      if (z === ZoneWhy.Base && r.zone[i] !== Zone.T3) expect.fail(`beyond every center: ${at}`);
      if ((z === ZoneWhy.Center || z === ZoneWhy.Stop) && r.zone[i] < Zone.T4) expect.fail(`lifted: ${at}`);
      if (f === FloorWhy.View && !(r.flags[i] & FLAG_VIEW_CAPPED)) expect.fail(`view limit: ${at}`);
      if (f >= FloorWhy.Intensity && f <= FloorWhy.Runoff) full++;
    }
    expect(full).toBeGreaterThan(0);
  });

  it('puts them into words', () => {
    const d = loadBundle('boulder'), p = defaultParams(d.manifest.blueLine, d.manifest.baseline.population);
    const r = runSimulation(d, p);
    const say = (f: (i: number) => boolean) => { for (let i = 0; i < d.n; i++) if (f(i)) return Object.fromEntries(whyCell(r, i, p)); return {}; };
    expect(say((i) => r.zone[i] === Zone.T6 && r.newFloor[i] > 0)['Why T6']).toMatch(/walk from /);
    expect(say((i) => r.why!.floor[i] === FloorWhy.NoRoom)['New floor']).toContain('already use what the zone allows');
    expect(say((i) => r.newFloor[i] > 0 && r.zone[i] === Zone.T5)['New use']).toContain('75% homes, 25% workplaces');
  });
});
