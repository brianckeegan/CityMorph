/// <reference lib="webworker" />
import type { CellData, Params, SimResult } from '../types';
import { runSimulation } from './model';

let data: CellData | null = null;

type Msg = { type: 'init'; data: CellData } | { type: 'run'; id: number; params: Params };

self.onmessage = (e: MessageEvent<Msg>) => {
  const msg = e.data;
  if (msg.type === 'init') {
    data = msg.data;
    return;
  }
  if (!data) return;
  const result: SimResult = runSimulation(data, msg.params);
  // A clean slate can share one array between fields (total floor = new floor), and a
  // buffer may appear only once in a transfer list.
  const transfer = [...new Set([
    result.zone.buffer, result.sector.buffer, result.domain.buffer, result.penalty.buffer,
    result.suitability.buffer, result.newFloor.buffer, result.totalFloor.buffer, result.height.buffer,
    result.stories.buffer, result.residents.buffer, result.flags.buffer,
    result.centerDist.buffer, result.siting.buffer, result.streets.buffer,
  ])];
  (self as unknown as Worker).postMessage({ id: msg.id, result }, transfer);
};
