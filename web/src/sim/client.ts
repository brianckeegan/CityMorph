import type { CellData, Params, SimResult } from '../types';

/**
 * Runs the model off the main thread. Requests are coalesced: while a run is in
 * flight only the most recent parameters are kept, so dragging a slider never queues
 * stale work.
 */
export class SimClient {
  private worker = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' });
  private busy = false;
  private pending: Params | null = null;
  private seq = 0;

  constructor(data: CellData, private onResult: (r: SimResult, p: Params) => void) {
    this.worker.postMessage({ type: 'init', data });
    this.worker.onmessage = (e: MessageEvent<{ id: number; result: SimResult }>) => {
      this.busy = false;
      this.onResult(e.data.result, this.lastSent!);
      if (this.pending) {
        const p = this.pending;
        this.pending = null;
        this.run(p);
      }
    };
  }

  private lastSent: Params | null = null;

  run(params: Params): void {
    if (this.busy) {
      this.pending = params;
      return;
    }
    this.busy = true;
    this.lastSent = structuredClone(params);
    this.worker.postMessage({ type: 'run', id: ++this.seq, params: this.lastSent });
  }
}
