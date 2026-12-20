/** Shared plumbing for the sensitivity stages: cities, base parameter sets, value mapping, CSV rows. */
import { appendFileSync, existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { runSimulation } from '../../../web/src/sim/model';
import { applyProfile, defaultParams } from '../../../web/src/sim/presets';
import type { CellData, Params, PlanMode, SimResult } from '../../../web/src/types';
import { type Setting, type Val, snap } from './inventory';
import { DIST_KEYS, type DistKey, type Spatial, distances, noticeable, scalars } from './measure';

export const OUT = join(dirname(fileURLToPath(import.meta.url)), '..', 'out');

export const CITIES = ['boulder', 'tempe', 'madison'];
export const PROFILE_SETS: Record<PlanMode, string[]> = {
  repair: ['optimistic_courtyard_city', 'compact_low_carbon', 'safe_ground'],
  clean: ['optimistic_courtyard_city', 'compact_low_carbon'],
  growth: ['optimistic_courtyard_city', 'compact_low_carbon'],
};

export function args(): Record<string, string> {
  const out: Record<string, string> = {};
  const a = process.argv.slice(2);
  for (let i = 0; i < a.length; i++) if (a[i].startsWith('--')) out[a[i].slice(2)] = a[i + 1]?.startsWith('--') || a[i + 1] === undefined ? 'true' : a[++i];
  return out;
}

/** Mulberry32, for reproducible designs. */
export function rng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export const clone = <T>(o: T): T => structuredClone(o);

/** The starting parameter set for a city, plan and profile, as the app would open it. */
export function baseParams(d: CellData, plan: PlanMode, profile: string): Params {
  const pop = d.manifest.baseline.population;
  const p = applyProfile(defaultParams(d.manifest.blueLine, pop), profile, pop);
  p.plan = plan;
  return p;
}

/** Control value for a unit-interval coordinate u (for Morris and Sobol designs). */
export function fromUnit(s: Setting, u: number): Val {
  if (s.kind === 'bool') return u >= 0.5;
  if (s.kind === 'cat') return s.levels![Math.min(s.levels!.length - 1, Math.floor(u * s.levels!.length))];
  return snap(s, s.min! + u * (s.max! - s.min!));
}

export function build(base: Params, d: CellData, items: [Setting, Val][], useContext: boolean): Params {
  const p = clone(base);
  const pop = d.manifest.baseline.population;
  if (useContext) for (const [s] of items) s.context?.(p, pop);
  for (const [s, v] of items) s.set(p, v, pop, d);
  return p;
}

export function run(d: CellData, p: Params): { r: SimResult; ms: number } {
  const t = performance.now();
  const r = runSimulation(d, p);
  return { r, ms: performance.now() - t };
}

/** Lets `process.stderr` progress lines show where a long job is. */
export function log(msg: string): void { process.stderr.write(`${new Date().toISOString().slice(11, 19)} ${msg}\n`); }

export class Csv {
  private header: string[] | null = null;
  constructor(public path: string) {
    mkdirSync(dirname(path), { recursive: true });
    if (existsSync(path)) writeFileSync(path, '');
  }
  row(o: Record<string, string | number | boolean | null | undefined>): void {
    if (!this.header) {
      this.header = Object.keys(o);
      writeFileSync(this.path, this.header.join(',') + '\n');
    }
    appendFileSync(this.path, this.header.map((k) => fmt(o[k])).join(',') + '\n');
  }
}
const fmt = (v: unknown): string => {
  if (v === null || v === undefined) return '';
  if (typeof v === 'number') return Number.isFinite(v) ? String(Math.round(v * 1e6) / 1e6) : '';
  const s = String(v);
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

/** Distances, noticeability and scalars of a run against a reference, as flat columns. */
export function outcome(sp: Spatial, r: SimResult, ref: SimResult | null): Record<string, number> {
  const out: Record<string, number> = {};
  const dist = ref ? distances(sp, ref, r) : (Object.fromEntries(DIST_KEYS.map((k) => [k, 0])) as Record<DistKey, number>);
  for (const k of DIST_KEYS) out[`d_${k}`] = dist[k];
  out.q = noticeable(dist);
  Object.assign(out, scalars(r, sp));
  return out;
}
