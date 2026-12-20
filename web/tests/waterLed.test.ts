// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { loadCity } from '../../analysis/sensitivity/lib/load';
import { runSimulation } from '../src/sim/model';
import { WATER_DEFAULTS, WATER_RANGE, flowOver, waterNetwork } from '../src/sim/overlays/water';
import { clampParams, defaultParams } from '../src/sim/presets';
import { cleanParams, diffParams } from '../src/share';
import type { CellData, FieldName, Params, PlanMode, SimResult } from '../src/types';
import { ControlPanel } from '../src/ui/controls';
import { MetricsPanel } from '../src/ui/metrics';
import { CONTROL_LEVELS } from '../src/ui/levels';
import { setLevel } from '../src/ui/levels';
import { renderLegend } from '../src/ui/legend';
import { setUnits } from '../src/ui/units';
import { hazardTown, params, town } from './fixtures';

const total = (a: ArrayLike<number>, pick: (i: number) => boolean = () => true) => {
  let s = 0;
  for (let i = 0; i < a.length; i++) if (pick(i)) s += a[i];
  return s;
};
const finite = (o: object) => Object.values(o).every((v) => typeof v !== 'number' || Number.isFinite(v));

/** The synthetic town with a real terrain: it falls to the south and toward a valley down column 5, which drains off the south edge. */
function valleyTown(): CellData {
  const d = town();
  const { nx } = d.manifest;
  const elev = new Float32Array(d.n);
  for (let i = 0; i < d.n; i++) {
    const c = i % nx, r = (i / nx) | 0;
    elev[i] = 1600 + r * 2 + Math.abs(c - 5) * 3;
  }
  // Open land along the valley (no buildings), so storage zones have room.
  const bldg_cov = new Float32Array(d.fields.bldg_cov), pop0 = new Float32Array(d.fields.pop0);
  for (let i = 0; i < d.n; i++) if (Math.abs((i % nx) - 5) <= 1 && ((i / nx) | 0) < 20) { bldg_cov[i] = 0.01; pop0[i] = 0; }
  return { ...d, fields: { ...d.fields, elev, bldg_cov, pop0 } as Record<FieldName, Float32Array> };
}

const on = (p: Params, over: Partial<Params['water']> = {}) => { p.water = { ...WATER_DEFAULTS, on: true, ...over }; return p; };

describe('D8 flow accumulation', () => {
  // A 5 x 5 plane tilted to the south-west, with a pit in the middle.
  const nx = 5, ny = 5;
  const elev = Array.from({ length: 25 }, (_, i) => 10 + (i % nx) + ((i / nx) | 0));
  elev[12] = 2; // a pit at the center, below every neighbor
  const f = flowOver(elev, undefined, nx, ny);

  it('fills a pit so every cell drains to an outlet, and counts what drains through each cell', () => {
    for (let i = 0; i < 25; i++) {
      let k = i, steps = 0;
      while (f.receiver[k] >= 0 && steps++ < 30) k = f.receiver[k];
      expect(f.outlet[k], `cell ${i} does not reach an outlet`).toBe(1);
    }
    expect(f.depth[12]).toBeGreaterThan(5); // the pit is a low point
    // Outlets (the edge) take everything: the contributing cells of the outlets sum to the whole grid.
    let sum = 0;
    for (let i = 0; i < 25; i++) if (f.outlet[i]) sum += f.acc[i];
    expect(sum).toBe(25);
    // The pit's cell drains through one neighbor, and every cell has upstream-first order.
    const pos = new Int32Array(25);
    f.order.forEach((c, k) => { pos[c] = k; });
    for (let i = 0; i < 25; i++) if (f.receiver[i] >= 0) expect(pos[i]).toBeLessThan(pos[f.receiver[i]]);
  });

  it('is deterministic', () => {
    const g = flowOver(elev, undefined, nx, ny);
    expect(Array.from(g.receiver)).toEqual(Array.from(f.receiver));
    expect(Array.from(g.acc)).toEqual(Array.from(f.acc));
  });

  it('gathers a valley into a line: the accumulation grows down the valley floor', () => {
    const d = valleyTown();
    const g = flowOver(d.fields.elev, undefined, d.manifest.nx, d.manifest.ny);
    const col = (r: number) => g.acc[r * d.manifest.nx + 5];
    expect(col(1)).toBeGreaterThan(col(10));
    expect(col(10)).toBeGreaterThan(col(20));
    expect(col(1)).toBeGreaterThan(300);
  });
});

