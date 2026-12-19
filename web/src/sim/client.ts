import type { CellData, Params, SimResult } from '../types';
import type { FloodComparison } from './compare';
import type { Generator, TransitNetwork } from './transport';
import type { WorkerReply } from './worker';

/**
 * Runs the model off the main thread. Requests are coalesced: while a run is in
 * flight only the most recent parameters are kept, so dragging a slider never queues
 * stale work. After each run the worker builds the transit networks for the new plan and
 * sends them one generator at a time (`onTransport`); a newer request cancels the rest.
 */
export class SimClient {
  private worker = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' });
  private busy = false;
  private pending: Params | null = null;
  private seq = 0;
  private lastSent: Params | null = null;
  /** Id of the last model run: networks from it or any later request are for the current plan. */
  private planId = 0;

  constructor(
    data: CellData,
    private onResult: (r: SimResult, p: Params) => void,
    private onTransport: (generator: Generator, network: TransitNetwork) => void = () => {},
    private onCompare: (comparison: FloodComparison | null) => void = () => {},
    /** The growth plan averaging several runs: how many are done (the first run came as a result). */
    private onProgress: (done: number, runs: number) => void = () => {},
  ) {
    this.worker.postMessage({ type: 'init', data });
    this.worker.onmessage = (e: MessageEvent<WorkerReply>) => {
      const msg = e.data;
      if (msg.type === 'compare') {
        // The retreat versus mitigation table for the latest plan; an older one is dropped.
        if (msg.id >= this.planId) this.onCompare(msg.comparison);
        return;
      }
      if (msg.type === 'progress') {
        if (msg.id === this.planId) this.onProgress(msg.done, msg.runs);
        return;
      }
      if (msg.type === 'averaged') {
        // The average of the runs replaces the first run, unless a newer request has gone out.
        if (msg.id === this.planId) this.onResult(msg.result, this.lastSent!);
        return;
      }
      if (msg.type === 'transport') {
        // Settings may have moved on since; the caller checks `network.settings`.
        if (msg.id >= this.planId) this.onTransport(msg.generator, msg.network);
        return;
      }
      this.busy = false;
      this.onResult(msg.result, this.lastSent!);
      if (this.pending) {
        const p = this.pending;
        this.pending = null;
        this.run(p);
      }
    };
  }

  run(params: Params): void {
    if (this.busy) {
      this.pending = params;
      return;
    }
    this.busy = true;
    this.lastSent = structuredClone(params);
    this.planId = ++this.seq;
    this.worker.postMessage({ type: 'run', id: this.planId, params: this.lastSent });
  }

  /** Rebuild the transit networks for the current plan (only network settings changed). */
  transport(params: Params): void {
    // A run in flight or queued builds them anyway, with these settings.
    if (this.busy) {
      this.pending = params;
      return;
    }
    this.worker.postMessage({ type: 'transport', id: ++this.seq, params: structuredClone(params) });
  }
}
