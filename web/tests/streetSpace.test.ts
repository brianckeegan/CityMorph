import { describe, expect, it } from 'vitest';
import { runSimulation } from '../src/sim/model';
import {
  ARC_FILTER, ARC_OPEN, ARC_PERIMETER, ARC_RING, MAX_EXTENT, MIN_NODES, RECLAIM_FRONTAGE, RECLAIM_REACH, streetCells, streetStats,
} from '../src/sim/overlays/street';
import { STREET_CELL, clampParams, clampStreet, defaultParams } from '../src/sim/presets';
import { applyParams, cleanParams, diffParams } from '../src/share';
import type { CellData, Params, SimResult, StreetMode } from '../src/types';
import { params as townParams, town } from './fixtures';
import { realCity } from './realCity';

/** Three of the shipped cities: a mountain-front college town, a desert grid city, a lakes-and-isthmus capital. */
const CITIES = ['boulder', 'tempe', 'madison'] as const;
const MODES: StreetMode[] = ['filters', 'superblocks'];

const realParams = (d: CellData, over: (p: Params) => void = () => {}): Params => {
  const p = defaultParams(d.manifest.blueLine ?? null, d.manifest.baseline.population);
  over(p);
  return p;
};
const withStreet = (mode: StreetMode, over: Partial<Params['street']> = {}) => (p: Params) => { p.street = { on: true, mode, cellSize: 400, reclaim: 0.5, ...over }; };

/** Everything a run returns that depends on the model (not the clock). */
const fingerprint = (r: SimResult) => JSON.stringify([
  r.baseline, r.proposed, r.placedResidents, r.shortfall, r.retreatedResidents, r.limits,
  ...[r.zone, r.sector, r.domain, r.penalty, r.suitability, r.newFloor, r.totalFloor, r.height, r.stories, r.residents, r.flags].map((a) => Array.from(a as ArrayLike<number>)),
  r.centers.map((c) => [c.id, c.tier, c.x, c.y, c.duPerAcre]),
]);

describe('with the overlay off, results are as before (issue #126)', () => {
  for (const slug of CITIES) {
    it(`${slug}: bit-identical whatever the overlay's other settings, and no street result`, () => {
      const d = realCity(slug);
      const plain = runSimulation(d, realParams(d));
      expect(plain.street).toBeUndefined();
      // The settings of a switched-off overlay change nothing.
      const set = runSimulation(d, realParams(d, (p) => { p.street = { on: false, mode: 'superblocks', cellSize: 250, reclaim: 1 }; }));
      expect(fingerprint(set)).toBe(fingerprint(plain));
      // Nor does a run from settings saved before the overlay existed (no `street` at all).
      const old = realParams(d);
      delete (old as Partial<Params>).street;
      expect(fingerprint(runSimulation(d, old))).toBe(fingerprint(plain));
    });
  }
});

