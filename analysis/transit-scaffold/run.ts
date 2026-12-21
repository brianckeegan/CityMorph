/**
 * Today's frequent transit as a scaffold (issue #160): the evaluation. For each city at the app's default settings (sprawl repair), it
 * runs the model with each scaffold option alone and with all three, then builds the three transit networks on each plan.
 *
 *   cd <repo> && npx --yes tsx@4 analysis/transit-scaffold/run.ts [city ...]    (no cities: all twelve)
 *
 * Writes results/scenarios.csv (one row per city, scenario and generator) and results/dose.csv (the siting and prior strengths, 0 to 1).
 * `tables.ts` turns them into the tables in REPORT.md.
 */
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseRoad } from '../../web/src/data/load';
import { runSimulation } from '../../web/src/sim/model';
import { DEFAULT_SCAFFOLD, defaultParams } from '../../web/src/sim/presets';
import { frequentIndex, scaffoldNetwork, scaffoldSource } from '../../web/src/sim/scaffold';
import { GENERATORS, cityBand, planNetwork, regionGrid, snapshot } from '../../web/src/sim/transport';
import type { CellData, FrequentTransit, Params, ScaffoldParams, SimResult } from '../../web/src/types';
import { DATA_DIR, loadCity } from '../sensitivity/lib/load';

const HERE = dirname(fileURLToPath(import.meta.url));
const OUT = join(HERE, 'results');
mkdirSync(OUT, { recursive: true });

/** The strengths the scenarios use for "on": siting 0.6, prior 0.8. The dose table sweeps both. */
export const ON: ScaffoldParams = { siting: 0.6, prior: 0.8, keep: true };
type Mode = 'activity' | 'terrain' | 'blend';
/** [label, how centers are sited, the options on]. The first five are the app's default (centers from the activity clusters); the others site centers by terrain or a blend, where the siting term can move them anywhere. */
const SCENARIOS: [string, Mode, Partial<ScaffoldParams>][] = [
  ['base', 'activity', {}],
  ['siting', 'activity', { siting: ON.siting }],
  ['prior', 'activity', { prior: ON.prior }],
  ['keep', 'activity', { keep: true }],
  ['all', 'activity', ON],
  ['terrain', 'terrain', {}],
  ['terrain+siting', 'terrain', { siting: ON.siting }],
  ['terrain+all', 'terrain', ON],
  ['blend', 'blend', {}],
  ['blend+siting', 'blend', { siting: ON.siting }],
  ['blend+all', 'blend', ON],
];
const DOSES = [0.25, 0.5, 0.75, 1];

function load(slug: string): CellData {
  const d = loadCity(slug);
  const m = d.manifest;
  if (m.roadGraph) {
    const b = readFileSync(join(DATA_DIR, slug, 'roadgraph.bin'));
    d.road = parseRoad(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer, m.roadGraph);
  }
  if (m.transit?.file) d.frequent = JSON.parse(readFileSync(join(DATA_DIR, slug, m.transit.file), 'utf8')) as FrequentTransit;
  return d;
}

const params = (d: CellData, sc: Partial<ScaffoldParams>, mode: Mode = 'activity'): Params => {
  const p = defaultParams(d.manifest.blueLine ?? null, d.manifest.baseline.population);
  p.plan = 'repair';
  p.centerSiting = mode;
  p.scaffold = { ...DEFAULT_SCAFFOLD, ...sc };
  return p;
};

/** How far the centers moved against the base plan (km): each computed center to the nearest base center, and the share not in the base plan. */
function moved(base: SimResult, r: SimResult): { movedKm: number; changed: number; retiered: number } {
  const b = base.centers.filter((c) => !c.added), s = r.centers.filter((c) => !c.added);
  if (!s.length) return { movedKm: 0, changed: 0, retiered: 0 };
  let sum = 0, changed = 0, retiered = 0;
  for (const c of s) {
    sum += Math.min(...b.map((o) => Math.hypot(o.x - c.x, o.y - c.y))) / 1000;
    const same = b.find((o) => o.id === c.id);
    if (!same) changed++; else if (same.tier !== c.tier) retiered++;
  }
  return { movedKm: sum / s.length, changed: changed / s.length, retiered: retiered / s.length };
}

/** Mean walk (m) from the computed centers' cells to the nearest frequent stop, and the share of them within a 5-minute walk of one. */
function centersToFrequent(d: CellData, r: SimResult): { meanWalk: number; within: number } {
  const f = d.fields.d_freq;
  const { nx, cellSize } = d.manifest;
  const cs = r.centers.filter((c) => !c.added);
  if (!f || !cs.length) return { meanWalk: NaN, within: NaN };
  let sum = 0, within = 0, n = 0;
  for (const c of cs) {
    const v = f[Math.floor(c.y / cellSize) * nx + Math.floor(c.x / cellSize)];
    if (v >= 65535) { sum += 3000; } else sum += v; // no stop within the data's reach: counted as 3 km
    if (v <= 400) within++;
    n++;
  }
  return { meanWalk: sum / n, within: within / n };
}

