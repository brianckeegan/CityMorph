import { describe, expect, it } from 'vitest';
import { gridDistances } from '../src/sim/cleanSlate';
import { runSimulation } from '../src/sim/model';
import { dijkstra } from '../src/sim/network';
import { SPACING } from '../src/sim/siting';
import { RETREAT_MIN_EXPOSURE, fireExposure, nuisanceExposure } from '../src/sim/hazards';
import { defaultTarget, targetRange } from '../src/sim/presets';
import { planFitNote } from '../src/ui/fit';
import { params, town } from './fixtures';
import {
  type CellData, type FieldName, type Params,
  FLAG_FIRE, FLAG_FLOOD, FLAG_NO_HOMES, FLAG_NUISANCE, FLAG_RETREAT, Sector,
} from '../src/types';

const sum = (a: ArrayLike<number>, pick: (i: number) => boolean = () => true) => {
  let s = 0;
  for (let i = 0; i < a.length; i++) if (pick(i)) s += a[i];
  return s;
};

describe('runSimulation', () => {
  const d = town();

  it('places the full target when capacity allows and reports it in metrics', () => {
    const r = runSimulation(d, params((p) => (p.targetResidents = 3000)));
    expect(r.shortfall).toBe(0);
    expect(r.placedResidents).toBeCloseTo(3000, 0);
    expect(r.proposed.population - r.baseline.population).toBeCloseTo(3000, 0);
  });

  it('reports a shortfall when the target exceeds capacity', () => {
    const r = runSimulation(d, params((p) => { p.targetResidents = 10_000_000; p.maxStories = 3; }));
    expect(r.shortfall).toBeGreaterThan(0);
  });

  it('concentrates growth at the chosen centers first', () => {
    const r = runSimulation(d, params((p) => (p.targetResidents = 1500)));
    const near = sum(r.newFloor, (i) => d.centerDist[i] <= 400);
    expect(near / sum(r.newFloor)).toBeGreaterThan(0.6);
  });

  it('keeps all new development out of the floodway when flood weight is 1', () => {
    const r = runSimulation(d, params((p) => { p.targetResidents = 40_000; p.penalties.flood.weight = 1; }));
    expect(sum(r.newFloor, (i) => d.fields.flood_fw[i] > 0)).toBe(0);
    expect(sum(r.newFloor, (i) => d.fields.flood_100[i] > 0)).toBe(0);
  });

  it('a wider creek setback never adds development near the creek', () => {
    const near = (buffer: number) => {
      const r = runSimulation(d, params((p) => {
        p.targetResidents = 40_000; p.penalties.stream.weight = 0.8; p.penalties.stream.buffer = buffer;
      }));
      return sum(r.newFloor, (i) => d.fields.d_stream_min[i] < 250);
    };
    expect(near(200)).toBeLessThanOrEqual(near(20));
  });

  it('bars development above the Blue Line', () => {
    const r = runSimulation(d, params((p) => (p.targetResidents = 60_000)));
    expect(sum(r.newFloor, (i) => d.fields.elev[i] > 1700)).toBe(0);
  });

  it('holds heights under protected view corridors', () => {
    const r = runSimulation(d, params((p) => { p.targetResidents = 60_000; p.maxStories = 10; }));
    for (let i = 0; i < d.n; i++) if (d.fields.view_cap[i] < 900 && r.newFloor[i] > 0) expect(r.height[i]).toBeLessThanOrEqual(7);
    expect(r.proposed.viewConflicts).toBe(0);
  });

  it('turns hilltop vantage points into parks and adds green space', () => {
    const base = runSimulation(d, params((p) => { p.blueLine.enabled = false; p.viewParks = 0; }));
    const parks = runSimulation(d, params((p) => { p.blueLine.enabled = false; p.viewParks = 3; }));
    expect(parks.proposed.greenHa).toBeGreaterThan(base.proposed.greenHa);
  });

  it('floodway retreat moves residents out of the floodway and re-houses them', () => {
    const r = runSimulation(d, params((p) => { p.targetResidents = 1000; p.retreat.flood = 1; }));
    expect(r.retreatedResidents).toBeGreaterThan(0);
    expect(r.proposed.floodResidents).toBeLessThan(r.baseline.floodResidents);
    expect(r.proposed.population - r.baseline.population).toBeCloseTo(1000, 0);
    expect(r.retreat.flood).toBeCloseTo(r.retreatedResidents, 3);
    for (let i = 0; i < d.n; i++) if (i % 30 === 5) {
      expect(r.flags[i] & FLAG_FLOOD).toBeTruthy();
      expect([Sector.O1, Sector.O2]).toContain(r.sector[i]); // natural by default (O-1) or retreated (O-2)
    }
  });

  it('dropping a center removes it from the plan', () => {
    const r = runSimulation(d, params((p) => (p.excludedCenters = ['a0'])));
    expect(r.centers.map((c) => c.name)).not.toContain('Main St');
  });

  describe('terrain siting', () => {
    const terrain = (over: (p: Params) => void = () => {}) =>
      runSimulation(d, params((p) => { p.centerSiting = 'terrain'; p.neighborhoodCenters = 4; over(p); }));
    const col = (x: number) => Math.floor(x / 100);
    const row = (y: number) => Math.floor(y / 100);

    it('sites centers clear of the creek, floodplain and hill', () => {
      const r = terrain();
      expect(r.centers.length).toBe(6);
      for (const c of r.centers) {
        expect(Math.abs(col(c.x) - 5)).toBeGreaterThanOrEqual(3); // creek + floodplain at columns 4-6
        expect(col(c.x) < 9 && row(c.y) > 20).toBe(false); // not on or beside the hill
      }
    });

    it('keeps tier spacing between centers', () => {
      const r = terrain();
      for (let a = 0; a < r.centers.length; a++)
        for (let b = 0; b < a; b++) {
          const dist = Math.hypot(r.centers[a].x - r.centers[b].x, r.centers[a].y - r.centers[b].y);
          expect(dist).toBeGreaterThanOrEqual(SPACING[r.centers[a].tier]);
        }
    });

    it('routes walking distances from each new site on the network', () => {
      const r = terrain();
      const c = r.centers[0];
      const i = row(c.y) * 30 + col(c.x);
      expect(r.centerDist[c.index * d.n + i]).toBe(0);
      expect(r.centerDist[c.index * d.n + i + 1]).toBe(100);
      expect(r.siting[i]).toBeGreaterThan(0);
    });

    it('wider creek setbacks push sites farther from the creek', () => {
      const nearest = (buffer: number) => Math.min(...terrain((p) => (p.penalties.stream.buffer = buffer)).centers
        .map((c) => Math.abs(col(c.x) - 5)));
      expect(nearest(150)).toBeGreaterThanOrEqual(nearest(10));
    });

    it('blend mode pulls the top center toward existing activity', () => {
      const r = runSimulation(d, params((p) => (p.centerSiting = 'blend')));
      const top = r.centers[0];
      expect(Math.hypot(top.x - 1550, top.y - 1550)).toBeLessThan(400);
    });

    it('a dropped site is not chosen again', () => {
      const first = terrain().centers[0];
      const again = terrain((p) => (p.excludedCenters = [first.id]));
      expect(again.centers.map((c) => c.id)).not.toContain(first.id);
    });
  });

  describe('natural by default', () => {
    const nx = 30;
    const floodway = (i: number) => i % nx === 5; // fixture: the floodway is column 5
    const hill = (i: number) => i % nx < 6 && Math.floor(i / nx) > 23; // tpi 30 m

    it('zones floodways and prominences T1 with no new growth, as natural sector', () => {
      const r = runSimulation(d, params((p) => (p.targetResidents = 40000)));
      for (let i = 0; i < d.n; i++) {
        if (!floodway(i) && !hill(i)) continue;
        expect(r.zone[i]).toBe(1);
        expect(r.newFloor[i]).toBe(0);
        expect(r.sector[i]).toBe(1); // O-1
        expect(r.flags[i] & 8).toBe(8);
      }
    });

    it('can be switched off, leaving only the penalties', () => {
      const r = runSimulation(d, params((p) => {
        p.targetResidents = 40000;
        p.natural = { floodway: false, prominence: false };
      }));
      let floodwayT1 = 0, hillT1 = 0, floodwayCells = 0, hillCells = 0;
      for (let i = 0; i < d.n; i++) {
        if (floodway(i)) { floodwayCells++; if (r.zone[i] === 1) floodwayT1++; }
        if (hill(i) && !floodway(i)) { hillCells++; if (r.zone[i] === 1 && !(r.flags[i] & 1)) hillT1++; }
      }
      expect(floodwayT1).toBeLessThan(floodwayCells);
      expect(hillT1).toBeLessThan(hillCells);
    });

    it('still lets view parks open natural prominences to the public', () => {
      const r = runSimulation(d, params((p) => (p.viewParks = 2)));
      let parks = 0;
      for (let i = 0; i < d.n; i++) if (r.flags[i] & 1) { parks++; expect(hill(i)).toBe(true); }
      expect(parks).toBeGreaterThan(0);
    });

    it('keeps a clean slate off prominences', () => {
      const r = runSimulation(d, params((p) => { p.plan = 'clean'; p.targetResidents = 40000; }));
      for (let i = 0; i < d.n; i++) if (hill(i)) expect(r.newFloor[i]).toBe(0);
    });
  });

  describe('clean slate', () => {
    const clean = (over: (p: Params) => void = () => {}) =>
      runSimulation(d, params((p) => { p.plan = 'clean'; p.targetResidents = 5000; over(p); }));
    const basePop = (() => { let s = 0; for (let i = 0; i < d.n; i++) s += d.fields.pop0[i]; return s; })();

    it('houses today\'s population plus the growth target', () => {
      const r = clean();
      expect(r.plan).toBe('clean');
      expect(r.shortfall).toBe(0);
      expect(r.proposed.population).toBeCloseTo(basePop + 5000, 0);
    });

    it('ignores every built feature: same plan with or without today\'s buildings', () => {
      const bare: CellData = { ...d, fields: { ...d.fields } };
      for (const k of ['bldg_cov', 'floor_res', 'floor_nonres', 'pop0', 'jobs0', 'bldg_h', 'lu_com', 'parking', 'open', 'park', 'road', 'int_density', 'poi'] as const)
        bare.fields[k] = new Float32Array(d.n);
      const a = clean((p) => (p.targetResidents = 30000));
      const b = runSimulation(bare, params((p) => { p.plan = 'clean'; p.targetResidents = 30000 + basePop; }));
      expect(Array.from(b.zone)).toEqual(Array.from(a.zone));
    });

    it('builds nothing in the floodway, on the hill, or above the Blue Line', () => {
      const r = clean((p) => (p.targetResidents = 40000));
      for (let i = 0; i < d.n; i++) {
        if (d.fields.flood_fw[i] > 0 || d.fields.elev[i] > 1700) expect(r.newFloor[i]).toBe(0);
      }
    });

    it('lays neighborhoods on a half-mile lattice around a civic core', () => {
      const r = clean((p) => (p.targetResidents = 40000));
      expect(r.centers[0].tier).toBe('core');
      for (let a = 0; a < r.centers.length; a++)
        for (let b = 0; b < a; b++)
          expect(Math.hypot(r.centers[a].x - r.centers[b].x, r.centers[a].y - r.centers[b].y)).toBeGreaterThan(500);
    });

    it('is compact: most residents live within a 5-minute walk of a center, near transit and green', () => {
      const r = clean((p) => (p.targetResidents = 20000));
      expect(r.proposed.walkShedShare).toBeGreaterThan(0.5);
      expect(r.proposed.nearGreenShare).toBeGreaterThan(0.9);
      expect(r.proposed.developedHa).toBeLessThan(r.baseline.developedHa);
    });

    it('makes room for today\'s jobs as well as its residents', () => {
      const r = clean();
      let jobs0 = 0;
      for (let i = 0; i < d.n; i++) if (d.fields.city[i] >= 0.5) jobs0 += d.fields.jobs0[i];
      expect(jobs0).toBeGreaterThan(0);
      expect(r.proposed.jobs).toBeGreaterThanOrEqual(jobs0 * 0.999);
      expect(r.proposed.population).toBeCloseTo(basePop + 5000, 0);
    });

    it('fits a city that outgrows its first plan: infill, then intensity at centers first', () => {
      const small = clean();
      expect(small.cleanFit).toMatchObject({ infillCenters: 0, intensity: { hi: 1, lo: 1 }, jobsShortfall: 0 });
      // The most the land can hold at the top intensity step...
      const max = clean((p) => (p.targetResidents = 10_000_000));
      expect(max.shortfall).toBeGreaterThan(0);
      expect(max.cleanFit?.intensity).toEqual({ hi: 3, lo: 2 });
      // ...so 90% of it fits, but only by building more intensively than planned.
      const big = clean((p) => (p.targetResidents = Math.round(0.9 * max.placedResidents)));
      expect(big.shortfall).toBe(0);
      expect(big.cleanFit!.jobsShortfall).toBe(0);
      expect(big.cleanFit!.intensity.hi).toBeGreaterThan(1);
      // Raising intensity never breaks the zone's built form or the height limit.
      for (let i = 0; i < d.n; i++) if (big.newFloor[i] > 0) expect(big.stories[i]).toBeLessThanOrEqual(5);
    });

    it('claims a pocket of land the lattice skipped with an infill neighborhood', () => {
      // Water everywhere except the town east of column 10 and a 4x4 pocket in the far
      // south-west corner, cut off by water from every lattice center.
      const pocket = (i: number) => i % 30 < 4 && Math.floor(i / 30) < 4;
      const wet: CellData = { ...d, fields: { ...d.fields, water: new Float32Array(d.n) } };
      for (let i = 0; i < d.n; i++) if (i % 30 < 10 && !pocket(i)) wet.fields.water[i] = 1;
      const r = runSimulation(wet, params((p) => { p.plan = 'clean'; p.targetResidents = 10_000_000; }));
      expect(r.cleanFit!.infillCenters).toBeGreaterThan(0);
      expect(sum(r.newFloor, pocket)).toBeGreaterThan(0);
      for (let i = 0; i < d.n; i++) if (wet.fields.water[i] > 0.6) expect(r.newFloor[i]).toBe(0);
    });

    describe('exposed land and kept infrastructure', () => {
      // Wildfire land in the three northern rows, an airport on a 2 x 2 block in the south-east,
      // and a landfill in the south-west (cols 8-9, rows 3-4).
      const exposed: CellData = { ...d, fields: { ...d.fields } };
      const mk = (name: FieldName) => (exposed.fields[name] = new Float32Array(d.n));
      for (const k of ['fire_wild', 'fire_direct', 'noise_av', 'd_airport_min', 'd_airport_max', 'd_landfill_min', 'd_landfill_max'] as const) mk(k);
      for (let i = 0; i < d.n; i++) {
        const c = i % 30, r = Math.floor(i / 30);
        if (r >= 27) exposed.fields.fire_wild[i] = 1;
        const da = Math.max(0, Math.hypot(Math.max(0, 24 - c, c - 25), Math.max(0, 3 - r, r - 4)) * 100 - 50);
        exposed.fields.d_airport_min[i] = da;
        exposed.fields.d_airport_max[i] = da + 100;
        const dl = Math.max(0, Math.hypot(Math.max(0, 8 - c, c - 9), Math.max(0, 3 - r, r - 4)) * 100 - 50);
        exposed.fields.d_landfill_min[i] = dl;
        exposed.fields.d_landfill_max[i] = dl + 100;
      }
      const run = (over: (p: Params) => void = () => {}) =>
        runSimulation(exposed, params((p) => {
          p.plan = 'clean'; p.targetResidents = 30000;
          // Isolate the retreat rule: with these penalties off, only it keeps homes off exposed land.
          p.penalties.fire.weight = 0; p.penalties.nuisance.weight = 0;
          p.exposure.nuisance = { industry: 0, airport: 300, port: 300, landfill: 500, wastewater: 300, power: 300 };
          over(p);
        }));
      const homesIn = (r: ReturnType<typeof run>, pick: (i: number) => boolean) => sum(r.residents, pick);
      const nearAirport = (i: number) => exposed.fields.d_airport_min[i] < 285;
      const nearLandfill = (i: number) => exposed.fields.d_landfill_min[i] < 485;

      it('keeps airports unbuilt and their buffers free of homes by default', () => {
        const r = run();
        expect(r.shortfall).toBe(0);
        expect(r.cleanFit!.keptInfrastructure).toBe(true);
        for (let i = 0; i < d.n; i++) {
          if (exposed.fields.d_airport_min[i] <= 0) expect(r.newFloor[i]).toBe(0);
          if (nearAirport(i)) expect(r.residents[i]).toBe(0);
        }
        expect(homesIn(run((p) => (p.clean.keepInfrastructure = false)), nearAirport)).toBeGreaterThan(0);
      });

      it('keeps homes out of every enabled hazard extent, and sizes the plan around the lost land', () => {
        const none = run((p) => (p.clean.keepInfrastructure = false));
        const all = run((p) => { p.retreat = { flood: 0.5, fire: 0.5, nuisance: 0.5 }; });
        expect(all.shortfall).toBe(0);
        expect(all.cleanFit!.jobsShortfall).toBe(0);
        expect(all.proposed.population).toBeCloseTo(none.proposed.population, 0);
        for (let i = 0; i < d.n; i++) {
          const fire = exposed.fields.fire_wild[i] >= RETREAT_MIN_EXPOSURE;
          const flood = d.fields.flood_fw[i] + d.fields.flood_100[i] >= RETREAT_MIN_EXPOSURE;
          if (fire || flood) expect(all.newFloor[i]).toBe(0); // greenway or fuel break
          if (nearAirport(i) || nearLandfill(i)) expect(all.residents[i]).toBe(0);
        }
        // The landfill buffer is free of homes with nuisance retreat on, but not with it off.
        expect(homesIn(none, nearLandfill)).toBeGreaterThan(0);
        expect(all.cleanFit!.withheldHa).toBeGreaterThan(none.cleanFit!.withheldHa);
        // Jobs may stay in nuisance buffers; the land is otherwise a special district or greenbelt.
        for (let i = 0; i < d.n; i++) if (all.newFloor[i] > 0 && nearLandfill(i)) expect(all.sector[i]).toBe(Sector.SD);
      });

      it('leaves hazard land alone when its retreat is off', () => {
        const r = run((p) => { p.retreat = { flood: 0, fire: 0, nuisance: 0 }; p.clean.keepInfrastructure = false; });
        expect(homesIn(r, (i) => exposed.fields.fire_wild[i] > 0)).toBeGreaterThan(0);
        expect(homesIn(r, nearLandfill)).toBeGreaterThan(0);
      });
    });

    describe('jobs balance', () => {
      let jobs0 = 0;
      for (let i = 0; i < d.n; i++) if (d.fields.city[i] >= 0.5) jobs0 += d.fields.jobs0[i];

      it('plans today\'s jobs by default', () => {
        const r = clean();
        expect(r.cleanFit!.jobsPerHomeTarget).toBeNull();
        expect(r.cleanFit!.jobsTarget).toBeCloseTo(jobs0, 0);
        expect(r.proposed.jobs).toBeGreaterThanOrEqual(jobs0 * 0.999);
      });

      it('plans a jobs-per-home target, high or low', () => {
        for (const ratio of [0.8, 1.5, 2]) {
          const r = clean((p) => (p.clean.jobsPerHome = ratio));
          expect(r.shortfall).toBe(0);
          expect(r.cleanFit!.jobsShortfall).toBe(0);
          expect(r.proposed.jobsPerHome).toBeGreaterThanOrEqual(ratio * 0.99);
          expect(r.proposed.jobsPerHome).toBeLessThan(ratio * 1.1 + 0.05);
          expect(r.proposed.population).toBeCloseTo(basePop + 5000, 0);
        }
        const lo = clean((p) => (p.clean.jobsPerHome = 0.8));
        const hi = clean((p) => (p.clean.jobsPerHome = 2));
        expect(hi.proposed.jobs).toBeGreaterThan(lo.proposed.jobs);
        expect(hi.proposed.developedHa).toBeGreaterThan(lo.proposed.developedHa);
      });

      it('mentions a set ratio in the fit note', () => {
        const r = clean((p) => (p.clean.jobsPerHome = 1.5));
        expect(planFitNote(r)).toContain('1.5 per home');
      });
    });

    it('lays a street grid on every built cell and no sprawl-repair sector', () => {
      const r = clean();
      for (let i = 0; i < d.n; i++) {
        if (r.newFloor[i] > 0) expect(r.streets[i] & 1).toBe(1);
        expect(r.sector[i]).not.toBe(7);
      }
    });
  });
});

