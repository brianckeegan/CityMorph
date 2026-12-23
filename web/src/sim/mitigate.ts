import type { CellData, FillOrder, Mitigation, MitigationMeasure, Params } from '../types';
import { isCivic } from './civic';
import { type ExposedCount } from './moves';
import { nearestDistance } from './math';
import { isCityCell } from './today';
import { UNBUILT } from './standards';

/**
 * Flood mitigation (issue #44). Engineered measures change the mapped 100- and 500-year
 * floodplains so land can stay in use instead of retreating. The regulatory floodway never
 * changes: encroaching on it raises flood heights elsewhere. Mitigated land is not safe: it keeps
 * a residual-risk share that the map, inspector and metrics report, and the Step 2-style
 * mitigation penalty still weighs on it. One measure at a time (stacking them would count the same
 * cells twice); retreat combines with any of them.
 *
 *  - channel: channel improvements (widening, culverts, engineered creeks) take a share of both
 *    extents out, nearest the channel first.
 *  - levee: levees and floodwalls take land out of the 100-year floodplain only, as FEMA's "areas
 *    protected by levees"; the 500-year extent stays as mapped. With `leveeFails` the mapped
 *    extents come back for exposure, and the metrics report who is exposed again.
 *  - detention: upstream basins lower both extents like channel work, but cost land. Basins take
 *    whole cells of unbuilt, unmapped land (no residents or jobs, outside every floodplain) within
 *    about 2 km of the channel, highest ground first, with an area of 0.3 x the floodplain area
 *    removed. If too little land fits, the reduction scales down (`achieved` reports by how much).
 *    Basin land becomes open space in every plan and shows as sector O-2.
 *  - fill: raised ground takes the farthest 100-year cells out first (a LOMR-F pattern). Fill
 *    displaces storage, so 15% of the filled footprint pushes the nearest 500-year cells into the
 *    100-year extent. Fill volume is the footprint x 0.6 m. Residual risk remains. `fillOrder` picks which
 *    land is raised: the most populated 100-year cells first (the default, so fill protects the residents it
 *    can before it displaces storage onto others), or the farthest first. The displaced land is reported:
 *    `added100` marks it on the hazards map and the metrics count the residents newly exposed.
 *  - restoration: stream restoration widens the riparian corridor and reconnects the floodplain. It takes a
 *    smaller share of both extents than a channel project (RESTORE_EFFECT of the reduction, nearest the
 *    channel first) but gains greenway: unbuilt land within RIPARIAN_REACH of the channel becomes open space
 *    (sector O-2 in every plan), the nearest first, in proportion to the reduction.
 *
 * The result is a copy of the city whose flood extents carry the mitigation, so the Step 2
 * penalties, retreat, the clean slate and the metrics all see the same extents.
 * The works treat land inside the city limits only, so the reduction is of the city's own floodplain.
 * At zero reduction the input is returned untouched.
 */
export function mitigatedCells(d: CellData, p: Pick<Params, 'mitigation'>): CellData {
  const m = p.mitigation;
  const r = m?.reduction ?? 0;
  if (!(r > 0)) return d;
  const failed = m.measure === 'levee' && !!m.leveeFails;
  const order: FillOrder = m.fillOrder === 'farthest' ? 'farthest' : 'populated';
  const key = `${m.measure}:${r}:${failed}:${order}`;
  const hit = cache.get(d.fields);
  if (hit && hit.key === key && hit.city === d) return hit.out;
  const out = build(d, m.measure, r, failed, order);
  cache.set(d.fields, { key, city: d, out });
  return out;
}

/** Names of the measures, for the controls and the comparison table. */
export const MEASURE_LABELS: Record<MitigationMeasure, string> = {
  channel: 'Channel', levee: 'Levee', detention: 'Detention', fill: 'Fill', restoration: 'Stream restoration',
};

const cache = new WeakMap<CellData['fields'], { key: string; city: CellData; out: CellData }>();

/** Basin area as a share of the floodplain area a detention measure removes. */
export const BASIN_AREA_SHARE = 0.3;
/** Detention basins sit within this distance (m) of the channel. */
export const BASIN_REACH = 2000;
/** Share of the filled footprint that pushes 500-year land into the 100-year extent. */
export const FILL_DISPLACEMENT = 0.15;
/** Stream restoration removes this share of the floodplain a channel project of the same reduction would. */
export const RESTORE_EFFECT = 0.5;
/** Restored corridors widen over unbuilt land within this distance (m) of the channel. */
export const RIPARIAN_REACH = 300;
/** Fill depth over the footprint (m). */
export const FILL_DEPTH = 0.6;