const planRow = (d: CellData, base: SimResult, r: SimResult) => {
  const p = r.proposed;
  return {
    frequentShare: p.frequentShare ?? NaN, newNearFrequent: r.cluster?.nearTransit ?? NaN, transitShare: p.transitShare,
    walkShedShare: p.walkShedShare, nearGreenShare: p.nearGreenShare, greenPerResident: p.greenPerResident, greenHa: p.greenHa,
    hazard: p.floodResidents + p.fireBufferedResidents + p.nuisanceResidents, flood: p.floodResidents, fire: p.fireBufferedResidents, nuisance: p.nuisanceResidents,
    developedHa: p.developedHa, population: p.population, homes: p.homes, jobs: p.jobs, supportiveCenters: p.transitSupportiveCenters,
    centers: r.centers.length, ...moved(base, r), ...(() => { const c = centersToFrequent(d, r); return { centerWalkToFreq: c.meanWalk, centersNearFreq: c.within }; })(),
  };
};

class Csv {
  private header: string[] | null = null;
  private lines: string[] = [];
  row(o: Record<string, string | number>): void {
    this.header ??= Object.keys(o);
    this.lines.push(this.header.map((k) => (typeof o[k] === 'number' ? (Number.isFinite(o[k] as number) ? +(o[k] as number).toPrecision(6) : '') : o[k])).join(','));
  }
  write(path: string): void { writeFileSync(path, [this.header!.join(','), ...this.lines].join('\n') + '\n'); }
}

const all = readdirSync(DATA_DIR, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name).sort();
const cities = process.argv.slice(2).length ? process.argv.slice(2) : all;
const scen = new Csv(), dose = new Csv();
const log = (m: string) => process.stderr.write(`${new Date().toISOString().slice(11, 19)} ${m}\n`);

for (const slug of cities) {
  const d = load(slug);
  const src = scaffoldSource(d);
  const band = cityBand(d);
  const frequentKm = src ? scaffoldNetwork(d, src, band, []).frequentKm : 0;
  const idx = src ? frequentIndex(d, src) : null;
  // Runs of the model: the plan depends on `siting` alone, so the network-only options share the base plan.
  const sims = new Map<string, { r: SimResult; snap: ReturnType<typeof snapshot> }>();
  const sim = (siting: number, mode: Mode) => {
    const k = `${mode}|${siting}`;
    let s = sims.get(k);
    if (!s) { const r = runSimulation(d, params(d, { siting }, mode)); s = { r, snap: snapshot(r) }; sims.set(k, s); }
    return s;
  };
  const net = (sc: Partial<ScaffoldParams>, label: string, sink: Csv, extra: Record<string, string | number>, mode: Mode = 'activity') => {
    const p = params(d, sc, mode);
    const { r, snap } = sim(sc.siting ?? 0, mode);
    const grid = regionGrid(d, snap);
    const plan = planRow(d, sim(0, mode).r, r);
    for (const g of (mode === 'activity' ? GENERATORS : ['ot' as const])) {
      const n = planNetwork(d, snap, p, g, grid);
      const s = n.scaffold ?? (src && idx ? scaffoldNetwork(d, src, band, n.segs) : { reusedKm: 0, newKm: n.metrics.km, frequentKm: 0 });
      sink.row({
        city: slug, scenario: label, mode, ...extra, generator: g, hasFrequent: src ? 1 : 0, frequentKm, ...plan,
        km: n.metrics.km, stops: n.metrics.stops, coverage: n.metrics.coverage, travelMin: n.metrics.travelMin, connected: n.metrics.connected,
        reusedKm: s.reusedKm, newKm: s.newKm, ms: n.ms,
      });
    }
  };
  for (const [label, mode, sc] of SCENARIOS) { net(sc, label, scen, { siting: sc.siting ?? 0, prior: sc.prior ?? 0, keep: sc.keep ? 1 : 0 }, mode); log(`${slug} ${label}`); }
  if (src) {
    // Siting is swept where it can move centers anywhere (terrain siting); the prior in the app's default.
    for (const x of [0, ...DOSES]) net({ siting: x }, `siting${x}`, dose, { siting: x, prior: 0 }, 'terrain');
    for (const x of [0, ...DOSES]) net({ prior: x }, `prior${x}`, dose, { siting: 0, prior: x });
    log(`${slug} dose`);
  }
}
scen.write(join(OUT, 'scenarios.csv'));
dose.write(join(OUT, 'dose.csv'));