describe('the overlay is off by default, and then nothing changes (#127)', () => {
  // Digests of the default plans on Boulder, Tempe and Madison from the model before the overlay existed (the commit before it),
  // re-recorded when the bundles gained the civic and institutional layer (#135) and again when the occupancy defaults
  // and the bundles were rebuilt (#157), which the off state must match too:
  // population, homes, jobs, green hectares, impervious share now and today, developed hectares, new floor area, summed
  // penalty, a weighted sum of the zones, and the residents placed.
  const GOLDEN: Record<string, number[]> = {
  'boulder/repair': [117817.72966111582, 52276.65014624585, 131915.60144044214, 1561.1825966348074, 0.24521062548666628, 4338.700000405312, 0.24270360315190553, 1366920.4469604492, 3824.3238830672294, 74452, 25000],
  'boulder/clean': [117817.7293279022, 56103.68063233439, 124381.60066336644, 4520.298668581683, 0.14167556698107805, 2432.198000060495, 0.24270360315190553, 8784366.717712402, 3824.3238830672294, 55386, 25000],
  'boulder/growth': [117817.7306432575, 56103.68125869405, 124381.59960570351, 5290.078928542973, 0.09162945417285473, 1596.9742000938945, 0.24270360315190553, 8784366.723358154, 3824.3238830672294, 48538, 25000],
  'tempe/repair': [249255.00499237984, 110449.08448357922, 204462.23790932106, 883.8173203610912, 0.3425233693683687, 8500.680000603199, 0.33916583063295447, 2249617.022338867, 5210.727475583553, 126294, 50000],
  'tempe/clean': [249255.01452961192, 118692.86406171297, 199595.25876702092, 3538.4111503134272, 0.2510219637240985, 6998.82719998556, 0.33916583063295447, 17234739.645996094, 5210.727475583553, 118961, 50000],
  'tempe/growth': [249255.0106848739, 118692.86223088123, 199595.25323611274, 2888.788960074296, 0.23162946284749972, 7654.999200236256, 0.33916583063295447, 17234739.241485596, 5210.727475583553, 109612, 50000],
  'madison/repair': [318591.5285279208, 141212.6622239004, 234705.18027497773, 4820.794966386161, 0.18067917794248176, 12781.210000693798, 0.17925755875579585, 3177951.8712005615, 14883.145947622666, 255684, 65000],
  'madison/clean': [318591.5261203535, 151710.25053350328, 222616.86534804752, 17422.572721352677, 0.07120612528428129, 4353.730200385652, 0.17925755875579585, 19422096.34298706, 14883.145947622666, 175265, 65000],
  'madison/growth': [318591.5292417295, 151710.25201988127, 222616.86457430493, 13767.682921301097, 0.10238431049004605, 8242.094300404802, 0.17925755875579585, 19422096.434509277, 14883.145947622666, 180824, 65000],
  };
  const digest = (r: SimResult) => {
    let nf = 0, pen = 0, zone = 0;
    for (let i = 0; i < r.newFloor.length; i++) { nf += r.newFloor[i]; pen += r.penalty[i]; zone += r.zone[i] * ((i % 7) + 1); }
    const m = r.proposed, b = r.baseline;
    return [m.population, m.homes, m.jobs, m.greenHa, m.imperviousShare, m.developedHa, b.imperviousShare, nf, pen, zone, r.placedResidents];
  };

  it('has the overlay off, with its settings in range, in the default settings', () => {
    const p = defaultParams(null, 100_000);
    expect(p.water).toEqual({ on: false, corridorWidth: 60, capture: 0.3, depave: 0.5 });
    expect(Object.keys(p.water)).toEqual(['on', 'corridorWidth', 'capture', 'depave']);
  });

  for (const slug of ['boulder', 'tempe', 'madison']) {
    for (const plan of ['repair', 'clean', 'growth'] as PlanMode[]) {
      it(`gives ${slug}'s ${plan} plan the same results as before the overlay, and no water result`, () => {
        const d = loadCity(slug);
        const p = defaultParams(d.manifest.blueLine, d.manifest.baseline.population);
        p.plan = plan;
        p.growth.runs = 1;
        const r = runSimulation(d, p);
        expect(r.water).toBeUndefined();
        expect(r.proposed.runoffIndex).toBeUndefined();
        expect(r.baseline.pluvialResidents).toBeUndefined();
        const want = GOLDEN[`${slug}/${plan}`];
        digest(r).forEach((v, k) => expect(v, `${slug} ${plan} digest ${k}`).toBeCloseTo(want[k], 6));
        // An older saved or shared setting set has no `water` at all: the same run.
        const q = { ...p } as Partial<Params>;
        delete q.water;
        const r2 = runSimulation(d, q as Params);
        expect(digest(r2)).toEqual(digest(r));
        // The other settings do nothing while the switch is off.
        const r3 = runSimulation(d, { ...p, water: { on: false, corridorWidth: 120, capture: 1, depave: 1 } });
        expect(digest(r3)).toEqual(digest(r));
      }, 120_000);
    }
  }
});