/** The synthetic town plus wildland in the north-east, an airport in the south-east corner,
 *  and a 70 dB aviation noise contour along row 20. */
function hazardTown(): CellData {
  const d = town();
  const { nx, n } = { nx: d.manifest.nx, n: d.n };
  const extra = ['fire_wild', 'fire_direct', 'noise_av', 'd_airport_min', 'd_airport_max'] as const;
  const fields = { ...d.fields } as Record<FieldName, Float32Array>;
  for (const k of extra) fields[k] = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const c = i % nx, r = Math.floor(i / nx);
    fields.fire_wild[i] = (c >= 25 && r < 10) || (c === 5 && r < 3) ? 1 : 0;
    fields.noise_av[i] = r === 20 && c >= 20 && c < 25 ? 70 : 0;
    const g = Math.hypot(Math.max(0, 25 - c), Math.max(0, 25 - r)) * 100;
    fields.d_airport_min[i] = g > 0 ? Math.max(0, g - 50) : 0;
    fields.d_airport_max[i] = g > 0 ? g + 50 : 0;
  }
  return { ...d, fields, manifest: { ...d.manifest, fields: [...d.manifest.fields, ...extra] } };
}

describe('managed retreat', () => {
  const d = hazardTown();
  const nx = 30;
  const wild = (i: number) => d.fields.fire_wild[i] === 1 && i % nx !== 5;
  const airport = (i: number) => i % nx >= 25 && Math.floor(i / nx) >= 25;

  it('wildfire retreat moves residents out of wildland, opens it up and re-houses them', () => {
    const off = runSimulation(d, params((p) => { p.targetResidents = 1000; }));
    const r = runSimulation(d, params((p) => { p.targetResidents = 1000; p.retreat.fire = 0.5; }));
    expect(r.retreat.fire).toBeCloseTo((50 + 3) * 30 * 0.5, 0); // 53 wildland cells, 30 residents each
    expect(r.proposed.fireResidents).toBeLessThan(r.baseline.fireResidents);
    expect(r.proposed.population - r.baseline.population).toBeCloseTo(1000, 0);
    // Wildland where nobody lives yet takes no new homes either.
    const vacant = 9 * nx + 27;
    const empty: CellData = { ...d, fields: { ...d.fields, pop0: d.fields.pop0.slice(), bldg_cov: d.fields.bldg_cov.slice() } };
    empty.fields.pop0[vacant] = 0;
    empty.fields.bldg_cov[vacant] = 0;
    const e = runSimulation(empty, params((p) => { p.targetResidents = 60000; p.retreat.fire = 0.5; p.penalties.fire.weight = 0; }));
    expect(e.flags[vacant] & (FLAG_NO_HOMES | FLAG_RETREAT)).toBe(FLAG_NO_HOMES);
    expect(e.newFloor[vacant]).toBe(0);
    expect(e.sector[vacant]).toBe(Sector.O2);
    expect(r.proposed.greenHa).toBeGreaterThan(off.proposed.greenHa + 20);
    expect(r.retreat.openHa).toBeCloseTo(53 * 0.5, 1);
    for (let i = 0; i < d.n; i++) if (wild(i)) {
      expect(r.flags[i] & (FLAG_RETREAT | FLAG_FIRE)).toBe(FLAG_RETREAT | FLAG_FIRE);
      expect(r.sector[i]).toBe(Sector.O2);
      expect(r.newFloor[i]).toBe(0);
    }
  });

  it('a cell exposed to two hazards loses 1 - (1 - a)(1 - b) of its residents', () => {
    const r = runSimulation(d, params((p) => { p.retreat.flood = 0.5; p.retreat.fire = 0.5; }));
    const both = 5; // row 0, column 5: floodway and wildland
    expect(r.flags[both] & (FLAG_FLOOD | FLAG_FIRE)).toBe(FLAG_FLOOD | FLAG_FIRE);
    expect(r.residents[both]).toBeCloseTo(30 * 0.25, 3);
    expect(r.retreat.flood + r.retreat.fire).toBeCloseTo(r.retreatedResidents, 3);
  });

  it('nuisance retreat keeps jobs and adds no homes in airport buffers and noise contours', () => {
    const r = runSimulation(d, params((p) => { p.targetResidents = 20000; p.retreat.nuisance = 0.5; }));
    expect(r.retreat.nuisance).toBeGreaterThan(0);
    expect(r.retreat.openHa).toBe(0); // nuisance land is not turned into open space
    expect(r.proposed.nuisanceResidents).toBeLessThan(r.baseline.nuisanceResidents);
    expect(r.proposed.jobs).toBeGreaterThanOrEqual(r.baseline.jobs);
    for (let i = 0; i < d.n; i++) {
      if (nuisanceExposure(d.fields, i, params()) < RETREAT_MIN_EXPOSURE) continue;
      expect(r.flags[i] & FLAG_NO_HOMES).toBeTruthy();
      expect(r.newFloor[i]).toBe(0);
      expect(r.sector[i]).toBe(Sector.SD);
    }
    const noisy = 20 * nx + 22;
    expect(r.flags[noisy] & FLAG_NUISANCE).toBeTruthy();
    expect(airport(29 * nx + 29) && (r.flags[29 * nx + 29] & FLAG_NUISANCE) !== 0).toBe(true);
  });

  it('re-houses retreated residents in the core and town walk sheds first', () => {
    const r = runSimulation(d, params((p) => { p.targetResidents = 0; p.retreat.fire = 0.5; }));
    expect(r.placedResidents).toBeCloseTo(0, 3);
    let homes = 0;
    for (let i = 0; i < d.n; i++) {
      if (r.newFloor[i] <= 0) continue;
      homes++;
      const shed = r.centers.some((c) => c.tier !== 'neighborhood' && r.centerDist[c.index * d.n + i] <= (c.tier === 'core' ? 1100 : 800));
      expect(shed).toBe(true);
    }
    expect(homes).toBeGreaterThan(0);
  });

  it('steers growth away from wildland and nuisances even with retreat off', () => {
    const grow = (w: number) => runSimulation(d, params((p) => {
      p.targetResidents = 60000;
      p.penalties.fire.weight = w;
      p.penalties.nuisance.weight = w;
    }));
    const open = grow(0), strict = grow(1);
    const on = (r: ReturnType<typeof grow>, pick: (i: number) => boolean) => sum(r.newFloor, pick);
    expect(on(open, wild) + on(open, airport)).toBeGreaterThan(0);
    expect(on(strict, wild)).toBe(0);
    expect(on(strict, airport)).toBe(0);
    expect(strict.retreatedResidents).toBe(0);
  });

  it('reads exposure per the chosen extents and buffers', () => {
    const p = params();
    expect(p.exposure.nuisance.industry).toBe(0); // industrial land is a repair site, not a nuisance, by default
    const edge = 25 * nx + 22; // 300 m west of the airport
    expect(nuisanceExposure(d.fields, edge, p)).toBeGreaterThan(0);
    expect(nuisanceExposure(d.fields, edge, params((q) => { q.exposure.nuisance.airport = 100; }))).toBe(0);
    expect(nuisanceExposure(d.fields, 20 * nx + 22, params((q) => { q.exposure.noise = 75; }))).toBe(0);
    d.fields.fire_direct[0] = 1;
    expect(fireExposure(d.fields, 0, p)).toBe(0);
    expect(fireExposure(d.fields, 0, params((q) => { q.exposure.fire = 'exposed'; }))).toBe(1);
    d.fields.fire_direct[0] = 0;
  });
});

