/**
 * One job of the sensitivity analysis. Usage (from the repository root):
 *   npx tsx analysis/sensitivity/sweep.ts --stage oat    --city boulder --plan repair --profile optimistic_courtyard_city
 *   npx tsx analysis/sensitivity/sweep.ts --stage morris --city boulder --plan repair [--model aggregation] [--r 12]
 *   npx tsx analysis/sensitivity/sweep.ts --stage sobol  --city boulder --plan repair --params a,b,c [--n 128]
 *   npx tsx analysis/sensitivity/sweep.ts --stage pairs  --city boulder --plan repair --pairs a:b,c:d
 *   npx tsx analysis/sensitivity/sweep.ts --stage noise  --city boulder
 *   npx tsx analysis/sensitivity/sweep.ts --stage gavg   --city boulder   (growth settings averaged over seeds)
 *   npx tsx analysis/sensitivity/sweep.ts --stage transit --city boulder
 *   npx tsx analysis/sensitivity/sweep.ts --stage sheets --city boulder --plan repair --params a,b,c
 * Each writes CSV (or binary maps) under analysis/sensitivity/out/. run.sh drives all of them.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { type GrowthModel, type Params, type PlanMode } from '../../web/src/types';
import { type PlanSnapshot, planNetwork, snapshot } from '../../web/src/sim/transport';
import { CITIES, Csv, OUT, PROFILE_SETS, args, baseParams, build, fromUnit, log, outcome, rng, run } from './lib/common';
import { type Setting, type Val, landSettings, networkSettings, sweepValues } from './lib/inventory';
import { loadCity } from './lib/load';
import { NET_KEYS, lineCells, lineDistance, scalars, spatialOf } from './lib/measure';

const a = args();
const stage = a.stage;
const city = a.city;
const plan = (a.plan ?? 'repair') as PlanMode;
const d = loadCity(city);
const sp = spatialOf(d);
const pop = d.manifest.baseline.population;

/** Settings that exist for this city and plan. */
const active = (): Setting[] => landSettings().filter((s) => s.plans.includes(plan) && (!s.needs || s.needs(d)));
const meta = { city, plan };

// ---------------------------------------------------------------------------------------------------
function oat(): void {
  const profile = a.profile;
  const only = a.only ? a.only.split(',') : null;
  const csv = new Csv(join(OUT, 'oat', `${only ? 'oatstreet' : 'oat'}_${city}_${plan}_${profile}.csv`));
  const nIn = plan === 'repair' ? 9 : 7;
  const base = baseParams(d, plan, profile);
  const settings = active().filter((s) => !only || only.includes(s.id));
  let k = 0;
  for (const s of settings) {
    k++;
    const vals = sweepValues(s, base, pop, s.kind === 'num' ? nIn : 0, true);
    const def = vals.find((v) => v.zone === 'default')!.v;
    const ref = run(d, build(base, d, [[s, def]], true));
    const refRow = { ...meta, profile, param: s.id, level: String(def), zone: 'default', ms: ref.ms, ...outcome(sp, ref.r, ref.r) };
    csv.row({ ...refRow, ref: 1 });
    for (const { v, zone } of vals) {
      if (zone === 'default') continue;
      const x = run(d, build(base, d, [[s, v]], true));
      csv.row({ ...meta, profile, param: s.id, level: String(v), zone, ms: x.ms, ...outcome(sp, x.r, ref.r), ref: 0 });
    }
    log(`oat ${city}/${plan}/${profile} ${k}/${settings.length} ${s.id}`);
  }
}

// ---------------------------------------------------------------------------------------------------
/** Morris elementary effects on a p = 4 level grid (Delta = 2/3). Records, for each step, the distance
 *  between the two runs and the change in each scalar, so the analysis can form mu*, sigma. */