describe('the blue-green network on three real cities', () => {
  for (const slug of ['boulder', 'tempe', 'madison']) {
    describe(slug, { timeout: 120_000 }, () => {
      const d = loadCity(slug);
      const base = () => on(defaultParams(d.manifest.blueLine, d.manifest.baseline.population));
      const r = runSimulation(d, base());
      const w = r.water!;
      const { nx, ny } = d.manifest;

      it('forms a network of drainage lines, each piece of which reaches an outlet', () => {
        expect(w).toBeTruthy();
        expect(total(w.line)).toBeGreaterThan(30);
        expect(w.stats.lineKm).toBeGreaterThan(10);
        // Find the pieces independently of the model: 8-connected line cells, each with an outlet cell (the map's edge, or open water).
        const seen = new Uint8Array(d.n);
        let pieces = 0;
        for (let s = 0; s < d.n; s++) {
          if (!w.line[s] || seen[s]) continue;
          pieces++;
          let outlet = false;
          const stack = [s];
          seen[s] = 1;
          while (stack.length) {
            const i = stack.pop()!, c = i % nx, row = (i / nx) | 0;
            if (c === 0 || row === 0 || c === nx - 1 || row === ny - 1 || d.fields.water[i] >= 0.5) outlet = true;
            for (let dr = -1; dr <= 1; dr++) for (let dc = -1; dc <= 1; dc++) {
              const cc = c + dc, rr = row + dr;
              if (cc < 0 || rr < 0 || cc >= nx || rr >= ny) continue;
              const j = rr * nx + cc;
              if (w.line[j] && !seen[j]) { seen[j] = 1; stack.push(j); }
            }
          }
          expect(outlet, `a drainage line piece near cell ${s} reaches no outlet`).toBe(true);
        }
        expect(pieces).toBe(w.stats.components);
        expect(w.stats.reachOutlet).toBe(true);
      });

      it('puts no new floor area in a reserved cell, in any plan', () => {
        const reserved = (res: SimResult) => (i: number) => res.water!.corridor[i] >= 0.5 && d.fields.city[i] > 0.5;
        const inside = (res: SimResult) => total(res.newFloor, reserved(res));
        expect(total(w.corridor, (i) => w.corridor[i] >= 0.5)).toBeGreaterThan(30);
        expect(inside(r)).toBe(0);
        for (const plan of ['clean', 'growth'] as PlanMode[]) {
          const q = base();
          q.plan = plan;
          q.growth.runs = 1;
          const x = runSimulation(d, q);
          expect(inside(x), `${plan} builds in a reserved cell`).toBe(0);
          expect(total(x.water!.corridor)).toBeGreaterThan(0);
        }
      });

      it('keeps the books: all the new residents are still placed, and the metrics are finite', () => {
        const off = runSimulation(d, defaultParams(d.manifest.blueLine, d.manifest.baseline.population));
        expect(r.shortfall).toBeCloseTo(off.shortfall, 6);
        expect(r.proposed.population).toBeCloseTo(off.proposed.population, 0);
        expect(finite(r.proposed) && finite(r.baseline) && finite(r.water!.stats)).toBe(true);
        expect(r.proposed.runoffIndex!).toBeLessThan(r.baseline.runoffIndex!);
        expect(r.proposed.pluvialResidents!).toBeLessThan(r.baseline.pluvialResidents!);
        expect(r.proposed.stormStorageM3!).toBeGreaterThan(0);
        expect(r.proposed.greenHa).toBeGreaterThan(off.proposed.greenHa);
      });

      it('is a cached, deterministic result', () => {
        const again = runSimulation(d, base());
        expect(Array.from(again.water!.corridor)).toEqual(Array.from(w.corridor));
        expect(again.proposed.runoffIndex).toBe(r.proposed.runoffIndex);
      });
    });
  }
});

