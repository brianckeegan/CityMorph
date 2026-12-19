import { describe, expect, it } from 'vitest';
import {
  MAX_TILT, bearingDelta, bearingFromOffset, bearingFromUp, bearingLabel, clampExaggeration, clampTilt, ease,
  offsetForView, tiltFromOffset, wrapBearing,
} from '../src/scene/viewmath';

describe('view math', () => {
  it('wraps bearings and finds the short way round', () => {
    expect(wrapBearing(-15)).toBe(345);
    expect(wrapBearing(375)).toBe(15);
    expect(bearingDelta(350, 10)).toBe(20);
    expect(bearingDelta(10, 350)).toBe(-20);
  });

  it('reads north-up from a camera south of its target', () => {
    expect(bearingFromOffset({ x: 0, y: 100, z: 100 })).toBeCloseTo(0);
    expect(bearingFromOffset({ x: -100, y: 100, z: 0 })).toBeCloseTo(90); // camera west, facing east
    expect(bearingFromOffset({ x: 0, y: 100, z: -100 })).toBeCloseTo(180);
    expect(bearingFromUp({ x: 0, y: 0.5, z: -1 })).toBeCloseTo(0);
    expect(bearingFromUp({ x: 1, y: 0.5, z: 0 })).toBeCloseTo(90);
  });

  it('round-trips bearing, tilt and distance', () => {
    for (const bearing of [0, 15, 90, 200, 359]) {
      for (const tilt of [5, 35, 80]) {
        const o = offsetForView({ bearing, tilt, distance: 1000 });
        expect(bearingFromOffset(o)).toBeCloseTo(bearing, 6);
        expect(tiltFromOffset(o)).toBeCloseTo(tilt, 6);
        expect(Math.hypot(o.x, o.y, o.z)).toBeCloseTo(1000, 6);
      }
    }
  });

  it('keeps plan view above the target', () => {
    const o = offsetForView({ bearing: 0, tilt: 0, distance: 500 });
    expect(o.y).toBeCloseTo(500, 3);
    expect(Math.hypot(o.x, o.z)).toBeLessThan(1);
  });

  it('clamps tilt, exaggeration and eases', () => {
    expect(clampTilt(-4)).toBe(0);
    expect(clampTilt(120)).toBe(MAX_TILT);
    expect(clampExaggeration(0)).toBe(1);
    expect(clampExaggeration(9)).toBe(5);
    expect(ease(0)).toBe(0);
    expect(ease(1)).toBe(1);
    expect(ease(0.5)).toBeCloseTo(0.5);
  });

  it('labels the compass', () => {
    expect(bearingLabel(0)).toBe('0\u00b0 N');
    expect(bearingLabel(359.8)).toBe('0\u00b0 N');
    expect(bearingLabel(45)).toBe('45\u00b0 NE');
    expect(bearingLabel(270)).toBe('270\u00b0 W');
  });
});