describe('calm cells form on real streets', () => {
  for (const slug of CITIES) for (const mode of MODES) {
    const d = realCity(slug);
    const plan = streetCells(d, { on: true, mode, cellSize: 400, reclaim: 0.5 })!;
    const g = d.walk!;
    const cls = g.cls!;
    const N = g.offsets.length - 1;

    describe(`${slug}, ${mode}`, () => {
      it('finds calm cells with filters, in cells about as wide as asked', () => {
        expect(plan.cells.length).toBeGreaterThan(20);
        expect(plan.filters).toBeGreaterThan(20);
        expect(plan.cellOf.reduce((a, c) => a + (c >= 0 ? 1 : 0), 0)).toBeGreaterThan(100);
        for (const c of plan.cells) {
          expect(c.nodes).toBeGreaterThanOrEqual(MIN_NODES);
          expect(c.gates).toBeGreaterThanOrEqual(1);
          expect(Math.max(c.box[2] - c.box[0], c.box[3] - c.box[1])).toBeLessThanOrEqual(MAX_EXTENT[mode] * 400 + 1e-3);
        }
      });

      it('keeps perimeter and interior arcs apart', () => {
        const bad: string[] = [];
        for (let u = 0; u < N; u++)
          for (let k = g.offsets[u]; k < g.offsets[u + 1]; k++) {
            const kind = plan.arcKind[k];
            if (cls[k] >= 2 && kind !== ARC_PERIMETER) bad.push(`arc ${k}: a main road is not perimeter`);
            // Interior arcs are local streets; a path or a main road is never interior, filtered or a ring.
            if ((kind === ARC_OPEN || kind === ARC_FILTER || kind === ARC_RING) && cls[k] !== 1) bad.push(`arc ${k}: class ${cls[k]} is interior`);
            if (kind === ARC_PERIMETER && cls[k] < 2) bad.push(`arc ${k}: a local street is perimeter`);
            // No intersection is both inside a cell and on the perimeter.
            if (plan.cellOfNode[u] >= 0 && cls[k] >= 2) bad.push(`node ${u}: inside a cell and on a main road`);
          }
        expect(bad.slice(0, 5)).toEqual([]);
      });

      it('leaves every cell walkable: filters are arcs of the walk graph, which is untouched, and the cell is one connected piece', () => {
        const filtered = new Set<number>();
        for (let k = 0; k < plan.arcKind.length; k++) if (plan.arcKind[k] === ARC_FILTER) filtered.add(k);
        expect(filtered.size).toBeGreaterThan(0);
        // Walking uses every arc (filters pass walkers and cyclists): each cell's local streets form one piece.
        const seen = new Uint8Array(N);
        const members: number[][] = plan.cells.map(() => []);
        for (let u = 0; u < N; u++) if (plan.cellOfNode[u] >= 0) members[plan.cellOfNode[u]].push(u);
        plan.cells.forEach((cell, c) => {
          const start = members[c][0];
          const stack = [start];
          seen[start] = 1;
          let reached = 1;
          while (stack.length) {
            const u = stack.pop()!;
            for (let k = g.offsets[u]; k < g.offsets[u + 1]; k++) {
              const v = g.targets[k];
              if (cls[k] === 1 && plan.cellOfNode[v] === c && !seen[v]) { seen[v] = 1; reached++; stack.push(v); }
            }
          }
          expect(reached, `cell ${c}`).toBe(cell.nodes);
        });
      });

      it('leaves every cell reachable by car: each intersection keeps an open route to a gate, and no two gates connect through the inside', () => {
        const byCell: number[][] = plan.cells.map(() => []);
        for (let u = 0; u < N; u++) if (plan.cellOfNode[u] >= 0) byCell[plan.cellOfNode[u]].push(u);
        plan.cells.forEach((cell, c) => {
          const own = new Set(byCell[c]);
          // The graph a car sees inside this cell: open interior arcs, and the ways in from the gates.
          const adj = new Map<number, number[]>();
          const link = (a: number, b: number) => { const l = adj.get(a); if (l) l.push(b); else adj.set(a, [b]); };
          const gates = new Set<number>();
          for (const u of own)
            for (let k = g.offsets[u]; k < g.offsets[u + 1]; k++) {
              const v = g.targets[k];
              if (cls[k] !== 1) continue;
              if (own.has(v)) { if (plan.arcKind[k] === ARC_OPEN) link(u, v); else expect(plan.arcKind[k]).toBe(ARC_FILTER); }
              else { expect([ARC_OPEN, ARC_FILTER]).toContain(plan.arcKind[k]); gates.add(v); if (plan.arcKind[k] === ARC_OPEN) { link(u, v); link(v, u); } }
            }
          expect(gates.size).toBe(cell.gates);
          // A gate may be left without a way in (its street meets a nearer gate first), but a cell keeps at least one.
          expect([...gates].some((gt) => adj.has(gt))).toBe(true);
          // Every interior intersection reaches a gate...
          const reach = (from: number, stopAtGates: boolean) => {
            const seen = new Set([from]);
            const stack = [from];
            while (stack.length) {
              const u = stack.pop()!;
              if (stopAtGates && u !== from && gates.has(u)) continue;
              for (const v of adj.get(u) ?? []) if (!seen.has(v)) { seen.add(v); stack.push(v); }
            }
            return seen;
          };
          const served = new Set<number>();
          for (const gt of gates) for (const v of reach(gt, true)) served.add(v);
          for (const u of own) expect(served.has(u), `cell ${c}: intersection ${u} has no open route to a gate`).toBe(true);
          // ... and from one gate the open streets never lead to another: no through route is left.
          for (const gt of gates) for (const v of reach(gt, true)) if (v !== gt) expect(gates.has(v), `cell ${c}: a through route remains`).toBe(false);
        });
      });

      it('never filters an arc a vehicle line uses: transit runs on collectors and arterials, and the filters are local streets', () => {
        let wrong = 0;
        for (let k = 0; k < plan.arcKind.length; k++) if (plan.arcKind[k] === ARC_FILTER && cls[k] !== 1) wrong++;
        expect(wrong).toBe(0);
        if (d.road) expect(Math.min(...d.road.cls)).toBeGreaterThanOrEqual(2);
      });

      it('gives back no more street than the cells have', () => {
        const cellArea = d.manifest.cellSize ** 2;
        const f = d.fields;
        let reclaimed = 0;
        let over = 0, outside = 0;
        for (let i = 0; i < d.n; i++) {
          const interior = plan.interiorShare[i] * f.road[i] * f.city[i];
          if (plan.reclaim[i] > interior + 1e-6 || plan.reclaim[i] < 0) over++;
          if (plan.cellOf[i] < 0 && plan.reclaim[i] !== 0) outside++;
          reclaimed += (plan.reclaim[i] * cellArea) / 10_000;
        }
        expect(over).toBe(0);
        expect(outside).toBe(0);
        expect(reclaimed).toBeCloseTo(plan.reclaimedHa, 6);
        expect(plan.reclaimedHa).toBeLessThanOrEqual(plan.interiorHa + 1e-9);
        expect(plan.reclaimedHa).toBeGreaterThan(0);
        // At the top of the range it takes the mode's whole reach, and no more.
        const all = streetCells(d, { on: true, mode, cellSize: 400, reclaim: 1 })!;
        expect(all.reclaimedHa).toBeLessThanOrEqual(all.interiorHa * RECLAIM_REACH[mode] + 1e-9);
        expect(streetCells(d, { on: true, mode, cellSize: 400, reclaim: 0 })!.reclaimedHa).toBe(0);
      });
    });
  }

  it('superblock mode makes more cells and reaches more of the city than filters', () => {
    for (const slug of CITIES) {
      const d = realCity(slug);
      const f = streetCells(d, { on: true, mode: 'filters', cellSize: 400, reclaim: 0.5 })!;
      const s = streetCells(d, { on: true, mode: 'superblocks', cellSize: 400, reclaim: 0.5 })!;
      expect(s.cells.length).toBeGreaterThan(f.cells.length);
      expect(s.reclaimedHa).toBeGreaterThan(f.reclaimedHa);
    }
  });

  it('smaller cells mean more filters per cell area', () => {
    const d = realCity('boulder');
    const small = streetCells(d, { on: true, mode: 'superblocks', cellSize: STREET_CELL.min, reclaim: 0.5 })!;
    const large = streetCells(d, { on: true, mode: 'superblocks', cellSize: STREET_CELL.max, reclaim: 0.5 })!;
    expect(small.cells.length).toBeGreaterThan(large.cells.length);
  });
});