function morris(): void {
  const profile = a.profile ?? 'optimistic_courtyard_city';
  const model = a.model as GrowthModel | undefined;
  const R = Number(a.r ?? (plan === 'repair' ? 12 : 10));
  const tag = model ? `${plan}-${model}` : plan;
  const csv = new Csv(join(OUT, 'morris', `morris_${city}_${tag}.csv`));
  let settings = active();
  if (plan === 'growth' && model) {
    // Per model: its own settings only. The model itself is not varied.
    const own: Record<GrowthModel, string[]> = {
      aggregation: ['growth.directedness', 'growth.stick'], annealing: ['growth.coupling', 'growth.temperature'],
      gravity: ['growth.gravity', 'growth.spring'],
    };
    const all = Object.values(own).flat();
    settings = settings.filter((s) => s.id !== 'growth.model' && (!all.includes(s.id) || own[model].includes(s.id)));
  }
  const kdim = settings.length;
  const base = baseParams(d, plan, profile);
  if (model) base.growth.model = model;
  const rand = rng(1234 + city.length * 7 + plan.length);
  const DELTA = 2 / 3;
  const levels = [0, 1 / 3, 2 / 3, 1];
  const point = (u: number[]) => build(base, d, settings.map((s, i) => [s, fromUnit(s, u[i])] as [Setting, Val]), false);
  for (let t = 0; t < R; t++) {
    const u = Array.from({ length: kdim }, () => levels[Math.floor(rand() * 4)]);
    const order = Array.from({ length: kdim }, (_, i) => i).sort(() => rand() - 0.5);
    let prev = run(d, point(u));
    let prevS = scalars(prev.r, sp);
    for (const i of order) {
      const du = u[i] <= 1 / 3 + 1e-9 ? DELTA : -DELTA;
      u[i] += du;
      const cur = run(d, point(u));
      const o = outcome(sp, cur.r, prev.r);
      const curS = scalars(cur.r, sp);
      const sc: Record<string, number> = {};
      for (const k of Object.keys(curS)) sc[`x_${k}`] = curS[k] - prevS[k];
      csv.row({ ...meta, model: model ?? '', profile, traj: t, param: settings[i].id, du, ...Object.fromEntries(Object.entries(o).filter(([k]) => k.startsWith('d_') || k === 'q')), ...sc });
      prev = cur;
      prevS = curS;
    }
    log(`morris ${city}/${tag} trajectory ${t + 1}/${R} (k=${kdim})`);
  }
}

// ---------------------------------------------------------------------------------------------------
/** Saltelli sampling (A, B and k hybrid matrices) on a generalized-golden-ratio quasi-random sequence. */
function sobol(): void {
  const profile = a.profile ?? 'optimistic_courtyard_city';
  const ids = a.params.split(',');
  const settings = ids.map((id) => active().find((s) => s.id === id)).filter((s): s is Setting => !!s);
  const k = settings.length;
  const N = Number(a.n ?? (plan === 'repair' ? 192 : plan === 'clean' ? 80 : 96));
  const base = baseParams(d, plan, profile);
  const csv = new Csv(join(OUT, 'sobol', `sobol_${city}_${plan}.csv`));
  // R_d sequence in 2k dimensions: A takes the first k, B the last k.
  const dim = 2 * k;
  let phi = 2;
  for (let i = 0; i < 40; i++) phi = Math.pow(1 + phi, 1 / (dim + 1));
  const alpha = Array.from({ length: dim }, (_, j) => Math.pow(1 / phi, j + 1));
  const rand = rng(99);
  const shift = Array.from({ length: dim }, () => rand());
  const pt = (n: number) => alpha.map((al, j) => (shift[j] + al * (n + 1)) % 1);
  const A: number[][] = [], B: number[][] = [];
  for (let n = 0; n < N; n++) { const x = pt(n); A.push(x.slice(0, k)); B.push(x.slice(k)); }
  const ref = run(d, baseParams(d, plan, profile));
  const emit = (kind: string, n: number, i: number, u: number[]) => {
    const p = build(base, d, settings.map((s, j) => [s, fromUnit(s, u[j])] as [Setting, Val]), false);
    const x = run(d, p);
    csv.row({ ...meta, profile, kind, n, i, ms: x.ms, ...outcome(sp, x.r, ref.r) });
  };
  for (let n = 0; n < N; n++) {
    emit('A', n, -1, A[n]);
    emit('B', n, -1, B[n]);
    for (let i = 0; i < k; i++) { const u = A[n].slice(); u[i] = B[n][i]; emit('AB', n, i, u); }
    if (n % 16 === 15) log(`sobol ${city}/${plan} ${n + 1}/${N} (k=${k})`);
  }
  writeFileSync(join(OUT, 'sobol', `sobol_${city}_${plan}.params.txt`), ids.join('\n') + '\n');
}