describe('the settings', { timeout: 120_000 }, () => {
  const d = loadCity('boulder');
  const run = (over: Partial<Params['water']>, tweak: (p: Params) => void = () => {}) => {
    const p = on(defaultParams(d.manifest.blueLine, d.manifest.baseline.population), over);
    tweak(p);
    return runSimulation(d, p);
  };

  it('lowers impervious cover and runoff as depaving rises, and adds green space', () => {
    const rs = [0, 0.5, 1].map((depave) => run({ depave }));
    for (let k = 1; k < rs.length; k++) {
      expect(rs[k].proposed.imperviousShare).toBeLessThan(rs[k - 1].proposed.imperviousShare);
      expect(rs[k].proposed.runoffIndex!).toBeLessThan(rs[k - 1].proposed.runoffIndex!);
      expect(rs[k].proposed.greenHa).toBeGreaterThan(rs[k - 1].proposed.greenHa);
      expect(rs[k].water!.stats.depavedHa).toBeGreaterThan(rs[k - 1].water!.stats.depavedHa);
    }
    expect(rs[0].water!.stats.depavedHa).toBe(0);
  });

  it('keeps more land open as the corridor widens', () => {
    const ha = [20, 60, 120].map((corridorWidth) => run({ corridorWidth }).water!.stats.corridorHa);
    expect(ha[1]).toBeGreaterThan(ha[0]);
    expect(ha[2]).toBeGreaterThan(ha[1]);
  });

  it('adds storage zones as the capture rises, up to what the land allows, and reports what is held', () => {
    const rs = [0, 0.3, 0.6].map((capture) => run({ capture, depave: 0 }));
    expect(rs[0].water!.stats.storageHa).toBe(0);
    expect(rs[1].water!.stats.storageHa).toBeGreaterThan(0);
    expect(rs[2].water!.stats.storageHa).toBeGreaterThan(rs[1].water!.stats.storageHa);
    for (const x of rs) expect(x.proposed.stormStorageM3).toBeCloseTo(x.water!.stats.storageM3, 3);
    expect(rs[1].water!.stats.capture).toBeGreaterThan(0.25);
    expect(rs[2].proposed.runoffIndex!).toBeLessThan(rs[1].proposed.runoffIndex!);
  });

  it('is brought inside its ranges, and carried in a link', () => {
    const p = defaultParams(null, 100_000);
    p.water = { on: true, corridorWidth: 500, capture: -2, depave: 7 };
    clampParams(p);
    expect(p.water).toEqual({ on: true, corridorWidth: WATER_RANGE.corridorWidth.max, capture: 0, depave: 1 });
    const old = defaultParams(null, 100_000) as Partial<Params>;
    delete old.water;
    clampParams(old as Params);
    expect(old.water).toEqual(WATER_DEFAULTS);
    const ctx = { targetMax: 1e6, targetMin: 0, width: 1e5, height: 1e5 };
    expect(cleanParams({ 'water.on': true, 'water.corridorWidth': 5, 'water.depave': 3, 'water.nope': 1 }, ctx))
      .toEqual({ 'water.on': true, 'water.corridorWidth': 20, 'water.depave': 1 });
    const q = defaultParams(null, 100_000);
    q.water.on = true;
    q.water.capture = 0.5;
    expect(diffParams(q, defaultParams(null, 100_000))).toEqual({ 'water.on': true, 'water.capture': 0.5 });
  });
});

