/// <reference lib="webworker" />
import type { CellData, Params, SimResult } from '../types';
import { type FloodComparison, floodComparison } from './compare';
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
  | { type: 'transport'; id: number; generator: Generator; network: TransitNetwork }
  | { type: 'compare'; id: number; comparison: FloodComparison | null };

/** The latest request: a transit build in progress gives way as soon as a newer one arrives. */
let latest = 0;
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
    const key = settingsKey(g, params.network);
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

self.onmessage = (e: MessageEvent<Msg>) => {
  const msg = e.data;
  if (msg.type === 'init') {
    data = msg.data;
    return;
  }
  if (!data) return;
  latest = msg.id;
  if (msg.type === 'run') {
    const result: SimResult = runSimulation(data, msg.params);
    // Keep what the transit layer needs before the arrays are transferred away.
    plan = { snap: snapshot(result), grid: null, version: (plan?.version ?? 0) + 1 };
    // A clean slate can share one array between fields (total floor = new floor), and a
    // buffer may appear only once in a transfer list.
    const transfer = [...new Set([
      result.zone.buffer, result.sector.buffer, result.domain.buffer, result.penalty.buffer,
      result.suitability.buffer, result.newFloor.buffer, result.totalFloor.buffer, result.height.buffer,
      result.stories.buffer, result.residents.buffer, result.flags.buffer,
      result.centerDist.buffer, result.siting.buffer, result.streets.buffer,
    ])];
    post({ type: 'result', id: msg.id, result }, transfer);
    // The retreat versus mitigation table needs a few more runs; they follow the result, and a newer request cancels them.
    void compare(msg.id, msg.params, result);
  }
  void buildTransit(msg.id, msg.params);
};
