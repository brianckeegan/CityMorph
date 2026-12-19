import type { CellData, SimResult } from '../types';
import { lossShare } from '../sim/loss';

/**
 * Per-building change flags for the zoomed-in Repaired view (#109). Managed retreat is the only
 * step that removes existing buildings (new massings steer around existing footprints), so a
 * building's fate follows from the share of its cell's residents who leave.
 */
export type BuildingFlag = 'kept' | 'partly' | 'removed';

/** A cell that loses this share of its residents or more is cleared (the building is flattened). */
export const REMOVED_SHARE = 0.9;

/** Camera distance (m) above which flags are off, and below which they are fully on. */
export const FLAG_FAR = 3000;
export const FLAG_NEAR = 1600;

/** Flag codes stored per building (and per vertex in the mesh attribute). */
export const FLAG_KEPT = 0;
export const FLAG_PARTLY = 1;
export const FLAG_REMOVED = 2;

/** What happens to a building whose cell loses `share` (0-1) of its residents. */
export function classifyShare(share: number): BuildingFlag {
  if (share >= REMOVED_SHARE) return 'removed';
  return share > 0 ? 'partly' : 'kept';
}

/** Share of its cell's residents lost, per building (0 for a building outside the grid). */
export function buildingShares(
  cx: ArrayLike<number>, cy: ArrayLike<number>, fields: CellData['fields'], r: Pick<SimResult, 'lostResidents' | 'lostFloor'>,
  nx: number, ny: number, cellSize: number,
): Float32Array {
  const out = new Float32Array(cx.length);
  for (let b = 0; b < cx.length; b++) {
    const col = Math.floor(cx[b] / cellSize), row = Math.floor(cy[b] / cellSize);
    if (col < 0 || row < 0 || col >= nx || row >= ny) continue;
    out[b] = lossShare(fields, r, row * nx + col);
  }
  return out;
}

/** One flag code (FLAG_KEPT, FLAG_PARTLY, FLAG_REMOVED) per building. */
export function classifyBuildings(shares: ArrayLike<number>): Uint8Array {
  const out = new Uint8Array(shares.length);
  for (let b = 0; b < shares.length; b++) {
    const c = classifyShare(shares[b]);
    out[b] = c === 'removed' ? FLAG_REMOVED : c === 'partly' ? FLAG_PARTLY : FLAG_KEPT;
  }
  return out;
}

/** Zoom blend 0-1: 0 at city scale, 1 up close, a smooth ease between FLAG_FAR and FLAG_NEAR. */
export function flagBlend(distance: number): number {
  const t = Math.min(1, Math.max(0, (FLAG_FAR - distance) / (FLAG_FAR - FLAG_NEAR)));
  return t * t * (3 - 2 * t);
}
