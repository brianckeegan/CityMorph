/**
 * Measures what each setting changes: runs the model at the default and at other values of one setting at a time, in every plan the
 * setting applies to (and those where the panel hides it), and lists the results that move. The specification (spec/) publishes the
 * table, and an empty row is a setting that does nothing.
 *
 *   npx tsx analysis/spec/effects.ts --city boulder        writes analysis/spec/out/boulder.json
 *   npx tsx analysis/spec/effects.ts --merge               joins them into spec/effects.json
 */
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseRoad } from '../../web/src/data/load';
import { runSimulation } from '../../web/src/sim/model';
import { planNetwork, snapshot } from '../../web/src/sim/transport';
import type { CellData, Params, PlanMode, SimResult } from '../../web/src/types';
import { baseParams } from '../sensitivity/lib/common';
import { SETTINGS, type Setting, type Val, defaultOf, sweepValues } from '../sensitivity/lib/inventory';
import { DATA_DIR, loadCity } from '../sensitivity/lib/load';

const HERE = dirname(fileURLToPath(import.meta.url));
const OUT = join(HERE, 'out');
const PLANS: PlanMode[] = ['repair', 'clean', 'growth'];
/** A result counts as changed past this share of its own size, so rounding does not. */
const TOLERANCE = 1e-4;

type Row = { setting: string; plan: PlanMode; changes: string[] };

/** The city with the parts the sensitivity loader leaves out: the road graph and today's frequent lines. */
function load(slug: string): CellData {
  const d = loadCity(slug);
  const file = (f: string) => { const b = readFileSync(join(DATA_DIR, slug, f)); return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer; };
  if (d.manifest.roadGraph) d.road = parseRoad(file('roadgraph.bin'), d.manifest.roadGraph);
  if (existsSync(join(DATA_DIR, slug, 'frequent.json'))) d.frequent = JSON.parse(readFileSync(join(DATA_DIR, slug, 'frequent.json'), 'utf8'));
  return d;
}

/** Every number and map a run produces, by name. */
function outputs(d: CellData, p: Params, network: boolean): Map<string, number | ArrayLike<number>> {
  const out = new Map<string, number | ArrayLike<number>>();
  const r: SimResult = runSimulation(d, p);
  const put = (name: string, v: unknown, depth = 0): void => {
    if (typeof v === 'number') out.set(name, v);
    else if (typeof v === 'boolean') out.set(name, v ? 1 : 0);
    else if (ArrayBuffer.isView(v)) out.set(name, v as unknown as ArrayLike<number>);
    else if (Array.isArray(v)) {
      if (v.every((x) => typeof x === 'number')) out.set(name, v);
      else out.set(name, v.flatMap((x) => (x && typeof x === 'object' ? Object.values(x).filter((y) => typeof y === 'number') as number[] : [])));
    } else if (v && typeof v === 'object' && depth < 1) for (const [k, x] of Object.entries(v)) put(`${name}.${k}`, x, depth + 1);
  };
  for (const [k, v] of Object.entries(r)) if (k !== 'ms' && k !== 'network' && k !== 'plan') put(k, v);
  if (r.network) out.set('network', [r.network.blocks?.length ?? 0, r.streetStats?.streetKm ?? 0]);
  if (network) {
    const net = planNetwork(d, snapshot(r), p, p.network.generator);
    for (const [k, v] of Object.entries(net)) if (k !== 'ms') put(`transit.${k}`, v);
  }
  return out;
}

function differs(a: number | ArrayLike<number> | undefined, b: number | ArrayLike<number> | undefined): boolean {
  if (a === undefined || b === undefined) return a !== b;
  if (typeof a === 'number' || typeof b === 'number') return typeof a !== typeof b || (!(Number.isNaN(a as number) && Number.isNaN(b as number)) && Math.abs((a as number) - (b as number)) > TOLERANCE * Math.max(1e-6, Math.abs(a as number), Math.abs(b as number)));
  if (a.length !== b.length) return true;
  let moved = 0, size = 0;
  for (let i = 0; i < a.length; i++) { const x = Number.isFinite(a[i]) ? a[i] : 1e9, y = Number.isFinite(b[i]) ? b[i] : 1e9; moved += Math.abs(x - y); size += Math.abs(x) + Math.abs(y); }
  return moved > TOLERANCE * Math.max(1e-6, size);
}

function measure(slug: string): Row[] {
  const d = load(slug), pop = d.manifest.baseline.population, rows: Row[] = [];
  const start = Date.now();
  for (const plan of PLANS) {
    const base = (): Params => { return baseParams(d, plan, 'optimistic_courtyard_city'); };
    const bases = new Map<string, Map<string, number | ArrayLike<number>>>();
    for (const s of SETTINGS as Setting[]) {
      if (!s.plans.includes(plan) || (s.needs && !s.needs(d))) continue;
      const prepared = (): Params => { const p = base(); s.context?.(p, pop); return p; };
      const net = s.layer === 'network' || !s.context;
      const key = `${s.contextNote ?? ''}|${net}`;
      if (!bases.has(key)) bases.set(key, outputs(d, prepared(), net));
      const from = bases.get(key)!, def = defaultOf(s, prepared(), pop), changes = new Set<string>();
      const values: Val[] = sweepValues(s, prepared(), pop, 3, false).map((x) => x.v).filter((v) => v !== def);
      for (const v of values) {
        const p = prepared();
        s.set(p, v, pop, d);
        const to = outputs(d, p, net);
        for (const k of new Set([...from.keys(), ...to.keys()])) if (differs(from.get(k), to.get(k))) changes.add(k);
      }
      rows.push({ setting: s.id, plan, changes: [...changes].sort() });
    }
    console.error(`${slug} ${plan}: ${((Date.now() - start) / 1000).toFixed(0)} s`);
  }
  return rows;
}

const args = process.argv.slice(2);
if (args[0] === '--city') {
  mkdirSync(OUT, { recursive: true });
  writeFileSync(join(OUT, `${args[1]}.json`), JSON.stringify(measure(args[1])));
} else if (args[0] === '--merge') {
  const cities = readdirSync(OUT).filter((f) => f.endsWith('.json')).map((f) => f.slice(0, -5)).sort();
  const merged = new Map<string, Set<string>>();
  for (const c of cities) for (const r of JSON.parse(readFileSync(join(OUT, `${c}.json`), 'utf8')) as Row[]) {
    const k = `${r.setting}|${r.plan}`;
    if (!merged.has(k)) merged.set(k, new Set());
    for (const x of r.changes) merged.get(k)!.add(x);
  }
  const rows = [...merged].map(([k, v]) => JSON.stringify({ setting: k.split('|')[0], plan: k.split('|')[1], changes: [...v].sort() }));
  writeFileSync(join(HERE, '..', '..', 'spec', 'effects.json'), `{"cities":${JSON.stringify(cities)},"rows":[\n${rows.join(',\n')}\n]}\n`);
  console.log(`${rows.length} rows from ${cities.join(', ')}`);
}