describe('the overlay in the plan: benefits and costs', () => {
  for (const slug of CITIES) {
    it(`${slug}: green and impervious cover move the right way, people are conserved, and the costs are reported`, () => {
      const d = realCity(slug);
      const off = runSimulation(d, realParams(d));
      const on = runSimulation(d, realParams(d, withStreet('superblocks')));
      const st = on.street!.stats;
      // Benefits.
      expect(st.calmShare).toBeGreaterThan(0.05);
      expect(st.reclaimedHa).toBeGreaterThan(0);
      // What is reclaimed is green, less the frontage share where the plan builds; the quiet-street bonus also shifts a little new building, so allow a small drift.
      const gain = on.proposed.greenHa - off.proposed.greenHa;
      const drift = 0.03 * st.reclaimedHa + 2;
      expect(gain).toBeGreaterThan(st.reclaimedHa * (1 - RECLAIM_FRONTAGE) - drift);
      expect(gain).toBeLessThan(st.reclaimedHa + drift);
      expect(on.proposed.imperviousShare).toBeLessThan(off.proposed.imperviousShare);
      expect(st.throughKm).toBeGreaterThan(0);
      // Costs, next to them.
      expect(st.detourM).toBeGreaterThan(0);
      expect(st.displacedTrips).toBeGreaterThan(0);
      expect(st.addedVehicleKm).toBeGreaterThan(0);
      expect(st.perimeterKm).toBeGreaterThan(0);
      expect(st.perimeterTripsPerKm).toBeGreaterThan(0);
      expect(st.displacedShare).toBeGreaterThan(0);
      expect(st.displacedShare).toBeLessThanOrEqual(1);
      expect(st.unrouted).toBeLessThan(st.cells * 20);
      // The people are the same, wherever they live: the plan places the same new residents.
      expect(on.placedResidents).toBeCloseTo(off.placedResidents, 3);
      expect(on.proposed.population).toBeCloseTo(off.proposed.population, 0);
      for (const v of Object.values(st)) expect(Number.isFinite(v)).toBe(true);
      // The result carries the map layer: calm cells, the reclaimed share, the filter marks.
      expect(on.street!.calm.length).toBe(d.n);
      expect(on.street!.filters.length).toBe(on.street!.stats.filters * 2);
      for (let i = 0; i < d.n; i++) if (on.street!.reclaim[i] > 0) expect(on.street!.calm[i]).toBe(1);
    });
  }

  it('filters mode reclaims less than superblocks and costs less', () => {
    const d = realCity('boulder');
    const f = runSimulation(d, realParams(d, withStreet('filters'))).street!.stats;
    const s = runSimulation(d, realParams(d, withStreet('superblocks'))).street!.stats;
    expect(f.reclaimedHa).toBeLessThan(s.reclaimedHa);
    expect(f.displacedTrips).toBeLessThan(s.displacedTrips);
  });

  it('adds a small quiet-street bonus to suitability inside calm cells, nowhere else', () => {
    const d = realCity('boulder');
    const off = runSimulation(d, realParams(d));
    const on = runSimulation(d, realParams(d, withStreet('superblocks', { reclaim: 0 })));
    let inside = 0;
    for (let i = 0; i < d.n; i++) {
      if (on.street!.calm[i]) {
        if (off.suitability[i] > 0) { expect(on.suitability[i] - off.suitability[i]).toBeGreaterThanOrEqual(0.03); inside++; }
      } else expect(on.suitability[i]).toBeCloseTo(off.suitability[i], 5);
    }
    expect(inside).toBeGreaterThan(10);
  });

  it('with reclaim at 0 it leaves green space and impervious cover as they were', () => {
    const d = realCity('tempe');
    const off = runSimulation(d, realParams(d));
    const on = runSimulation(d, realParams(d, withStreet('filters', { reclaim: 0 })));
    // Only the quiet-street bonus is left, which moves a little new building.
    expect(Math.abs(on.proposed.greenHa - off.proposed.greenHa)).toBeLessThan(0.01 * off.proposed.greenHa);
    expect(Math.abs(on.proposed.imperviousShare - off.proposed.imperviousShare)).toBeLessThan(0.002);
    expect(on.street!.stats.reclaimedHa).toBe(0);
  });

  it('counts calm cells in the city only, and a border road two cells share once', () => {
    const d = realCity('tempe'), m = d.manifest.cellSize, nx = d.manifest.nx;
    const plan = streetCells(d, { on: true, mode: 'superblocks', cellSize: 400, reclaim: 0.5 })!;
    const inCity = new Array(plan.cells.length).fill(0), all = new Array(plan.cells.length).fill(0);
    plan.cellOfNode.forEach((c, u) => {
      if (c < 0) return;
      all[c]++;
      if (d.fields.city[Math.floor(d.walk!.xy[2 * u + 1] / m) * nx + Math.floor(d.walk!.xy[2 * u] / m)] >= 0.5) inCity[c]++;
    });
    all.forEach((n, c) => expect(inCity[c]).toBeGreaterThan(n / 2));
    const st = streetStats(plan, new Float32Array(d.n).fill(1), d.walk!.lengths);
    const summed = plan.cells.filter((c) => c.pairs && c.displaced).reduce((a, c) => a + c.perimeterKm, 0);
    expect(st.perimeterKm).toBeLessThan(0.95 * summed);
  });

  it('streetStats shares and sums agree with the plan', () => {
    const d = realCity('boulder');
    const plan = streetCells(d, { on: true, mode: 'filters', cellSize: 400, reclaim: 0.5 })!;
    const none = new Float32Array(d.n);
    expect(streetStats(plan, none, d.walk!.lengths).calmShare).toBe(0);
    const all = new Float32Array(d.n).fill(1);
    const st = streetStats(plan, all, d.walk!.lengths);
    expect(st.calmShare).toBeCloseTo(plan.cellOf.reduce((a, c) => a + (c >= 0 ? 1 : 0), 0) / d.n, 9);
    expect(st.cells).toBe(plan.cells.length);
    expect(st.filters).toBe(plan.filters);
  });
});

