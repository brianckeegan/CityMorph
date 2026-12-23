/**
 * The growth plan averaged over several random seeds (issue #108). One seed of a growth model is a
 * single draw, dominated by noise: averaged over eight, every growth setting shows through (analysis/
 * sensitivity/REPORT.md, section 6). The runs differ only in their random seed (`seed`, `seed` + 101,
 * `seed` + 202, ...), so the same settings always give the same average, and one run is today's growth.
 *
 * What comes out:
 *  - for every cell, the share of runs that built on it (`growth.ensemble.probability`);
 *  - every metric as its mean over the runs (in `proposed`), with the least and most it took, and the means of access to
 *    everyday needs and of the shape of the city (area, pieces, fractal dimension, intensity);
 *  - the arrays, street pattern and centers of the median run: the run whose footprint disagrees
 *    with the consensus (cells built in at least half the runs) on the fewest cells. The transit
 *    network is built on that run: a coherent city, with real centers, residents and streets, where
 *    an averaged footprint is a blur that has no single set of centers to connect.
 */
import type { AccessCategory, AccessSummary, CellData, GrowthEnsemble, Metrics, Params, SimResult } from '../types';
import { GROWTH_DEFAULTS } from '../types';
import { mitigatedCells } from './mitigate';
import { growthRun, runSimulation } from './model';
import { relocationSummary, withRelocation } from './relocate';
import { todayMetrics } from './metrics';

/** Most runs that can be averaged. */
export const MAX_RUNS = 8;
/** Gap between the random seeds of the runs, so "Grow again" (seed + 1) starts a new set. */
export const SEED_STRIDE = 101;

/** The number of runs a parameter set asks for, 1 to `MAX_RUNS`. */
export function growthRuns(p: Params): number {
  const n = Math.round(p.growth.runs ?? GROWTH_DEFAULTS.runs);
  return Number.isFinite(n) ? Math.min(MAX_RUNS, Math.max(1, n)) : 1;
}

/** The random seed of each run; the first is the plan's own seed. */
export const ensembleSeeds = (p: Params): number[] => Array.from({ length: growthRuns(p) }, (_, k) => p.growth.seed + k * SEED_STRIDE);

/** Parameters of the k-th run. */
export const runParams = (p: Params, k: number): Params => ({ ...p, growth: { ...p.growth, seed: p.growth.seed + k * SEED_STRIDE } });

/** Figures of the growth record that are averaged like the metrics. */
const GROWTH_FIGURES = ['cells', 'builtHa', 'reached', 'fractalDim', 'clusters', 'largestShare', 'jobsShortfall', 'displaced'] as const;

/** The numbers of a run that are averaged, by name. */
function figures(r: SimResult): Record<string, number> {
  const out: Record<string, number> = {};
  for (const [k, v] of Object.entries(r.proposed)) if (typeof v === 'number') out[k] = v;
  out.placedResidents = r.placedResidents;
  out.shortfall = r.shortfall;
  const g = r.growth;
  if (g) for (const k of GROWTH_FIGURES) out[k] = g[k];
  if (g) { out.intensityHi = g.intensity.hi; out.intensityLo = g.intensity.lo; }
  return out;
}

/** Collects runs one at a time: per-cell counts, and the mean and range of every figure. */
export class EnsembleAccumulator {
  private counts: Uint16Array;
  private prints: Uint8Array[] = [];
  private sum: Record<string, number> = {};
  private lo: Record<string, number> = {};
  private hi: Record<string, number> = {};
  private access: AccessSummary[] = [];
  done = 0;

  constructor(n: number) {
    this.counts = new Uint16Array(n);
  }

  /** Adds a run: the cells it built on, and its figures. */
  add(r: SimResult): void {
    const print = new Uint8Array(r.newFloor.length);
    for (let i = 0; i < print.length; i++) if (r.newFloor[i] > 0) { print[i] = 1; this.counts[i]++; }
    this.prints.push(print);
    for (const [k, v] of Object.entries(figures(r))) {
      this.sum[k] = (this.sum[k] ?? 0) + v;
      this.lo[k] = Math.min(this.lo[k] ?? v, v);
      this.hi[k] = Math.max(this.hi[k] ?? v, v);
    }
    if (r.access) this.access.push(r.access.proposed);
    this.done++;
  }