describe('routing', () => {
  // Float32 distance arrays once made Dijkstra skip nodes whose key rounded down on
  // storage, leaving holes of "unreachable" cells in plain open grids.
  it('grid router reaches every cell in range with exact 8-neighbor distances', () => {
    const nx = 30, ny = 30, n = nx * ny;
    const row = new Uint16Array(n);
    gridDistances(new Uint8Array(n).fill(1), nx, ny, 100, 14 * nx + 16, row, new Float32Array(n));
    for (let i = 0; i < n; i++) {
      const dx = Math.abs((i % nx) - 16), dy = Math.abs(Math.floor(i / nx) - 14);
      const exact = (Math.min(dx, dy) * Math.SQRT2 + Math.abs(dx - dy)) * 100 * 1.15;
      if (exact <= 2400) expect(Math.abs(row[i] - exact)).toBeLessThanOrEqual(1);
      else expect(row[i]).toBe(65535);
    }
  });

  it('network Dijkstra settles every node of a grid graph', () => {
    const nx = 40, n = nx * nx;
    const offsets = new Uint32Array(n + 1), targets: number[] = [], lengths: number[] = [];
    for (let i = 0; i < n; i++) {
      const c = i % nx, r = Math.floor(i / nx);
      for (const [dc, dr] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const cc = c + dc, rr = r + dr;
        if (cc < 0 || rr < 0 || cc >= nx || rr >= nx) continue;
        targets.push(rr * nx + cc);
        lengths.push(83.3); // not exactly representable in float32
      }
      offsets[i + 1] = targets.length;
    }
    const g = { xy: new Float32Array(2 * n), offsets, targets: new Uint32Array(targets), lengths: new Float32Array(lengths), cellNode: new Int32Array(0) };
    const out = new Float32Array(n);
    dijkstra(g, 0, 1e9, out);
    for (let i = 0; i < n; i++) {
      const hops = (i % nx) + Math.floor(i / nx);
      expect(out[i]).toBeCloseTo(hops * Math.fround(83.3), 1);
    }
  });
});