describe('the steps it reaches into', { timeout: 120_000 }, () => {
  it('Step 2: a flow-path penalty on the ponding cells and minor lines, relaxed by "into hazard zones", and off with the overlay', () => {
    const d = loadCity('boulder');
    const net = waterNetwork(d, on(defaultParams(d.manifest.blueLine, d.manifest.baseline.population)).water, 'repair');
    const minor = Array.from({ length: d.n }, (_, i) => i).filter((i) => net.flowPath[i] > 0 && !net.line[i] && net.taken[i] === 0 && d.fields.city[i] > 0.5);
    expect(minor.length, 'minor flow paths to test').toBeGreaterThan(50);
    const pen = (water: boolean, into: number) => {
      const p = defaultParams(d.manifest.blueLine, d.manifest.baseline.population);
      p.hazardInto = into;
      if (water) on(p);
      return runSimulation(d, p).penalty;
    };
    const off = pen(false, 0), water = pen(true, 0), half = pen(true, 0.5), relaxed = pen(true, 1), relaxedOff = pen(false, 1), halfOff = pen(false, 0.5);
    let up = 0, tested = 0;
    for (const i of minor) {
      if (water[i] > off[i] + 1e-6) up++;
      if (off[i] > 0.9 || halfOff[i] > 0.9) continue;
      // The share of the land the overlay's flow-path term keeps off (as a ratio of what is left) shrinks as the provocation grows, and is gone at 1.
      const cut = (a: Float32Array, b: Float32Array) => 1 - (1 - a[i]) / (1 - b[i]);
      expect(cut(half, halfOff)).toBeLessThanOrEqual(cut(water, off) + 1e-6);
      expect(Math.abs(cut(relaxed, relaxedOff))).toBeLessThan(1e-5);
      tested++;
    }
    expect(tested).toBeGreaterThan(minor.length / 2);
    expect(up).toBeGreaterThan(minor.length * 0.8);
  });

  it('Step 3: centers and growth seeds are sited off the network', () => {
    const d = loadCity('boulder');
    const p = on(defaultParams(d.manifest.blueLine, d.manifest.baseline.population));
    p.centerSiting = 'terrain';
    p.regionalCores = 1; p.townCenters = 3; p.neighborhoodCenters = 6;
    const r = runSimulation(d, p);
    const { nx, cellSize } = d.manifest;
    expect(r.centers.length).toBeGreaterThan(3);
    for (const c of r.centers) {
      const i = Math.floor(c.y / cellSize) * nx + Math.floor(c.x / cellSize);
      expect(r.water!.corridor[i], `${c.name} sits in a corridor`).toBeLessThan(0.5);
    }
    const g = on(defaultParams(d.manifest.blueLine, d.manifest.baseline.population));
    g.plan = 'growth'; g.growth.runs = 1;
    const grown = runSimulation(d, g);
    expect(total(grown.newFloor, (i) => grown.water!.corridor[i] >= 0.5)).toBe(0);
  });

  it('Step 5: caps impervious cover beside the network', () => {
    const d = loadCity('tempe');
    const p = on(defaultParams(d.manifest.blueLine, d.manifest.baseline.population), { depave: 0 });
    const net = waterNetwork(d, p.water, 'repair');
    const r = runSimulation(d, p);
    const f = d.fields, a = d.manifest.cellSize ** 2;
    let checked = 0;
    for (let i = 0; i < d.n; i++) {
      if (!net.halo[i] || r.newFloor[i] <= 0 || f.city[i] < 0.5) continue;
      const fp = r.newFloor[i] / Math.max(({ 3: 3, 4: 4, 5: 6, 6: 10 } as Record<number, number>)[r.zone[i]] * 0.8, 1);
      const imp = Math.min(1, f.bldg_cov[i] + f.road[i] + f.parking[i]) * a + Math.max(0, fp - 0.7 * f.parking[i] * a);
      const base = Math.min(1, f.bldg_cov[i] + f.road[i] + f.parking[i]) * a;
      // Either within the cap, or no worse than the cell's own pavement plus the parking it replaces.
      expect(imp).toBeLessThanOrEqual(Math.max(0.7 * a, base) + 1e-3);
      checked++;
    }
    expect(checked).toBeGreaterThan(20);
  });

  it('Step 6: the mitigation figures stay what they were, and basins count as storage', () => {
    const d = loadCity('boulder');
    const withBasins = (water: boolean) => {
      const p = defaultParams(d.manifest.blueLine, d.manifest.baseline.population);
      p.mitigation = { ...p.mitigation, measure: 'detention', reduction: 0.5 };
      if (water) on(p, { capture: 0, depave: 0 });
      return runSimulation(d, p);
    };
    const a = withBasins(false), b = withBasins(true);
    for (const k of ['detentionHa', 'mitigationCost', 'mitigationAchieved', 'mitigatedHa'] as const)
      expect(b.proposed[k], k).toBeCloseTo(a.proposed[k], 6);
    expect(a.proposed.detentionHa).toBeGreaterThan(0);
    // With no storage zones asked for, the storage held is the basins' alone (1 m deep).
    expect(b.water!.stats.storageHa).toBe(0);
    const basinM3 = a.proposed.detentionHa * 10_000;
    expect(b.proposed.stormStorageM3!).toBeLessThanOrEqual(basinM3 + 1);
    expect(b.proposed.stormStorageM3!).toBeGreaterThan(0.7 * basinM3);
    // Storage zones never sit on a basin.
    const q = defaultParams(d.manifest.blueLine, d.manifest.baseline.population);
    q.mitigation = { ...q.mitigation, measure: 'detention', reduction: 0.5 };
    on(q, { capture: 0.6 });
    const both = runSimulation(d, q);
    expect(both.water!.stats.storageHa).toBeGreaterThan(0);
    expect(both.proposed.stormStorageM3!).toBeGreaterThan(a.proposed.detentionHa * 10_000);
    expect(both.proposed.detentionHa).toBeCloseTo(a.proposed.detentionHa, 6);
  });
});