describe('stacking with the other settings stays coherent', () => {
  it('runs with retreat, consolidation, the provocations and a build-out on, and still conserves people', () => {
    const d = realCity('boulder');
    const base = (p: Params) => {
      p.retreat = { flood: 0.5, fire: 0.5, nuisance: 0.5 };
      p.consolidation = 0.2;
      p.targetResidents = 8000;
    };
    const off = runSimulation(d, realParams(d, base));
    const on = runSimulation(d, realParams(d, (p) => { base(p); withStreet('superblocks')(p); }));
    expect(on.proposed.population).toBeCloseTo(off.proposed.population, 0);
    expect(on.retreatedResidents).toBeCloseTo(off.retreatedResidents, 3);
    for (const v of Object.values(on.proposed)) expect(Number.isFinite(v)).toBe(true);
    const shrink = runSimulation(d, realParams(d, (p) => { p.targetResidents = -5000; withStreet('filters')(p); }));
    expect(shrink.proposed.population).toBeCloseTo(shrink.baseline.population - 5000, 0);
    const into = runSimulation(d, realParams(d, (p) => { p.hazardInto = 0.6; withStreet('filters')(p); }));
    for (const v of Object.values(into.proposed)) expect(Number.isFinite(v)).toBe(true);
    const buildout = runSimulation(d, realParams(d, (p) => { p.growthMode = 'buildout'; withStreet('superblocks')(p); }));
    expect(buildout.street!.stats.calmShare).toBeGreaterThan(0);
  });

  it('is independent of any other overlay that is present: switching them on changes no street cell', () => {
    const d = realCity('boulder');
    const alone = runSimulation(d, realParams(d, withStreet('superblocks')));
    const others = ['water', 'rightsize', 'access'] as const;
    const present = others.filter((k) => k in defaultParams(null, 100_000));
    const stacked = runSimulation(d, realParams(d, (p) => {
      withStreet('superblocks')(p);
      for (const k of present) (p as unknown as Record<string, { on: boolean }>)[k].on = true;
    }));
    // The street plan reads the street network only, so it is the same with or without them.
    expect(Array.from(stacked.street!.calm)).toEqual(Array.from(alone.street!.calm));
    expect(stacked.street!.stats.cells).toBe(alone.street!.stats.cells);
    expect(stacked.street!.stats.filters).toBe(alone.street!.stats.filters);
    for (const v of Object.values(stacked.proposed)) expect(Number.isFinite(v)).toBe(true);
  });
});