// ---------------------------------------------------------------------------------------------------
/** Two-way grids (5 x 5) for pairs of settings: where one matters only with the other. */
function pairs(): void {
  const profile = a.profile ?? 'optimistic_courtyard_city';
  const csv = new Csv(join(OUT, 'pairs', `pairs_${city}_${plan}_${a.tag ?? 'x'}.csv`));
  const base = baseParams(d, plan, profile);
  const ref = run(d, baseParams(d, plan, profile));
  const grid = (s: Setting): Val[] => {
    if (s.kind !== 'num') return s.levels!;
    return [0, 0.25, 0.5, 0.75, 1].map((u) => fromUnit(s, u));
  };
  for (const pr of a.pairs.split(',')) {
    const [i1, i2] = pr.split(':');
    const s1 = active().find((s) => s.id === i1), s2 = active().find((s) => s.id === i2);
    if (!s1 || !s2) { log(`pairs: skipping ${pr}`); continue; }
    const g1 = grid(s1), g2 = grid(s2);
    for (let x = 0; x < g1.length; x++) for (let y = 0; y < g2.length; y++) {
      const p = build(base, d, [[s1, g1[x]], [s2, g2[y]]], true);
      const r = run(d, p);
      csv.row({ ...meta, profile, a: s1.id, b: s2.id, ia: x, ib: y, va: String(g1[x]), vb: String(g2[y]), ms: r.ms, ...outcome(sp, r.r, ref.r) });
    }
    log(`pairs ${city}/${plan} ${pr}`);
  }
}

// ---------------------------------------------------------------------------------------------------
/** Run-to-run noise of the stochastic growth plan: the default settings under 12 random seeds, per model. */
function noise(): void {
  const profile = 'optimistic_courtyard_city';
  const csv = new Csv(join(OUT, 'noise', `noise_${city}.csv`));
  const S = 12;
  for (const model of ['aggregation', 'annealing', 'gravity'] as GrowthModel[]) {
    const runs = [];
    for (let seed = 1; seed <= S; seed++) {
      const p = baseParams(d, 'growth', profile);
      p.growth.model = model;
      p.growth.seed = seed;
      runs.push(run(d, p).r);
    }
    // All seed pairs (66), so the floor is the typical distance between two different seeds.
    for (let i = 0; i < S; i++) for (let j = i + 1; j < S; j++) {
      csv.row({ city, model, seedA: i + 1, seedB: j + 1, ...outcome(sp, runs[j], runs[i]) });
    }
    log(`noise ${city}/${model}`);
  }
}

// ---------------------------------------------------------------------------------------------------
/** Growth settings averaged over random seeds: 5 values of each setting x 8 seeds, so the shape of the grown
 *  footprint can be compared with its seed-to-seed spread (one seed cannot tell a setting from noise). */
function gavg(): void {
  const profile = 'optimistic_courtyard_city';
  const csv = new Csv(join(OUT, 'gavg', `gavg_${city}.csv`));
  const general = ['maxStories', 'profile.intensity', 'profile.green', 'penalties.flood.weight', 'profile.terrainSensitivity', 'targetFrac'];
  const plan_: [GrowthModel, string[]][] = [
    ['aggregation', ['growth.directedness', 'growth.stick', 'growth.seeds', ...general]],
    ['annealing', ['growth.coupling', 'growth.temperature']],
    ['gravity', ['growth.gravity', 'growth.spring', 'growth.seeds']],
  ];
  const SEEDS = 8;
  for (const [model, ids] of plan_) {
    for (const id of ids) {
      const s = landSettings().find((x) => x.id === id && (!x.needs || x.needs(d)));
      if (!s) continue;
      const base = baseParams(d, 'growth', profile);
      base.growth.model = model;
      for (const { v, zone } of sweepValues(s, base, pop, 5, false)) {
        for (let seed = 1; seed <= SEEDS; seed++) {
          const p = build(base, d, [[s, v]], false);
          p.growth.seed = seed;
          const x = run(d, p);
          csv.row({ city, model, param: id, level: String(v), zone, seed, ...outcome(sp, x.r, null) });
        }
      }
      log(`gavg ${city}/${model} ${id}`);
    }
  }
}

