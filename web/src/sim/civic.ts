/**
 * Civic and institutional land (issue #135, sector CI): schools, universities, hospitals and civic or municipal
 * buildings stay as they are in every plan. The pipeline writes a `civic` share per cell (pipeline/citymorph_pipeline/
 * civic.py). A cell with at least CI_THRESHOLD of it is a civic cell: it takes no new floor area, and its buildings,
 * residents and jobs are never removed (no retreat, consolidation, dispersal, decline, block replacement or parking
 * recovery). A partly civic cell exempts only its civic share; the rest is ordinary land.
 *
 * Bundles built before the layer have no `civic` field: every function here then reports none, and the model
 * behaves as it did.
 */
import type { CellData } from '../types';
import { isCityCell } from './calibrate';

type Fields = CellData['fields'];

/** A cell at least this much civic land is a civic cell (sector CI). Also in pipeline/citymorph_pipeline/civic.py. */
export const CI_THRESHOLD = 0.5;

/** Names of the `civic_kind` codes, for the inspector. */
export const CIVIC_KINDS: Record<number, string> = { 1: 'education', 2: 'health care', 3: 'civic and municipal', 4: 'military' };

/** The `civic_kind` codes of education and health care land (the 15-minute city overlay counts them as destinations). */
export const CIVIC_EDUCATION = 1;
export const CIVIC_HEALTH = 2;

/** The `civic_kind` of cell i when it is a civic cell (at least `CI_THRESHOLD` civic land), else 0. */
export function civicCellKind(f: Partial<Fields>, i: number): number {
  return f.civic_kind && civicShare(f as Fields, i) >= CI_THRESHOLD ? f.civic_kind[i] : 0;
}

/** Share (0-1) of cell i that is civic or institutional land. */
export function civicShare(f: Fields, i: number): number {
  const v = f.civic ? f.civic[i] : 0;
  return v > 1 ? 1 : v > 0 ? v : 0;
}

/** True where the cell is civic and institutional land (sector CI). */
export const isCivic = (f: Fields, i: number): boolean => civicShare(f, i) >= CI_THRESHOLD;

/** Share of cell i that stays as it is: all of a civic cell, the civic share of a partly civic one. */
export function civicExempt(f: Fields, i: number): number {
  const s = civicShare(f, i);
  return s >= CI_THRESHOLD ? 1 : s;
}

/** Category of the civic land in cell i ('education', 'health care', ...), or null. */
export function civicKind(f: Fields, i: number): string | null {
  return f.civic_kind && civicShare(f, i) > 0 ? CIVIC_KINDS[f.civic_kind[i]] ?? null : null;
}

/** What a plan that starts from bare land (clean slate, growth) keeps standing on civic land. */
export interface CivicKept {
  /** Per cell: share kept, residents kept and jobs kept (today's, scaled by the share). */
  share: Float32Array;
  pop: Float32Array;
  jobs: Float32Array;
  totalPop: number;
  totalJobs: number;
}

/** Residents and jobs on civic land, or null when the bundle has no civic layer or none of it is in the city. */
export function civicKept(d: Pick<CellData, 'n' | 'fields'>): CivicKept | null {
  const f = d.fields;
  if (!f.civic) return null;
  const out: CivicKept = { share: new Float32Array(d.n), pop: new Float32Array(d.n), jobs: new Float32Array(d.n), totalPop: 0, totalJobs: 0 };
  let any = false;
  for (let i = 0; i < d.n; i++) {
    if (!isCityCell(f.city[i])) continue;
    const e = civicExempt(f, i);
    if (!(e > 0)) continue;
    any = true;
    out.share[i] = e;
    out.pop[i] = f.pop0[i] * e;
    out.jobs[i] = f.jobs0[i] * e;
    out.totalPop += out.pop[i];
    out.totalJobs += out.jobs[i];
  }
  return any ? out : null;
}