describe('growth target range', () => {
  it('runs from 20% to 200% of today, in nice steps, with the default inside', () => {
    expect(targetRange(30_000)).toEqual({ min: 6000, max: 60_000, step: 1000 });
    expect(targetRange(113_684)).toEqual({ min: 25_000, max: 225_000, step: 5000 });
    expect(targetRange(257_495)).toEqual({ min: 50_000, max: 515_000, step: 5000 });
    expect(targetRange(640_000)).toEqual({ min: 130_000, max: 1_280_000, step: 10_000 });
    for (const b of [2000, 30_000, 113_684, 257_495, 640_000]) {
      const { min, max, step } = targetRange(b);
      const d = defaultTarget(b);
      expect(min % step).toBe(0);
      expect(max % step).toBe(0);
      expect(d).toBeGreaterThanOrEqual(min);
      expect(d).toBeLessThanOrEqual(max);
      expect(d % step).toBe(0);
    }
    expect(defaultTarget(113_684)).toBe(30_000);
    expect(defaultTarget(257_495)).toBe(65_000);
  });

  it('runs every plan at no growth and at both ends of the range, and reports any shortfall', () => {
    const d = town();
    let today = 0;
    for (let i = 0; i < d.n; i++) today += d.fields.pop0[i];
    const { min, max } = targetRange(today);
    for (const plan of ['repair', 'clean', 'growth'] as const) {
      for (const target of [0, min, max]) {
        const r = runSimulation(d, params((p) => { p.plan = plan; p.targetResidents = target; }));
        expect(r.placedResidents + r.shortfall).toBeCloseTo(target, -1);
        expect(r.proposed.population).toBeGreaterThan(0);
        if (r.shortfall > 1) expect(planFitNote(r)).toMatch(/short|do not fit/);
      }
    }
  });
});
