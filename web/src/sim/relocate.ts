/**
 * Provocation (issue #154): relocate the nuisance itself. With a facility kind switched on (airport, landfill,
 * wastewater plant, power plant), the model reads the city as if that facility were gone:
 *
 * - its buffer stops counting as nuisance exposure everywhere (the Step 2 penalty, Step 6 retreat and its flags, the
 *   hazard slider, the clean slate and the metrics): the effective settings carry a buffer of 0 for the kind, and an
 *   airport takes its aviation noise contour with it;
 * - its footprint becomes ordinary developable land in sprawl repair (land the bundle calls open space turns vacant)
 *   and the clean slate (an airport is no longer kept infrastructure);
 * - no center is placed on the freed land by rule: the usual center scoring decides, and the result reports whether
 *   one landed there.
 *
 * The facility has to go somewhere else in the region; the model does not place it, so its burden moves to another
 * community. All kinds are off by default, and then `withRelocation` returns the settings untouched.
 *
 * Footprints: the bundles hold no footprint polygons, only the distance fields `d_<kind>_min` / `d_<kind>_max` of
 * each 100 m cell. A cell whose `d_<kind>_min` is 0 touches the facility, so those cells (weighted by their city
 * share) stand for the footprint; the real footprint is smaller by the fringe of those cells.
 */

import { type CellData, type ChosenCenter, type Params, RELOCATABLE, type Relocatable, type RelocationResult } from '../types';
import { RETREAT_MIN_EXPOSURE, counted, exposureMaps, withinShare } from './hazards';
import { isCityCell } from './today';

/** The kinds switched on, in order. */
export function relocatedKinds(p: Pick<Params, 'relocate'>): Relocatable[] {
  return p.relocate ? RELOCATABLE.filter((k) => p.relocate[k] === true) : [];
}

/**
 * The settings the model reads: each relocated kind's buffer is 0 (an airport's noise contour too), so it is no
 * longer a nuisance anywhere. Returns `p` itself when nothing is relocated, so defaults stay bit-identical. The
 * `relocate` switches stay in the copy, for the places that also lift a footprint.
 */
export function withRelocation(p: Params): Params {
  const kinds = relocatedKinds(p);
  if (!kinds.length) return p;
  const nuisance = { ...p.exposure.nuisance };
  for (const k of kinds) nuisance[k] = 0;
  return { ...p, exposure: { ...p.exposure, nuisance, noise: kinds.includes('airport') ? 0 : p.exposure.noise } };
}

/** Whether the cell touches the footprint of a relocated kind. */
export function footprintCells(d: CellData, p: Pick<Params, 'relocate'>): Uint8Array {
  const out = new Uint8Array(d.n);
  const f = d.fields;
  for (const k of relocatedKinds(p)) {
    const dmin = f[`d_${k}_min`];
    if (!dmin) continue;
    for (let i = 0; i < d.n; i++) if (isCityCell(f.city[i]) && dmin[i] <= 0) out[i] = 1;
  }
  return out;
}

const cache = new WeakMap<CellData['fields'], { key: string; city: CellData; out: CellData }>();

/** The city with the grounds of relocated facilities as bare land: an airfield is mapped as open space, and once the airport has gone it is not a park. */
export function relocatedCells(d: CellData, p: Pick<Params, 'relocate'>): CellData {
  const kinds = relocatedKinds(p);
  if (!kinds.length) return d;
  const key = kinds.join(), hit = cache.get(d.fields);
  if (hit && hit.key === key && hit.city === d) return hit.out;
  const gone = footprintCells(d, p), f = d.fields, open = new Float32Array(f.open);
  for (let i = 0; i < d.n; i++) if (gone[i]) open[i] = Math.min(open[i], f.park[i]);
  const out = { ...d, fields: { ...f, open } };
  cache.set(f, { key, city: d, out });
  return out;
}

/**
 * What relocation frees, computed from `p` as the user set it (the buffers before they were lifted). `centers` are the
 * ones the model chose; `cells` says how many land on freed land.
 */
export function relocationSummary(d: CellData, p: Params, centers: ChosenCenter[]): RelocationResult | undefined {
  const kinds = relocatedKinds(p);
  if (!kinds.length) return undefined;
  const f = d.fields;
  const n = d.n;
  const { nx, cellSize } = d.manifest;
  const ha = (cellSize * cellSize) / 10_000;
  const freed = new Uint8Array(n);
  const byKind: RelocationResult['byKind'] = {};
  let footprintHa = 0, bufferHa = 0, jobs = 0;
  const seenFoot = new Uint8Array(n), seenBuf = new Uint8Array(n);
  for (const k of kinds) {
    const dmin = f[`d_${k}_min`], dmax = f[`d_${k}_max`];
    const buffer = p.exposure.nuisance[k];
    const row = { footprintHa: 0, bufferHa: 0, jobs: 0 };
    if (dmin && dmax) {
      for (let i = 0; i < n; i++) {
        if (!isCityCell(f.city[i])) continue;
        const a = ha * f.city[i];
        if (dmin[i] <= 0) {
          row.footprintHa += a; row.jobs += f.jobs0[i]; freed[i] = 1;
          if (!seenFoot[i]) { seenFoot[i] = 1; footprintHa += a; jobs += f.jobs0[i]; }
        } else if (buffer > 0 && withinShare(buffer, dmin[i], dmax[i]) >= RETREAT_MIN_EXPOSURE) {
          row.bufferHa += a; freed[i] = 1;
        }
      }
    }
    byKind[k] = row;
  }
  // The buffer land, once over: a cell in two kinds' buffers (or in one's buffer and another's footprint) counts once.
  for (const k of kinds) {
    const dmin = f[`d_${k}_min`], dmax = f[`d_${k}_max`], buffer = p.exposure.nuisance[k];
    if (!dmin || !dmax || !(buffer > 0)) continue;
    for (let i = 0; i < n; i++) {
      if (!isCityCell(f.city[i]) || seenFoot[i] || seenBuf[i] || dmin[i] <= 0) continue;
      if (withinShare(buffer, dmin[i], dmax[i]) >= RETREAT_MIN_EXPOSURE) { seenBuf[i] = 1; bufferHa += ha * f.city[i]; }
    }
  }
  // Residents no longer exposed: exposure as the retreat counts it, with the facilities and without.
  const before = exposureMaps(d, p).nuisance, after = exposureMaps(d, withRelocation(p)).nuisance;
  let residentsFreed = 0;
  for (let i = 0; i < n; i++) if (isCityCell(f.city[i])) residentsFreed += f.pop0[i] * Math.max(0, counted(before[i]) - counted(after[i]));
  let centersOnFreed = 0;
  for (const c of centers) {
    const cell = Math.floor(c.y / cellSize) * nx + Math.floor(c.x / cellSize);
    if (cell >= 0 && cell < n && freed[cell]) centersOnFreed++;
  }
  return { kinds, footprintHa, bufferHa, residentsFreed, jobs, centersOnFreed, byKind };
}
