/**
 * An exact fingerprint of everything the model produces, to prove that a cleanup changes nothing and to list what a fix moves.
 * Every prebuilt city, all three plans, at the defaults and with settings that reach the rest of the code.
 *
 *   npx tsx analysis/spec/fingerprint.ts save before.json     on the old code
 *   npx tsx analysis/spec/fingerprint.ts compare before.json  on the new code: prints what differs (the first 60, or SHOW=n), and fails if anything does
 */
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseRoad } from '../../web/src/data/load';
import { floodComparison } from '../../web/src/sim/compare';
import { runGrowthEnsemble } from '../../web/src/sim/ensemble';
import { runSimulation } from '../../web/src/sim/model';
import { buildRoutes } from '../../web/src/sim/routes';
import { planTransport, snapshot } from '../../web/src/sim/transport';
import type { CellData, Params, PlanMode } from '../../web/src/types';
import { baseParams } from '../sensitivity/lib/common';
import { DATA_DIR, loadCity } from '../sensitivity/lib/load';

type Case = [name: string, set: (p: Params, d: CellData) => void, plans?: PlanMode[]];
const CASES: Case[] = [
  ['default', () => {}],
  ['overlays', (p) => { p.access.on = true; p.water.on = true; p.street.on = true; p.rightsize.on = true; p.cluster.pull = 0.5; p.clean.pattern = 'superblock'; }],
  ['hazards', (p) => {
    p.retreat = { flood: 0.6, fire: 0.5, nuisance: 0.4 }; p.exposure.flood = '100yr'; p.mitigation.measure = 'fill'; p.mitigation.reduction = 0.5; p.consolidation = 0.3;
    p.parkingReform = 0.6; p.growth.model = 'gravity'; p.clean.pattern = 'voronoi';
  }],
  ['provocations', (p) => { p.consolidation = -0.15; p.hazardInto = 0.5; p.relocate = { airport: true, landfill: true, wastewater: true, power: true }; p.cluster.pull = -0.6; p.growth.model = 'annealing'; p.clean.keepInfrastructure = false; }],
  ['terrain', (p, d) => {
    p.centerSiting = 'terrain'; p.growthMode = 'buildout'; p.mitigation.measure = 'detention'; p.mitigation.reduction = 0.3; p.scaffold = { siting: 0.4, prior: 0.5, keep: true };
    p.addedCenters = [{ x: d.manifest.nx * 45, y: d.manifest.ny * 55, tier: 'town' }]; p.clean.jobsPerHome = 1.2; p.clean.pattern = 'terrain'; p.maxStories = 8;
  }],
  ['decline', (p) => { p.targetResidents = -10_000; p.rightsize.on = true; }, ['repair']],
  ['shrink', (p) => { p.targetResidents = -10_000; p.mitigation.measure = 'restoration'; p.mitigation.reduction = 0.4; }, ['repair']],
];

function load(slug: string): CellData {
  const d = loadCity(slug), dir = join(DATA_DIR, slug);
  const file = (f: string) => { const b = readFileSync(join(dir, f)); return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer; };
  if (d.manifest.roadGraph) d.road = parseRoad(file('roadgraph.bin'), d.manifest.roadGraph);
  if (existsSync(join(dir, 'frequent.json'))) d.frequent = JSON.parse(readFileSync(join(dir, 'frequent.json'), 'utf8'));
  return d;
}

/** Numbers are kept as they are, so a comparison can say by how much one moved; arrays and text become a hash. */
function record(out: Record<string, string | number>, at: string, v: unknown): void {
  if (at.endsWith('.ms') || typeof v === 'function' || v === undefined) return;
  if (typeof v === 'number') out[at] = Number.isFinite(v) ? v : String(v);
  else if (ArrayBuffer.isView(v)) out[at] = createHash('sha1').update(new Uint8Array(v.buffer, v.byteOffset, v.byteLength)).digest('hex').slice(0, 12);
  else if (v instanceof Map || v instanceof Set) record(out, at, [...v]);
  else if (Array.isArray(v)) out[at] = createHash('sha1').update(JSON.stringify(v)).digest('hex').slice(0, 12);
  else if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) record(out, `${at}.${k}`, x);
  else out[at] = String(v);
}

async function fingerprint(slug: string): Promise<Record<string, string | number>> {
  const d = load(slug), out: Record<string, string | number> = {};
  for (const [name, set, plans] of CASES) for (const plan of plans ?? (['repair', 'clean', 'growth'] as PlanMode[])) {
    const p = baseParams(d, plan, 'optimistic_courtyard_city');
    set(p, d);
    const at = `${slug}|${plan}|${name}|`;
    const r = runSimulation(d, p);
    record(out, `${at}result`, r);
    if (name === 'default' || name === 'terrain') {
      const t = planTransport(d, snapshot(r), p);
      for (const [g, net] of Object.entries(t.networks)) { record(out, `${at}transit.${g}`, net); record(out, `${at}routes.${g}`, buildRoutes(net!)); }
    }
  }
  const g = baseParams(d, 'growth', 'optimistic_courtyard_city');
  record(out, `${slug}|growth|averaged|result`, await runGrowthEnsemble(d, { ...g, growth: { ...g.growth, runs: 2 } }));
  const c = baseParams(d, 'repair', 'optimistic_courtyard_city');
  c.mitigation.reduction = 0.5;
  record(out, `${slug}|repair|comparison|result`, await floodComparison(d, c, runSimulation(d, c)));
  // An empty record would pass every comparison.
  for (const part of ['growth|averaged', 'repair|comparison']) if (!Object.keys(out).some((k) => k.includes(part))) throw new Error(`${slug}: nothing recorded for ${part}`);
  return out;
}

async function main(): Promise<void> {
  const [mode, file, only] = process.argv.slice(2);
  const cities = only ? only.split(',') : readdirSync(DATA_DIR).filter((c) => existsSync(join(DATA_DIR, c, 'manifest.json')));
  const now: Record<string, string | number> = {};
  for (const c of cities) Object.assign(now, await fingerprint(c));
  if (mode === 'save') { writeFileSync(file, JSON.stringify(now)); console.log(`${Object.keys(now).length} results in ${cities.length} cities saved`); }
  else {
    const all = JSON.parse(readFileSync(file, 'utf8')) as Record<string, string | number>;
    const before = only ? Object.fromEntries(Object.entries(all).filter(([k]) => cities.includes(k.split('|')[0]))) : all;
    const moved = [...new Set([...Object.keys(before), ...Object.keys(now)])].filter((k) => before[k] !== now[k]);
    for (const k of moved.slice(0, Number(process.env.SHOW ?? 60))) console.log(`${k}: ${before[k]} -> ${now[k]}`);
    console.log(`${moved.length} of ${Object.keys(before).length} results differ`);
    if (moved.length) process.exitCode = 1;
  }
}

void main();