// ---------------------------------------------------------------------------------------------------
/** The transit layer: each network setting swept on a repaired city and on a clean slate (default settings). */
function transit(): void {
  const csv = new Csv(join(OUT, 'transit', `transit_${city}.csv`));
  const profile = 'optimistic_courtyard_city';
  for (const pl of ['repair', 'clean'] as PlanMode[]) {
    const base = baseParams(d, pl, profile);
    const res = run(d, base).r;
    const snap: PlanSnapshot = snapshot(res);
    const net = (p: Params) => planNetwork(d, snap, p, p.network.generator);
    for (const s of networkSettings()) {
      const vals = sweepValues(s, base, pop, s.kind === 'num' ? 9 : 0, true);
      const def = vals.find((v) => v.zone === 'default')!.v;
      const refP = build(base, d, [[s, def]], true);
      const t0 = performance.now();
      const refNet = net(refP);
      const refCells = lineCells(sp, refNet);
      const emit = (v: Val, zone: string, n: typeof refNet, ms: number, isRef: number) => {
        const c = lineCells(sp, n);
        csv.row({ city, plan: pl, param: s.id, generator: refP.network.generator, level: String(v), zone, ref: isRef, ms,
          lineDist: lineDistance(refCells, c, sp), ...Object.fromEntries(NET_KEYS.map((k) => [k, n.metrics[k]])) });
      };
      emit(def, 'default', refNet, performance.now() - t0, 1);
      for (const { v, zone } of vals) {
        if (zone === 'default') continue;
        const t = performance.now();
        const n = net(build(base, d, [[s, v]], true));
        emit(v, zone, n, performance.now() - t, 0);
      }
      log(`transit ${city}/${pl} ${s.id}`);
    }
  }
}

// ---------------------------------------------------------------------------------------------------
/** Dumps zone maps for a few values of each named setting, for the contact sheets. */
function sheets(): void {
  const profile = a.profile ?? 'optimistic_courtyard_city';
  const dir = join(OUT, 'sheets');
  mkdirSync(dir, { recursive: true });
  const base = baseParams(d, plan, profile);
  const ids = a.params.split(',');
  const index: Record<string, unknown>[] = [];
  const dump = (name: string, r: ReturnType<typeof run>['r']) => {
    writeFileSync(join(dir, `${name}.zone`), r.zone);
    writeFileSync(join(dir, `${name}.res`), new Uint8Array(r.residents.buffer.slice(r.residents.byteOffset, r.residents.byteOffset + r.residents.byteLength)));
  };
  for (const id of ids) {
    const s = active().find((x) => x.id === id);
    if (!s) continue;
    const vals = sweepValues(s, base, pop, s.kind === 'num' ? 5 : 0, true).filter((v) => v.zone !== 'below' && v.zone !== 'above' || false);
    const entries: { v: Val; file: string }[] = [];
    for (const { v } of vals) {
      const r = run(d, build(base, d, [[s, v]], true)).r;
      const file = `${city}_${plan}_${id}_${String(v).replace(/[^\w.-]/g, '_')}`;
      dump(file, r);
      entries.push({ v, file });
    }
    index.push({ city, plan, profile, id, label: s.label, kind: s.kind, nx: sp.nx, ny: sp.ny, entries, def: s.get(base) });
    log(`sheets ${city}/${plan} ${id}`);
  }
  writeFileSync(join(dir, `index_${city}_${plan}.json`), JSON.stringify(index));
}

// ---------------------------------------------------------------------------------------------------
if (!CITIES.concat(['chapel-hill']).includes(city)) throw new Error(`unknown city ${city}`);
const stages: Record<string, () => void> = { oat, morris, sobol, pairs, noise, gavg, transit, sheets };
if (!stages[stage]) throw new Error(`unknown stage ${stage}`);
void PROFILE_SETS;
stages[stage]();
