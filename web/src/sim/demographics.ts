/**
 * Who retreats (issue #153): the tenure, rent burden, housing type and income of the residents each managed retreat
 * moves, and of the residents left exposed, next to the whole city. Report only: the model does not read any of it.
 *
 * The inputs are the `acs_*` cell fields from `pipeline/citymorph_pipeline/acs.py`: American Community Survey 5-year
 * block-group estimates spread to cells by residential floor area. They are approximate and carry margins of error,
 * so every figure here is a resident-weighted share or quantile over many cells; no cell value is ever shown.
 * Bundles without the fields report nothing (`whoRetreats` returns null).
 */
import type { CellData, Params, WhoGroup, WhoRetreats } from '../types';
import { counted, exposureMaps, floodExposure } from './hazards';
import { Domain } from '../types';
import { type ExposedCount } from './moves';

/** Fewer residents than this in a group and its shares are not reported. */
const MIN_RESIDENTS = 5;

type Fields = CellData['fields'];

/** True when the bundle carries the ACS fields. */
export const hasDemographics = (f: Fields): boolean => f.acs_renter !== undefined && f.acs_owner !== undefined;

/** The resident-weighted shares and income band of a group: `w[i]` is how many residents of cell `i` are in it. */
export function groupDemographics(f: Fields, w: ArrayLike<number>): WhoGroup | null {
  const n = w.length;
  let residents = 0, covered = 0, renters = 0, burdened = 0, detached = 0;
  const income: { v: number; w: number }[] = [];
  for (let i = 0; i < n; i++) {
    const wi = w[i];
    if (!(wi > 0)) continue;
    residents += wi;
    const hh = f.acs_owner[i] + f.acs_renter[i];
    if (hh > 0) {
      covered += wi;
      renters += wi * (f.acs_renter[i] / hh);
      burdened += wi * (f.acs_burden[i] / hh);
      detached += wi * ((f.acs_detached?.[i] ?? 0) / hh);
    }
    const inc = f.acs_income?.[i] ?? 0;
    if (inc > 0) income.push({ v: inc, w: wi });
  }
  if (residents < MIN_RESIDENTS || covered <= 0) return null;
  return {
    residents,
    renterShare: renters / covered,
    // Share of the renter households (not of all households), the way the Census reports rent burden.
    burdenedShare: renters > 0 ? Math.min(1, burdened / renters) : 0,
    detachedShare: detached / covered,
    ...incomeBand(income),
  };
}

/** The 25th, 50th and 75th percentiles of the block-group median incomes, weighted by residents. */
export function incomeBand(items: { v: number; w: number }[]): Pick<WhoGroup, 'incomeLow' | 'incomeMedian' | 'incomeHigh'> {
  if (!items.length) return { incomeLow: 0, incomeMedian: 0, incomeHigh: 0 };
  const sorted = [...items].sort((a, b) => a.v - b.v);
  const total = sorted.reduce((s, x) => s + x.w, 0);
  const at = (q: number) => {
    let acc = 0;
    for (const x of sorted) {
      acc += x.w;
      if (acc >= q * total) return x.v;
    }
    return sorted[sorted.length - 1].v;
  };
  return { incomeLow: at(0.25), incomeMedian: at(0.5), incomeHigh: at(0.75) };
}

/**
 * The demographics of the city today, the residents each retreat moves and the residents left exposed after it.
 * `moved` is the per-cell residents each hazard moved (`managedRetreat`'s `byHazard`) and `after` the residents
 * the plan leaves in each cell. Left-exposed counts the residents still on each Step 6 extent (`exposedAfter`), by the same rules as
 * the exposure figures: slivers count for flood and not for the others. Null for a bundle without the ACS fields.
 */
export function whoRetreats(
  d: CellData, p: Params, domain: Uint8Array,
  moved: { flood: Float32Array; fire: Float32Array; nuisance: Float32Array }, after: ArrayLike<number>, exposed: ExposedCount,
): WhoRetreats | null {
  const f = d.fields;
  if (!hasDemographics(f)) return null;
  const n = d.n;
  const ex = exposureMaps(d, p);
  const city = new Float32Array(n), any = new Float32Array(n);
  const left = { flood: new Float32Array(n), fire: new Float32Array(n), nuisance: new Float32Array(n), any: new Float32Array(n) };
  for (let i = 0; i < n; i++) {
    if (domain[i] === Domain.Outside) continue;
    city[i] = f.pop0[i];
    any[i] = moved.flood[i] + moved.fire[i] + moved.nuisance[i];
    const r = after[i];
    if (!(r > 0)) continue;
    const fl = exposed(i, floodExposure(f, i, p), 'flood'), fi = exposed(i, counted(ex.fire[i]), 'fire'), nu = exposed(i, counted(ex.nuisance[i]), 'nuisance');
    left.flood[i] = fl;
    left.fire[i] = fi;
    left.nuisance[i] = nu;
    left.any[i] = r * (1 - (1 - fl / r) * (1 - fi / r) * (1 - nu / r));
  }
  return {
    city: groupDemographics(f, city),
    moved: {
      any: groupDemographics(f, any), flood: groupDemographics(f, moved.flood),
      fire: groupDemographics(f, moved.fire), nuisance: groupDemographics(f, moved.nuisance),
    },
    left: {
      any: groupDemographics(f, left.any), flood: groupDemographics(f, left.flood),
      fire: groupDemographics(f, left.fire), nuisance: groupDemographics(f, left.nuisance),
    },
  };
}