describe('a clean slate or a grown city reads the superblock pattern', () => {
  it('reports cells, closed streets and the car detour on the superblock pattern, and nothing on another', () => {
    const d = town();
    const run = (plan: 'clean' | 'growth', pattern: Params['clean']['pattern'], on = true) =>
      runSimulation(d, townParams((p) => { p.plan = plan; p.clean.pattern = pattern; p.street = { on, mode: 'superblocks', cellSize: 400, reclaim: 0.5 }; }));
    for (const plan of ['clean', 'growth'] as const) {
      const sb = run(plan, 'superblock');
      const st = sb.street!.stats;
      expect(st.cells).toBeGreaterThan(0);
      expect(st.filters).toBeGreaterThan(0);
      expect(st.calmShare).toBeGreaterThan(0);
      expect(st.calmShare).toBeLessThanOrEqual(1);
      expect(st.reclaimedHa).toBeGreaterThan(0);
      expect(st.reclaimedHa).toBeLessThanOrEqual(st.interiorHa + 1e-9);
      expect(st.carDetour).toBeGreaterThanOrEqual(1);
      expect(st.displacedTrips).toBeGreaterThan(0);
      expect(run(plan, 'superblock', false).street).toBeUndefined();
      expect(run(plan, 'square').street).toBeUndefined();
    }
  });

  it('leaves the layout as it was: only the street given back changes the ground', () => {
    const d = town();
    const mk = (on: boolean) => runSimulation(d, townParams((p) => { p.plan = 'clean'; p.clean.pattern = 'superblock'; p.street = { on, mode: 'superblocks', cellSize: 400, reclaim: 1 }; }));
    const on = mk(true), off = mk(false);
    for (const k of ['newFloor', 'residents', 'zone', 'height'] as const) expect(on[k]).toEqual(off[k]);
    expect(on.centers).toEqual(off.centers);
    expect(on.proposed.greenHa).toBeGreaterThan(off.proposed.greenHa);
  });
});