/**
 * Cost index, in relative points, not money. One point is about 1,000 m3 of fill. The unit costs
 * below are order-of-magnitude placeholders for comparing measures, not from a verified source
 * (no engineering estimate, bid tabulation or agency price list); the help text says so too.
 * Channel and levee work are priced from the length of reach treated, detention from the storage
 * (basin) area, and fill from the volume placed.
 */
export const COST_POINTS = { perKmChannel: 1500, perKmLevee: 900, perHaBasin: 60, perThousandM3Fill: 1, perKmRestore: 600, perHaGreenway: 10 };

function build(d: CellData, measure: MitigationMeasure, r: number, failed: boolean, order: FillOrder): CellData {
  const { fields: f, n } = d;
  const cellArea = d.manifest.cellSize ** 2;
  let removed100 = new Float32Array(n), removed500 = new Float32Array(n);
  let added100 = new Float32Array(n);
  const basin = new Float32Array(n);
  let achieved = 1;
  let basinHa = 0, greenwayHa = 0, fillM3 = 0;

  if (measure === 'channel') {
    removed100 = take(d, f.flood_100, r, true);
    removed500 = take(d, f.flood_500, r, true);
  } else if (measure === 'levee') {
    removed100 = take(d, f.flood_100, r, true);
  } else if (measure === 'detention') {
    const t = total(d, f.flood_100) + total(d, f.flood_500);
    const cand: number[] = [];
    for (let i = 0; i < n; i++) {
      if (!isCityCell(f.city[i]) || f.pop0[i] > 0 || f.jobs0[i] > 0 || f.bldg_cov[i] >= UNBUILT.basin || isCivic(f, i)) continue; // civic land is kept (#135)
      if (f.flood_fw[i] + f.flood_100[i] + f.flood_500[i] > 0 || f.open[i] + f.water[i] > 0.6) continue;
      if (f.d_stream_min[i] > BASIN_REACH) continue;
      cand.push(i);
    }
    cand.sort((a, b) => f.elev[b] - f.elev[a] || a - b);
    const wanted = t > 0 ? Math.max(1, Math.ceil(BASIN_AREA_SHARE * r * t - 1e-9)) : 0;
    const used = Math.min(wanted, cand.length);
    // The reduction the land on hand supports: basins are 0.3 x the floodplain area removed.
    const reduction = wanted > 0 ? Math.min(r, used / (BASIN_AREA_SHARE * t)) : 0;
    achieved = reduction / r;
    for (let k = 0; k < used; k++) basin[cand[k]] = 1;
    basinHa = (used * cellArea) / 10_000;
    if (reduction > 0) {
      removed100 = take(d, f.flood_100, reduction, true);
      removed500 = take(d, f.flood_500, reduction, true);
    }
  } else if (measure === 'restoration') {
    removed100 = take(d, f.flood_100, r * RESTORE_EFFECT, true);
    removed500 = take(d, f.flood_500, r * RESTORE_EFFECT, true);
    // The widened corridor: unbuilt land beside the channel, nearest first.
    const cand: number[] = [];
    for (let i = 0; i < n; i++) {
      if (!isCityCell(f.city[i]) || f.pop0[i] > 0 || f.jobs0[i] > 0 || f.bldg_cov[i] >= UNBUILT.basin || isCivic(f, i)) continue; // civic land is kept (#135)
      if (f.open[i] + f.water[i] > 0.6 || f.d_stream_min[i] > RIPARIAN_REACH) continue;
      cand.push(i);
    }
    cand.sort((a, b) => f.d_stream_min[a] - f.d_stream_min[b] || a - b);
    const used = Math.ceil(r * cand.length - 1e-9);
    for (let k = 0; k < used; k++) basin[cand[k]] = 1;
    greenwayHa = (used * cellArea) / 10_000;
  } else {
    removed100 = order === 'farthest' ? take(d, f.flood_100, r, false) : takeBy(d, f.flood_100, r, f.pop0);
    const footprint = total(d, removed100);
    fillM3 = footprint * cellArea * FILL_DEPTH;
    // Displaced storage: the nearest 500-year land joins the 100-year extent.
    let left = FILL_DISPLACEMENT * footprint;
    const idx: number[] = [];
    for (let i = 0; i < n; i++) if (f.flood_500[i] > 0 && removed100[i] <= 0 && isCityCell(f.city[i])) idx.push(i);
    idx.sort((a, b) => f.d_stream_min[a] - f.d_stream_min[b] || a - b);
    for (const i of idx) {
      if (left <= 0) break;
      const moved = Math.min(f.flood_500[i], left);
      removed500[i] = moved;
      added100[i] = moved;
      left -= moved;
    }
  }

  // Residual risk: land the measure took out of the mapped floodplain (fill's displaced land is worse, not protected).
  const residual = new Float32Array(n);
  for (let i = 0; i < n; i++) residual[i] = Math.min(1, measure === 'fill' ? removed100[i] : removed100[i] + removed500[i]);

  const km = measure === 'channel' || measure === 'levee' || measure === 'restoration' ? reachKm(d) * r : 0;
  const cost = measure === 'channel' ? km * COST_POINTS.perKmChannel
    : measure === 'levee' ? km * COST_POINTS.perKmLevee
    : measure === 'detention' ? basinHa * COST_POINTS.perHaBasin
    : measure === 'restoration' ? km * COST_POINTS.perKmRestore + greenwayHa * COST_POINTS.perHaGreenway
    : (fillM3 / 1000) * COST_POINTS.perThousandM3Fill;

  let fields: CellData['fields'] = { ...f, flood_100: new Float32Array(n), flood_500: new Float32Array(n) };
  let again = new Float32Array(n);
  if (failed) {
    // The levee fails: the mapped extents come back, and the protected land is exposed again.
    again = residual.slice();
    fields = { ...f };
    residual.fill(0);
    removed100 = new Float32Array(n); removed500 = new Float32Array(n);
  } else {
    for (let i = 0; i < n; i++) {
      fields.flood_100[i] = f.flood_100[i] - removed100[i] + added100[i];
      fields.flood_500[i] = f.flood_500[i] - removed500[i];
    }
  }
  if (!failed) fields = { ...fields, ...floodDistance(d, fields) };
  if (basinHa > 0 || greenwayHa > 0) {
    const open = new Float32Array(f.open);
    for (let i = 0; i < n; i++) if (basin[i] > 0) open[i] = 1;
    fields = { ...fields, open };
  }
  const mitigation: Mitigation = {
    measure, removed100, removed500, residual, added100, basin, failed, again, achieved,
    channelKm: km, basinHa, greenwayHa, fillM3, cost: Math.round(cost), base: d,
  };
  return { ...d, fields, mitigation };
}

