import { describe, expect, it } from 'vitest';
import { gridDistances } from '../src/sim/cleanSlate';
import { runSimulation } from '../src/sim/model';
import { dijkstra } from '../src/sim/network';
import { defaultParams } from '../src/sim/presets';
import { SPACING } from '../src/sim/siting';
import type { CellData, FieldName, Manifest, Params, WalkGraph } from '../src/types';

/** A 30 x 30 synthetic town: one commercial center, a creek + floodway down column 5,
 *  a hill in the north-west corner, sprawl everywhere else. */
function town(): CellData {
  const nx = 30, ny = 30, n = nx * ny, cell = 100;
  const names: FieldName[] = [
    'city', 'elev', 'slope', 'slope_p90', 'tpi', 'd_stream_min', 'd_stream_max', 'd_lake_min', 'd_lake_max', 'ditch',
    'water', 'flood_fw', 'flood_100', 'flood_500', 'd_flood_min', 'd_flood_max', 'open', 'park', 'parking', 'campus',
    'lu_res', 'lu_com', 'lu_ind', 'farm', 'bldg_cov', 'floor_res', 'floor_nonres', 'pop0', 'jobs0', 'bldg_h',
    'int_density', 'deadend', 'road', 'd_bus', 'poi', 'view_score', 'view_cap', 'snap', 'street',
  ];
  const fields = Object.fromEntries(names.map((k) => [k, new Float32Array(n)])) as Record<FieldName, Float32Array>;
  for (let r = 0; r < ny; r++)
    for (let c = 0; c < nx; c++) {
      const i = r * nx + c;
      const f = fields;
      f.city[i] = 1;
      f.elev[i] = 1600 + (c < 6 && r > 23 ? 200 : 0);
      f.tpi[i] = c < 6 && r > 23 ? 30 : 0;
      f.slope[i] = 2;
      f.slope_p90[i] = 3;
      const dx = Math.abs(c - 5) * cell;
      f.d_stream_min[i] = Math.max(0, dx - 50);
      f.d_stream_max[i] = dx + 50;
      f.d_lake_min[i] = f.d_lake_max[i] = 5000;
      f.flood_fw[i] = c === 5 ? 1 : 0;
      f.flood_100[i] = c === 4 || c === 6 ? 1 : 0;
      f.d_flood_min[i] = Math.max(0, (Math.abs(c - 5) - 1) * cell - 50);
      f.d_flood_max[i] = f.d_flood_min[i] + 100;
      const center = Math.abs(c - 15) <= 1 && Math.abs(r - 15) <= 1;
      f.lu_com[i] = center ? 0.8 : 0;
      f.parking[i] = center ? 0.4 : 0;
      f.lu_res[i] = center ? 0 : 1;
      const hill = c < 6 && r > 23;
      f.bldg_cov[i] = hill ? 0.02 : 0.15; // the hill is mostly undeveloped
      f.floor_res[i] = center ? 0 : 2200;
      f.floor_nonres[i] = center ? 3000 : 0;
      f.pop0[i] = center ? 0 : 30;
      f.jobs0[i] = center ? 60 : 0;
      f.bldg_h[i] = 5;
      f.int_density[i] = 60;
      f.deadend[i] = 0.3;
      f.road[i] = 0.2;
      f.d_bus[i] = Math.abs(r - 15) * cell;
      f.view_cap[i] = c === 20 ? 7 : 999;
      f.view_score[i] = c < 6 && r > 23 ? 0.9 : 0.1;
      f.poi[i] = Math.abs(c - 15) <= 1 && Math.abs(r - 15) <= 1 ? 8 : 0;
      f.street[i] = -1;
    }
  const manifest: Manifest = {
    name: 'Testville', place: 'Testville', slug: 'test', crs: 'EPSG:32613', extent: [0, 0, nx * cell, ny * cell],
    cellSize: cell, nx, ny, fields: names, heightmap: { w: 2, h: 2, res: 3000, min: 1600, scale: 0.1 },
    centers: [{ name: 'Main St', x: 1550, y: 1550, activity: 50 }, { name: 'Corner', x: 2550, y: 550, activity: 20 }],
    blueLine: 1700, backdropElevation: 2000,
    assumptions: { m2PerResident: {}, m2PerJob: 45, floorHeight: 3.3, baselineNote: '' },
    baseline: { population: 0, jobs: 0, buildings: 0 }, sources: [], built: '',
  };
  // Walking distance ~ Manhattan distance between cell centers.
  const centerDist = new Uint16Array(manifest.centers.length * n);
  manifest.centers.forEach((c, k) => {
    for (let i = 0; i < n; i++) {
      const x = (i % nx + 0.5) * cell, y = (Math.floor(i / nx) + 0.5) * cell;
      centerDist[k * n + i] = Math.min(65535, Math.abs(x - c.x) + Math.abs(y - c.y));
    }
  });
  // Walking network: one node per cell center, 4-neighbor streets 100 m long.
  const offsets = new Uint32Array(n + 1);
  const targets: number[] = [], lengths: number[] = [];
  for (let i = 0; i < n; i++) {
    const c = i % nx, r = Math.floor(i / nx);
    for (const [dc, dr] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const cc = c + dc, rr = r + dr;
      if (cc < 0 || rr < 0 || cc >= nx || rr >= ny) continue;
      targets.push(rr * nx + cc);
      lengths.push(cell);
    }
    offsets[i + 1] = targets.length;
  }
  const walk: WalkGraph = {
    xy: new Float32Array(n * 2), offsets, targets: Uint32Array.from(targets), lengths: Float32Array.from(lengths),
    cellNode: Int32Array.from({ length: n }, (_, i) => i),
  };
  manifest.walkGraph = { nodes: n, arcs: targets.length };
  return { manifest, n, fields, centerDist, walk };
}

function params(over: (p: Params) => void = () => {}): Params {
  const p = defaultParams(1700);
  p.regionalCores = 1;
  p.townCenters = 1;
  p.neighborhoodCenters = 0;
  p.viewParks = 0;
  p.floodRetreat = 0;
  over(p);
  return p;
}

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
    const r = runSimulation(d, params((p) => { p.targetResidents = 1000; p.floodRetreat = 1; }));
    expect(r.retreatedResidents).toBeGreaterThan(0);
    expect(r.proposed.floodResidents).toBeLessThan(r.baseline.floodResidents);
    expect(r.proposed.population - r.baseline.population).toBeCloseTo(1000, 0);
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
      expect(small.cleanFit).toEqual({ infillCenters: 0, intensity: { hi: 1, lo: 1 }, jobsShortfall: 0 });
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

    it('lays a street grid on every built cell and no sprawl-repair sector', () => {
      const r = clean();
      for (let i = 0; i < d.n; i++) {
        if (r.newFloor[i] > 0) expect(r.streets[i] & 1).toBe(1);
        expect(r.sector[i]).not.toBe(7);
      }
    });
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
