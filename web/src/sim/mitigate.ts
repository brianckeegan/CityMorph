import type { CellData, Params } from '../types';

/**
 * Flood mitigation (issue #44, web-side first version). Engineered measures shrink the mapped
 * 100- and 500-year floodplains by a share of their extent, taking the land nearest the channel
 * first (per-cell d_stream_min). The regulatory floodway never shrinks: encroaching on it raises
 * flood heights elsewhere. Mitigated land is not safe: it keeps a residual-risk share that the map,
 * inspector and metrics report.
 *
 *  - channel: channel improvements (widening, culverts, engineered creeks) shrink both extents.
 *  - levee: levees and floodwalls take land out of the 100-year floodplain only, as FEMA's
 *    "areas protected by levees"; the 500-year extent is left as mapped.
 *
 * The result is a copy of the city whose flood_100 and flood_500 are the mitigated shares, so the
 * Step 2 penalties, retreat, the clean slate and the metrics all see the same extents (the census
 * calibration pattern). At zero reduction the input is returned untouched.
 */
export function mitigatedCells(d: CellData, p: Pick<Params, 'mitigation'>): CellData {
  const r = p.mitigation?.reduction ?? 0;
  if (!(r > 0)) return d;
  const key = `${p.mitigation.measure}:${r}`;
  const hit = cache.get(d.fields);
  if (hit && hit.key === key && hit.city === d) return hit.out;
  const { fields: f, n } = d;
  const removed100 = removeNearest(d, f.flood_100, r);
  const removed500 = p.mitigation.measure === 'levee' ? new Float32Array(n) : removeNearest(d, f.flood_500, r);
  const flood100 = new Float32Array(n), flood500 = new Float32Array(n), residual = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    flood100[i] = f.flood_100[i] - removed100[i];
    flood500[i] = f.flood_500[i] - removed500[i];
    residual[i] = Math.min(1, removed100[i] + removed500[i]);
  }
  const out: CellData = {
    ...d,
    fields: { ...f, flood_100: flood100, flood_500: flood500 },
    mitigation: { measure: p.mitigation.measure, removed100, removed500, residual, base: d },
  };
  cache.set(d.fields, { key, city: d, out });
  return out;
}

const cache = new WeakMap<CellData['fields'], { key: string; city: CellData; out: CellData }>();

/** Removes `reduction` of the total extent in `share` (area-weighted), nearest the channel first. */
function removeNearest(d: CellData, share: Float32Array, reduction: number): Float32Array {
  const n = d.n;
  const idx: number[] = [];
  let total = 0;
  for (let i = 0; i < n; i++) if (share[i] > 0) { idx.push(i); total += share[i]; }
  const dist = d.fields.d_stream_min;
  idx.sort((a, b) => dist[a] - dist[b] || a - b);
  const out = new Float32Array(n);
  let left = reduction * total;
  for (const i of idx) {
    if (left <= 0) break;
    const take = Math.min(share[i], left);
    out[i] = take;
    left -= take;
  }
  return out;
}

/** The city as mapped, without the flood mitigation: what "today" is measured on. */
export const withoutMitigation = (d: CellData): CellData => d.mitigation?.base ?? d;

/** The residual-risk share of a cell (0-1): land mitigation took out of the mapped floodplain. */
export const residualShare = (d: Pick<CellData, 'mitigation'>, i: number): number => d.mitigation?.residual[i] ?? 0;

/** Residents on mitigated land, that land in ha, and residents in the 100-year floodplain before mitigation. */
export function mitigationMetrics(d: CellData, residentsAt: (i: number) => number, inCity: (i: number) => boolean):
  { floodBefore: number; residents: number; ha: number } {
  const f = d.fields, m = d.mitigation;
  const area = d.manifest.cellSize ** 2;
  let floodBefore = 0, residents = 0, ha = 0;
  for (let i = 0; i < d.n; i++) {
    if (!inCity(i)) continue;
    const r = residentsAt(i);
    const fw = f.flood_fw[i];
    const rem = m ? m.removed100[i] : 0;
    floodBefore += r * Math.min(1, fw + f.flood_100[i] + rem);
    if (m) { residents += r * m.residual[i]; ha += (m.residual[i] * area * f.city[i]) / 10_000; }
  }
  return { floodBefore, residents, ha };
}