/** Cells' worth of land in `a`, inside the city: the works stop at its limits. */
const total = (d: CellData, a: Float32Array): number => a.reduce((s, v, i) => s + (isCityCell(d.fields.city[i]) ? v : 0), 0);

/** Distance to the 100-year floodplain that is left. The bundle's distances are to the mapped one, whose edge has moved. */
function floodDistance(d: CellData, fields: CellData['fields']): Pick<CellData['fields'], 'd_flood_min' | 'd_flood_max'> {
  const { nx, ny, cellSize } = d.manifest, src = new Uint8Array(d.n);
  for (let i = 0; i < d.n; i++) if (fields.flood_fw[i] + fields.flood_100[i] > 0) src[i] = 1;
  const away = nearestDistance(src, nx, ny, cellSize), min = new Float32Array(d.fields.d_flood_min), max = new Float32Array(d.fields.d_flood_max);
  for (let i = 0; i < d.n; i++) {
    if (src[i]) { min[i] = 0; continue; } // land fill pushes into the floodplain is in it
    min[i] = Math.max(min[i], away[i] - cellSize);
    max[i] = Math.max(max[i], away[i]);
  }
  return { d_flood_min: min, d_flood_max: max };
}

/** Length (km) of channel with mapped floodplain along it; the reach a channel or levee measure at full reduction would treat. */
function reachKm(d: CellData): number {
  const f = d.fields;
  let cells = 0;
  for (let i = 0; i < d.n; i++) {
    if (!isCityCell(f.city[i]) || f.d_stream_min[i] > 1) continue;
    if (f.flood_fw[i] + f.flood_100[i] + f.flood_500[i] > 0) cells++;
  }
  return (cells * d.manifest.cellSize) / 1000;
}

