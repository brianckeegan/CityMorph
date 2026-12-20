import type { CellData, Manifest, Params } from '../types';

/**
 * One definition of "today's population" for the whole app: the pop0 residents of cells whose
 * city share is above one half. The pipeline writes the same sum to manifest.baseline.population,
 * and the model treats every other cell as outside the city.
 */
export function isCityCell(cityShare: number): boolean {
  return cityShare > 0.5;
}

export function sumTodayPop(d: Pick<CellData, 'n' | 'fields'>): number {
  const { city, pop0 } = d.fields;
  let s = 0;
  for (let i = 0; i < d.n; i++) if (isCityCell(city[i])) s += pop0[i];
  return s;
}

export function sumTodayJobs(d: Pick<CellData, 'n' | 'fields'>): number {
  const { city, jobs0 } = d.fields;
  let s = 0;
  for (let i = 0; i < d.n; i++) if (isCityCell(city[i])) s += jobs0[i];
  return s;
}

/** The opt-in census calibration is available when the city has a 2020 count. */
export function hasCensus(m: Pick<Manifest, 'census2020'>): boolean {
  return (m.census2020 ?? 0) > 0;
}

/** Cities whose building estimate is far from the Census count (more than 20% either way) open with calibration on. */
export function calibratesByDefault(m: Pick<Manifest, 'census2020' | 'calibrateByDefault'>): boolean {
  return hasCensus(m) && m.calibrateByDefault === true;
}

/** Factor that scales every cell's pop0 so today's total matches the 2020 Census; 1 when off. */
export function calibrationScale(d: Pick<CellData, 'n' | 'fields' | 'manifest'>, p: Pick<Params, 'calibrateCensus'>): number {
  const census = d.manifest.census2020 ?? 0;
  if (!p.calibrateCensus || !(census > 0)) return 1;
  const today = sumTodayPop(d);
  return today > 0 ? census / today : 1;
}

/**
 * The city as the model reads it. With calibration on, pop0 is a scaled copy; the shared
 * typed arrays (which the worker reuses across runs) are never written to.
 */
export function calibratedCells(d: CellData, p: Pick<Params, 'calibrateCensus'>): CellData {
  const k = calibrationScale(d, p);
  if (k === 1) return d;
  // Cached on the field arrays, so a run after run on the same city gets the same copy (and the same
  // `fields` object): the flood mitigation cache, keyed on those arrays, keeps hitting.
  const hit = calibrated.get(d.fields);
  if (hit && hit.city === d && hit.k === k) return hit.out;
  const pop0 = new Float32Array(d.n);
  for (let i = 0; i < d.n; i++) pop0[i] = d.fields.pop0[i] * k;
  const out = { ...d, fields: { ...d.fields, pop0 } };
  calibrated.set(d.fields, { city: d, k, out });
  return out;
}

const calibrated = new WeakMap<CellData['fields'], { city: CellData; k: number; out: CellData }>();

/** Today's population as the app shows it: the manifest value, or the Census count when calibrated. */
export function todayPopulation(m: Manifest, p: Pick<Params, 'calibrateCensus'>): number {
  return p.calibrateCensus && hasCensus(m) ? (m.census2020 as number) : m.baseline.population;
}