describe('stacking: the overlay with other settings and any other overlay that is switched on', { timeout: 120_000 }, () => {
  const d = loadCity('boulder');
  /** Switch on every overlay in the settings (each is an object with `on: false`), so the test covers the ones merged alongside. */
  const allOverlays = (p: Params) => {
    const names: string[] = [];
    for (const [k, v] of Object.entries(p)) if (v && typeof v === 'object' && !Array.isArray(v) && typeof (v as { on?: unknown }).on === 'boolean') { (v as { on: boolean }).on = true; names.push(k); }
    return names;
  };

  for (const plan of ['repair', 'clean', 'growth'] as PlanMode[]) {
    it(`stays coherent in the ${plan} plan with everything switched on`, () => {
      const p = defaultParams(d.manifest.blueLine, d.manifest.baseline.population);
      p.plan = plan; p.growth.runs = 1;
      const names = allOverlays(p);
      expect(names).toContain('water');
      p.retreat = { flood: 0.5, fire: 0.5, nuisance: 0 };
      p.mitigation = { ...p.mitigation, measure: 'restoration', reduction: 0.5 };
      p.consolidation = 0.2;
      p.concentration = 0.5;
      const r = runSimulation(d, p);
      expect(finite(r.proposed) && finite(r.baseline)).toBe(true);
      for (const arr of [r.newFloor, r.residents, r.penalty, r.suitability, r.totalFloor, r.height]) expect(Array.from(arr).every(Number.isFinite)).toBe(true);
      expect(r.water).toBeTruthy();
      expect(total(r.newFloor, (i) => r.water!.corridor[i] >= 0.5)).toBe(0);
      expect(r.proposed.population).toBeGreaterThan(r.baseline.population * 0.9);
      expect(r.shortfall).toBeGreaterThanOrEqual(0);
    });
  }

  it('carries the network through the averaged growth runs', async () => {
    const { runGrowthEnsemble } = await import('../src/sim/ensemble');
    const t = valleyTown();
    const p = on(params((q) => { q.plan = 'growth'; q.growth.runs = 3; }));
    const r = (await runGrowthEnsemble(t, p))!;
    expect(r.growth!.ensemble).toBeTruthy();
    expect(r.water).toBeTruthy();
    expect(Number.isFinite(r.proposed.runoffIndex)).toBe(true);
    expect(r.growth!.ensemble!.range.runoffIndex).toBeTruthy();
    expect(total(r.newFloor, (i) => r.water!.corridor[i] >= 0.5)).toBe(0);
  });

  it('relaxing hazards (the #121 provocation) and consolidating keep the books balanced with the overlay on', () => {
    const p = on(defaultParams(d.manifest.blueLine, d.manifest.baseline.population));
    p.hazardInto = 0.8;
    const r = runSimulation(d, p);
    expect(r.proposed.population).toBeCloseTo(r.baseline.population + p.targetResidents, 0);
    expect(finite(r.proposed)).toBe(true);
  });
});

