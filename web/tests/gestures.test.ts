import { describe, expect, it } from 'vitest';
import { THRESHOLDS, TwoFingerGesture, angleDiff, lineAngle, midpoint, span, type Pair } from '../src/scene/gestures';

const pair = (ax: number, ay: number, bx: number, by: number): Pair => [{ x: ax, y: ay }, { x: bx, y: by }];
const START = pair(100, 200, 200, 200);

/** Fingers at the same midpoint, `half` apart on a line turned `deg` degrees clockwise on screen. */
function around(mx: number, my: number, half: number, deg: number): Pair {
  const r = deg * Math.PI / 180;
  return pair(mx - half * Math.cos(r), my - half * Math.sin(r), mx + half * Math.cos(r), my + half * Math.sin(r));
}

describe('gesture geometry', () => {
  it('measures midpoint, span and line angle', () => {
    expect(midpoint(START)).toEqual({ x: 150, y: 200 });
    expect(span(START)).toBe(100);
    expect(lineAngle(START)).toBe(0);
    expect(lineAngle(pair(0, 0, 0, 10))).toBe(90);
  });

  it('takes the short way round an angle', () => {
    expect(angleDiff(170, -170)).toBe(20);
    expect(angleDiff(-170, 170)).toBe(-20);
  });
});

describe('two-finger gestures', () => {
  it('does nothing inside the thresholds', () => {
    const g = new TwoFingerGesture(START);
    const d = g.update(pair(102, 203, 203, 204));
    expect(g.mode).toBe('pending');
    expect(d.zoom).toBe(1);
    expect(d.heading).toBe(0);
    expect(d.tilt).toBe(0);
    expect(d.pan).toEqual({ x: 0, y: 0 });
  });

  it('pinch only: zooms by the spread ratio, no heading or tilt', () => {
    const g = new TwoFingerGesture(START);
    g.update(around(150, 200, 60, 0));
    expect(g.mode).toBe('zoom');
    const d = g.update(around(150, 200, 90, 0));
    expect(d.zoom).toBeCloseTo(1.5, 5);
    expect(d.heading).toBe(0);
    expect(d.tilt).toBe(0);
    expect(d.pan.x).toBeCloseTo(0);
    expect(d.mid).toEqual({ x: 150, y: 200 });
  });

  it('pinching closed zooms out', () => {
    const g = new TwoFingerGesture(START);
    g.update(around(150, 200, 30, 0));
    expect(g.update(around(150, 200, 20, 0)).zoom).toBeCloseTo(2 / 3, 5);
  });

  it('twist only: turns the heading opposite to the fingers, no zoom', () => {
    const g = new TwoFingerGesture(START);
    g.update(around(150, 200, 50, 10));
    expect(g.twist).toBe(true);
    expect(g.pinch).toBe(false);
    const d = g.update(around(150, 200, 50, 30));
    expect(d.heading).toBeCloseTo(-20, 5);
    expect(d.zoom).toBe(1);
    expect(d.tilt).toBe(0);
    const back = g.update(around(150, 200, 50, 20));
    expect(back.heading).toBeCloseTo(10, 5);
  });

  it('combines pinch and twist', () => {
    const g = new TwoFingerGesture(START);
    g.update(around(150, 200, 50, 0));
    g.update(around(150, 200, 70, 12));
    expect(g.pinch).toBe(true);
    expect(g.twist).toBe(true);
    const d = g.update(around(150, 200, 105, 27));
    expect(d.zoom).toBeCloseTo(1.5, 5);
    expect(d.heading).toBeCloseTo(-15, 5);
  });

  it('ignores a twist while the fingers are too close to give an angle', () => {
    const g = new TwoFingerGesture(pair(100, 200, 120, 200));
    g.update(around(110, 200, 10, 45));
    expect(g.twist).toBe(false);
  });

  it('a parallel vertical drag tilts: up tilts toward level, down toward plan', () => {
    const g = new TwoFingerGesture(START);
    g.update(pair(100, 180, 200, 180));
    expect(g.mode).toBe('tilt');
    const up = g.update(pair(100, 130, 200, 130));
    expect(up.tilt).toBeCloseTo(50 * THRESHOLDS.tiltDegPerPx, 5);
    expect(up.zoom).toBe(1);
    expect(up.heading).toBe(0);
    expect(up.pan).toEqual({ x: 0, y: 0 });
    expect(g.update(pair(100, 160, 200, 160)).tilt).toBeCloseTo(-30 * THRESHOLDS.tiltDegPerPx, 5);
  });

  it('once tilting, a later spread or twist is ignored', () => {
    const g = new TwoFingerGesture(START);
    g.update(pair(100, 170, 200, 170));
    const d = g.update(pair(60, 150, 240, 140));
    expect(g.mode).toBe('tilt');
    expect(d.zoom).toBe(1);
    expect(d.heading).toBe(0);
  });

  it('once pinching, vertical drift never tilts', () => {
    const g = new TwoFingerGesture(START);
    g.update(around(150, 200, 70, 0));
    const d = g.update(around(150, 120, 70, 0));
    expect(g.mode).toBe('zoom');
    expect(d.tilt).toBe(0);
    expect(d.pan.y).toBe(-80);
  });

  it('fingers moving in opposite directions are not a tilt', () => {
    const g = new TwoFingerGesture(START);
    g.update(pair(100, 230, 200, 170));
    expect(g.mode).not.toBe('tilt');
  });

  it('pans with the midpoint during a pinch', () => {
    const g = new TwoFingerGesture(START);
    g.update(around(150, 200, 60, 0));
    const d = g.update(around(180, 215, 60, 0));
    expect(d.pan).toEqual({ x: 30, y: 15 });
    expect(d.prevMid).toEqual({ x: 150, y: 200 });
  });
});