/** Removes `reduction` of the total extent in `share` (area-weighted), nearest (or farthest) the channel first. */
function take(d: CellData, share: Float32Array, reduction: number, nearest: boolean): Float32Array<ArrayBuffer> {
  const n = d.n;
  const idx: number[] = [];
  let sum = 0;
  for (let i = 0; i < n; i++) if (share[i] > 0 && isCityCell(d.fields.city[i])) { idx.push(i); sum += share[i]; }
  const dist = d.fields.d_stream_min;
  const sign = nearest ? 1 : -1;
  idx.sort((a, b) => sign * (dist[a] - dist[b]) || a - b);
  const out = new Float32Array(n);
  let left = reduction * sum;
  for (const i of idx) {
    if (left <= 0) break;
    const t = Math.min(share[i], left);
    out[i] = t;
    left -= t;
  }
  return out;
}

/** Like `take`, but the cells with the most residents (`weight`) go first, then the farthest from the channel. */
function takeBy(d: CellData, share: Float32Array, reduction: number, weight: Float32Array): Float32Array<ArrayBuffer> {
  const n = d.n;
  const idx: number[] = [];
  let sum = 0;
  for (let i = 0; i < n; i++) if (share[i] > 0 && isCityCell(d.fields.city[i])) { idx.push(i); sum += share[i]; }
  const dist = d.fields.d_stream_min;
  idx.sort((a, b) => weight[b] - weight[a] || dist[b] - dist[a] || a - b);
  const out = new Float32Array(n);
  let left = reduction * sum;
  for (const i of idx) {
    if (left <= 0) break;
    const t = Math.min(share[i], left);
    out[i] = t;
    left -= t;
  }
  return out;
}

/** The city as mapped, without the flood mitigation: what "today" is measured on. */
export const withoutMitigation = (d: CellData): CellData => d.mitigation?.base ?? d;

export interface MitigationNumbers {
  floodBefore: number; residents: number; ha: number; againResidents: number;
  achieved: number; cost: number; detentionHa: number; greenwayHa: number; fillM3: number;
  /** Fill: residents and land newly in the 100-year floodplain. */
  exposedResidents: number; exposedHa: number;
  /** Residents on land the measures took out of the 100-year floodplain (gross: before fill's newly exposed residents). */
  protectedResidents: number;
  /** New homes on land the measures took out of the floodplain (the residual-risk penalty acts on these). */
  newHomes: number;
}

/** Residents on mitigated land, that land in ha, residents in the 100-year floodplain before mitigation, and the measure's cost and footprint. */
export function mitigationMetrics(
  d: CellData, exposed: ExposedCount, inCity: (i: number) => boolean, newHomesAt: (i: number) => number,
): MitigationNumbers {
  const f = d.fields, m = d.mitigation;
  const area = d.manifest.cellSize ** 2;
  let floodBefore = 0, residents = 0, ha = 0, again = 0, newlyExposed = 0, exposedHa = 0, newHomes = 0, protectedRes = 0;
  for (let i = 0; i < d.n; i++) {
    if (!inCity(i)) continue;
    // The floodplain before the works: what is left of it, less what fill added, plus the protected land no retreat reaches.
    const now = f.flood_fw[i] + f.flood_100[i];
    floodBefore += m && !m.failed ? exposed(i, Math.min(1, now) - m.added100[i], 'flood') + exposed(i, Math.min(m.removed100[i], 1 - Math.min(1, now) + m.added100[i]), 'flood', false) : exposed(i, Math.min(1, now), 'flood');
    if (m) {
      residents += exposed(i, m.residual[i], 'flood', false);
      ha += (m.residual[i] * area * f.city[i]) / 10_000;
      again += exposed(i, m.again[i], 'flood');
      protectedRes += exposed(i, Math.min(1, m.removed100[i]), 'flood', false);
      newlyExposed += exposed(i, m.added100[i], 'flood');
      exposedHa += (m.added100[i] * area * f.city[i]) / 10_000;
      newHomes += newHomesAt(i) * m.residual[i];
    }
  }
  return {
    floodBefore, residents, ha, againResidents: again,
    achieved: m ? m.achieved : 0, cost: m ? m.cost : 0, detentionHa: m ? m.basinHa : 0, greenwayHa: m ? m.greenwayHa : 0, fillM3: m ? m.fillM3 : 0,
    exposedResidents: newlyExposed, exposedHa, newHomes, protectedResidents: protectedRes,
  };
}