describe('the interface', () => {
  const manifest = loadCity('boulder').manifest;
  let p: Params, panel: ControlPanel;
  beforeEach(() => {
    localStorage.clear();
    setUnits('metric');
    p = defaultParams(manifest.blueLine ?? null, manifest.baseline.population);
    panel = new ControlPanel(p, manifest, () => {}, () => {});
    document.body.append(panel.root);
  });
  afterEach(() => { document.body.innerHTML = ''; setLevel('beginner', false); });

  it('has an Overlays section whose switch shows at Beginner and whose settings show from Intermediate', () => {
    const sec = panel.root.querySelector('details.overlays-section') as HTMLElement;
    expect(sec.querySelector('.step-title')!.textContent).toBe('Overlays');
    expect(CONTROL_LEVELS.overlays).toBe('beginner');
    expect(sec.dataset.level).toBe('beginner');
    const card = sec.querySelector('[data-overlay="water"]') as HTMLElement;
    expect(card.dataset.level).toBe('beginner');
    const sliders = [...card.querySelectorAll('.slider')] as HTMLElement[];
    expect(sliders.map((s) => s.querySelector('label')!.textContent)).toEqual(['Corridor width', 'Storm capture', 'Depave along the network']);
    for (const s of sliders) expect(s.dataset.level).toBe('intermediate');
    expect(card.querySelector('input[type=checkbox]')).toBeTruthy();
  });

  it('writes the switch and the three settings, and follows a link or a scenario back', () => {
    const card = panel.root.querySelector('[data-overlay="water"]') as HTMLElement;
    const sw = card.querySelector('input[type=checkbox]') as HTMLInputElement;
    sw.checked = true;
    sw.dispatchEvent(new Event('change'));
    expect(p.water.on).toBe(true);
    const range = (label: string) => [...card.querySelectorAll('.slider')].find((s) => s.querySelector('label')!.textContent === label)!.querySelector('input') as HTMLInputElement;
    const c = range('Storm capture');
    c.value = '0.55';
    c.dispatchEvent(new Event('input'));
    expect(p.water.capture).toBe(0.55);
    p.water = { on: false, corridorWidth: 90, capture: 0.1, depave: 0.2 };
    panel.sync();
    expect(sw.checked).toBe(false);
    expect(range('Storm capture').value).toBe('0.1');
  });

  it('shows the Water group in the metrics only while the overlay is on, and the network on the map legend', () => {
    const t = town();
    const off = runSimulation(t, params());
    const water = runSimulation(valleyTown(), on(params()));
    const m = new MetricsPanel('');
    document.body.append(m.root);
    m.update(off);
    expect((m.root.querySelector('.water-stats') as HTMLElement).hidden).toBe(true);
    m.update(water);
    const table = m.root.querySelector('.water-stats') as HTMLElement;
    expect(table.hidden).toBe(false);
    expect([...table.querySelectorAll('tbody th')].map((th) => th.textContent)).toEqual(
      expect.arrayContaining([expect.stringMatching(/runoff/i), expect.stringMatching(/storage/i), expect.stringMatching(/flow paths/i)]));
    const host = document.createElement('div');
    renderLegend(host, 'water', false);
    expect(host.textContent).toMatch(/Open corridor/);
    expect(host.textContent).toMatch(/not a hydrologic model/);
  });

  it('runs on the synthetic town in every plan with the overlay on, and the town result carries the network', () => {
    const d = valleyTown();
    for (const plan of ['repair', 'clean', 'growth'] as PlanMode[]) {
      const r = runSimulation(d, on(params((q) => { q.plan = plan; q.growth.runs = 1; })));
      expect(r.water, plan).toBeTruthy();
      expect(finite(r.proposed)).toBe(true);
    }
    const hz = runSimulation(hazardTown(), on(params()));
    expect(hz.water).toBeTruthy();
  });
});
