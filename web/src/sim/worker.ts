/// <reference lib="webworker" />
import type { CellData, Params, SimResult } from '../types';
import { type FloodComparison, floodComparison } from './compare';
import { growthRuns, runGrowthEnsemble } from './ensemble';
import { runSimulation } from './model';
import {
  GENERATORS, type Generator, type PlanSnapshot, type RegionGrid, type TransitNetwork, planNetwork, regionGrid,
  settingsKey, snapshot,
} from './transport';

let data: CellData | null = null;

type Msg =
  | { type: 'init'; data: CellData }
  | { type: 'run'; id: number; params: Params }
  | { type: 'transport'; id: number; params: Params };

export type WorkerReply =
  | { type: 'result'; id: number; result: SimResult }
  /** The growth plan averaged over several runs: the first run came as a `result`; this is the average, or the number of runs done so far. */
  | { type: 'averaged'; id: number; result: SimResult }
  | { type: 'progress'; id: number; done: number; runs: number }
  | { type: 'transport'; id: number; generator: Generator; network: TransitNetwork }
  | { type: 'compare'; id: number; comparison: FloodComparison | null };

/** The latest request: a transit build in progress gives way as soon as a newer one arrives. */
let latest = 0;
/** The latest model run request (a transit request moves `latest` but must not stop the extra growth runs), and the latest settings of either kind. */
let latestRun = 0;
let current: Params | null = null;
/** The last plan, for transit rebuilds when only network settings change. */
let plan: { snap: PlanSnapshot; grid: RegionGrid | null; version: number } | null = null;
/** Networks built for the current plan, keyed by generator, with the settings they used. */
const built = new Map<Generator, { key: string; version: number }>();

const post = (reply: WorkerReply, transfer: Transferable[] = []) => (self as unknown as Worker).postMessage(reply, transfer);
const yieldToQueue = () => new Promise((r) => setTimeout(r, 0));

/** Build whichever networks are missing or stale, the active one first, one per task so a
 *  newer request (a slider drag) can interrupt between them. */
async function buildTransit(id: number, params: Params): Promise<void> {
  const order = [params.network.generator, ...GENERATORS.filter((g) => g !== params.network.generator)];
  for (const g of order) {
    await yieldToQueue();
    if (id !== latest || !plan || !data) return;
    const key = settingsKey(g, params.network, params.scaffold);
    const prev = built.get(g);
    if (prev && prev.key === key && prev.version === plan.version) continue;
    if (g !== 'slime') plan.grid ??= regionGrid(data, plan.snap);
    const network = planNetwork(data, plan.snap, params, g, plan.grid ?? undefined);
    built.set(g, { key, version: plan.version });
    post({ type: 'transport', id, generator: g, network });
  }
}

/** Retreat alone, the measure alone and both, after the main result is out. The arrays of `main` were
 *  transferred away, but the comparison reads only its scalar metrics. */
async function compare(id: number, params: Params, main: SimResult): Promise<void> {
  if (!data) return;
  const comparison = await floodComparison(data, params, main, async () => { await yieldToQueue(); return id === latest; });
  if (id === latest) post({ type: 'compare', id, comparison });
}

/** Posts a result, keeping what the transit layer needs before the arrays are transferred away, then the extra runs for the comparison. */
function deliver(type: 'result' | 'averaged', id: number, params: Params, result: SimResult): void {
  plan = { snap: snapshot(result), grid: null, version: (plan?.version ?? 0) + 1 };
  // A clean slate can share one array between fields (total floor = new floor), and a
  // buffer may appear only once in a transfer list.
  const transfer = [...new Set([
    result.zone.buffer, result.sector.buffer, result.domain.buffer, result.penalty.buffer,
    result.suitability.buffer, result.newFloor.buffer, result.homeFloor.buffer, result.totalFloor.buffer, result.height.buffer,
    result.stories.buffer, result.residents.buffer, result.flags.buffer,
    result.centerDist.buffer, result.siting.buffer, result.streets.buffer,
    ...(result.growth?.ensemble ? [result.growth.ensemble.probability.buffer] : []),
  ])];
  post({ type, id, result }, transfer);
  // The retreat versus mitigation table needs a few more runs; they follow the result, and a newer request cancels them.
  void compare(id, params, result);
}

/**
 * The growth plan over several random seeds (issue #108). The first run goes out at once, so the map answers a
 * slider as fast as a single run; the rest follow, and the average replaces it. A newer request stops the
 * rest between runs, and the transit network is built on the average's median run.
 */
async function ensemble(id: number, params: Params): Promise<void> {
  if (!data) return;
  const result = await runGrowthEnsemble(data, params, {
    first: (r) => {
      // The first run is posted as a copy: it may turn out to be the median run, which is posted later.
      plan = { snap: snapshot(r), grid: null, version: (plan?.version ?? 0) + 1 };
      post({ type: 'result', id, result: r });
    },
    progress: (done, runs) => post({ type: 'progress', id, done, runs }),
    proceed: async () => { await yieldToQueue(); return id === latestRun; },
  });
  if (!result || id !== latestRun) return;
  deliver('averaged', id, params, result);
  // Transit requests that came in meanwhile changed the settings: build with the latest ones.
  if (current) void buildTransit(latest, current);
}

self.onmessage = (e: MessageEvent<Msg>) => {
  const msg = e.data;
  if (msg.type === 'init') {
    data = msg.data;
    return;
  }
  if (!data) return;
  latest = msg.id;
  current = msg.params;
  if (msg.type === 'run') {
    latestRun = msg.id;
    if (msg.params.plan === 'growth' && growthRuns(msg.params) > 1) {
      void ensemble(msg.id, msg.params);
      return;
    }
    deliver('result', msg.id, msg.params, runSimulation(data, msg.params));
  }
  void buildTransit(msg.id, msg.params);
};