describe('settings', () => {
  it('clamp to their ranges and default to off', () => {
    expect(defaultParams(null, 100_000).street).toEqual({ on: false, mode: 'filters', cellSize: 400, reclaim: 0.5 });
    expect(clampStreet({ on: true, mode: 'bogus' as never, cellSize: 9999, reclaim: -3 })).toEqual({ on: true, mode: 'filters', cellSize: STREET_CELL.max, reclaim: 0 });
    expect(clampStreet(undefined).on).toBe(false);
    const p = defaultParams(null, 100_000);
    (p.street as { cellSize: number }).cellSize = 10;
    expect(clampParams(p).street.cellSize).toBe(STREET_CELL.min);
  });

  it('survive a share link, and the default is left out of it', () => {
    const defaults = defaultParams(null, 100_000);
    const ctx = { targetMax: 200_000, targetMin: -25_000, width: 1e5, height: 1e5 };
    expect(Object.keys(diffParams(defaults, defaults)).filter((k) => k.startsWith('street'))).toEqual([]);
    const p = defaultParams(null, 100_000);
    p.street = { on: true, mode: 'superblocks', cellSize: 550, reclaim: 0.8 };
    const diff = cleanParams(diffParams(p, defaults), ctx);
    expect(Object.keys(diff).filter((k) => k.startsWith('street.')).sort()).toEqual(['street.cellSize', 'street.mode', 'street.on', 'street.reclaim']);
    const back = defaultParams(null, 100_000);
    applyParams(back, diff);
    expect(back.street).toEqual(p.street);
    expect(cleanParams({ 'street.cellSize': 9999, 'street.mode': 'bogus' }, ctx)).toEqual({ 'street.cellSize': 600 });
  });
});
