import { FLAG_RETREAT, type SimResult } from '../types';

/**
 * Share (0-1) of a cell's today-residents who relocate by retreat, derived from the floor area
 * that comes out with them (the model removes floor in proportion to residents). 0 when nobody
 * leaves; cells with residents but no recorded residential floor read as half lost.
 */
export function lossShare(f: Record<'floor_res', Float32Array>, r: Pick<SimResult, 'lostResidents' | 'lostFloor'>, i: number): number {
  if (!(r.lostResidents[i] > 0)) return 0;
  const fl = f.floor_res[i];
  return fl > 0 ? Math.min(1, r.lostFloor[i] / fl) : 0.5;
}

/** A cell to mark as losing buildings: people leave it and no more new floor comes than goes. Dispersal takes people from centers that still grow. */
export const losing = (r: Pick<SimResult, 'flags' | 'newFloor' | 'lostFloor'>, i: number): boolean =>
  (r.flags[i] & FLAG_RETREAT) !== 0 && !(r.newFloor[i] > r.lostFloor[i]);
