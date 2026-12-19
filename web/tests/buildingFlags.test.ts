import { describe, expect, it } from 'vitest';
import {
  FLAG_FAR, FLAG_NEAR, FLAG_KEPT, FLAG_PARTLY, FLAG_REMOVED, REMOVED_SHARE,
  buildingShares, classifyBuildings, classifyShare, flagBlend,
} from '../src/scene/buildingFlags';

describe('per-building retreat flags (#109)', () => {
  it('classifies by the share of the cell lost', () => {
    expect(classifyShare(0)).toBe('kept');
    expect(classifyShare(0.01)).toBe('partly');
    expect(classifyShare(REMOVED_SHARE - 0.001)).toBe('partly');
    expect(classifyShare(REMOVED_SHARE)).toBe('removed');
    expect(classifyShare(1)).toBe('removed');
  });

  it('reads each building from its own cell', () => {
    // 3 x 1 cells of 100 m: cell 0 untouched, cell 1 loses half, cell 2 loses everything.
    const fields = { floor_res: Float32Array.from([1000, 1000, 1000]) };
    const r = { lostResidents: Float32Array.from([0, 50, 90]), lostFloor: Float32Array.from([0, 500, 1000]) };
    const shares = buildingShares([50, 150, 160, 250, 999], [50, 50, 20, 50, 50], fields as never, r, 3, 1, 100);
    expect(Array.from(shares)).toEqual([0, 0.5, 0.5, 1, 0]); // the last building lies off the grid
    expect(Array.from(classifyBuildings(shares))).toEqual([FLAG_KEPT, FLAG_PARTLY, FLAG_PARTLY, FLAG_REMOVED, FLAG_KEPT]);
  });

  it('blends from city scale to zoomed in without a jump', () => {
    expect(flagBlend(FLAG_FAR + 500)).toBe(0);
    expect(flagBlend(FLAG_FAR)).toBe(0);
    expect(flagBlend(FLAG_NEAR)).toBe(1);
    expect(flagBlend(150)).toBe(1);
    let prev = 0;
    for (let d = FLAG_FAR; d >= FLAG_NEAR; d -= 50) {
      const b = flagBlend(d);
      expect(b).toBeGreaterThanOrEqual(prev);
      expect(b - prev).toBeLessThan(0.12);
      prev = b;
    }
    expect(flagBlend((FLAG_FAR + FLAG_NEAR) / 2)).toBeCloseTo(0.5, 5);
  });
});
