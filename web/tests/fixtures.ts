import { defaultParams } from '../src/sim/presets';
import type { CellData, FieldName, Manifest, Params, WalkGraph } from '../src/types';

/** A 30 x 30 (or `size` x `size`) synthetic town: one commercial center, a creek + floodway down column 5,
 *  a hill in the north-west corner, sprawl everywhere else. */
export function town(size = 30): CellData {
  const nx = size, ny = size, n = nx * ny, cell = 100;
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
    assumptions: { m2PerResident: {}, m2PerJob: { default: 45 }, floorHeight: 3.3, baselineNote: '' },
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
  const xy = new Float32Array(n * 2);
  for (let i = 0; i < n; i++) { xy[2 * i] = (i % nx + 0.5) * cell; xy[2 * i + 1] = (Math.floor(i / nx) + 0.5) * cell; }
  const walk: WalkGraph = {
    xy, offsets, targets: Uint32Array.from(targets), lengths: Float32Array.from(lengths),
    cellNode: Int32Array.from({ length: n }, (_, i) => i),
  };
  // Today's population and jobs as the pipeline writes them: pop0 and jobs0 over cells with city > 0.5.
  let pop = 0, jobs = 0;
  for (let i = 0; i < n; i++) if (fields.city[i] > 0.5) { pop += fields.pop0[i]; jobs += fields.jobs0[i]; }
  manifest.baseline = { population: Math.round(pop), jobs: Math.round(jobs), buildings: 0 };
  manifest.walkGraph = { nodes: n, arcs: targets.length };
  return { manifest, n, fields, centerDist, walk };
}

export function params(over: (p: Params) => void = () => {}): Params {
  const p = defaultParams(1700);
  p.regionalCores = 1;
  p.townCenters = 1;
  p.neighborhoodCenters = 0;
  p.viewParks = 0;
  p.retreat = { flood: 0, fire: 0, nuisance: 0 };
  over(p);
  return p;
}

/** The synthetic town plus wildland in the north-east, an airport in the south-east corner,
 *  and a 70 dB aviation noise contour along row 20. */
export function hazardTown(): CellData {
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