  /** The plan's access to everyday needs, as the mean over the runs. */
  meanAccess(): AccessSummary {
    const mean = (f: (a: AccessSummary) => number) => this.access.reduce((s, a) => s + f(a), 0) / this.access.length;
    const each = (f: (a: AccessSummary) => Record<AccessCategory, number>) =>
      Object.fromEntries(Object.keys(f(this.access[0])).map((c) => [c, mean((a) => f(a)[c as AccessCategory])])) as Record<AccessCategory, number>;
    return { residents: mean((a) => a.residents), all: mean((a) => a.all), byCategory: each((a) => a.byCategory), missingHa: each((a) => a.missingHa) };
  }

  /** Share of the runs so far that built on each cell. */
  probability(): Float32Array {
    const out = new Float32Array(this.counts.length);
    for (let i = 0; i < out.length; i++) out[i] = this.counts[i] / this.done;
    return out;
  }

  /** Index of the run whose footprint differs from the consensus (built in at least half the runs) on the fewest cells; the earliest on a tie. */
  median(): number {
    let best = 0, bestDiff = Infinity;
    this.prints.forEach((print, k) => {
      let diff = 0;
      for (let i = 0; i < print.length; i++) if (print[i] !== (2 * this.counts[i] >= this.done ? 1 : 0)) diff++;
      if (diff < bestDiff) { bestDiff = diff; best = k; }
    });
    return best;
  }

  mean(key: string): number {
    return this.sum[key] / this.done;
  }

  range(): Record<string, [number, number]> {
    return Object.fromEntries(Object.keys(this.sum).map((k) => [k, [this.lo[k], this.hi[k]] as [number, number]]));
  }

  /** The ensemble summary for a result, over the runs so far. */
  summary(runs: number, seeds: number[], median: number): GrowthEnsemble {
    return { runs, done: this.done, seeds, median, probability: this.probability(), range: this.range() };
  }
}

/** The median run's result with the means over all runs, and the ensemble attached. */
export function averaged(median: SimResult, acc: EnsembleAccumulator, runs: number, seeds: number[], ms: number): SimResult {
  const proposed = { ...median.proposed } as Metrics;
  for (const k of Object.keys(proposed) as (keyof Metrics)[]) if (typeof proposed[k] === 'number') (proposed[k] as number) = acc.mean(k);
  return {
    ...median, proposed, placedResidents: acc.mean('placedResidents'), shortfall: acc.mean('shortfall'), ms,
    ...(median.access ? { access: { ...median.access, proposed: acc.meanAccess() } } : {}),
    growth: {
      ...median.growth!, ...Object.fromEntries(GROWTH_FIGURES.map((k) => [k, acc.mean(k)])),
      intensity: { hi: acc.mean('intensityHi'), lo: acc.mean('intensityLo') }, ensemble: acc.summary(runs, seeds, acc.median()),
    },
  };
}

export interface EnsembleHooks {
  /** The first run, as soon as it is done (a single draw, to show at once). */
  first?: (r: SimResult) => void;
  /** After each run. */
  progress?: (done: number, runs: number) => void;
  /** Awaited between runs: false gives up (a newer request came in). */
  proceed?: () => Promise<boolean>;
}

/**
 * Runs the growth plan over the plan's seeds and averages them. One run (or a plan other than growth) is
 * returned as it is. Returns null when `proceed` says to stop.
 */
export async function runGrowthEnsemble(d: CellData, userParams: Params, hooks: EnsembleHooks = {}): Promise<SimResult | null> {
  const p = withRelocation(userParams); // provocation (#154): relocated facilities are read as gone
  const runs = growthRuns(p);
  if (p.plan !== 'growth' || runs === 1) {
    const r = runSimulation(d, userParams);
    hooks.first?.(r);
    return r;
  }
  const t0 = performance.now();
  const cells = mitigatedCells(d, p);
  const seeds = ensembleSeeds(p);
  const acc = new EnsembleAccumulator(d.n);
  const results: SimResult[] = [];
  for (let k = 0; k < runs; k++) {
    if (k > 0 && hooks.proceed && !(await hooks.proceed())) return null;
    const r = growthRun(cells, runParams(p, k));
    const relocated = relocationSummary(d, userParams, r.centers);
    if (relocated) { r.relocated = relocated; r.baseline = { ...r.baseline, ...todayMetrics(d, userParams) }; } // today still has them
    results.push(r);
    acc.add(r);
    if (k === 0) hooks.first?.(r);
    hooks.progress?.(acc.done, runs);
  }
  return averaged(results[acc.median()], acc, runs, seeds, performance.now() - t0);
}
