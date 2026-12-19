/**
 * Pure two-finger gesture math for the map: two touch tracks in, zoom, heading, tilt and pan out.
 * No DOM or three.js. Screen coordinates are CSS pixels, y down.
 *
 * A gesture decides what it is once the fingers have moved a little, and then keeps to it:
 * - pinch (fingers spread or close) and twist (fingers turn around each other) lock independently and
 *   may combine, as in common map apps; either one also lets the midpoint pan the map;
 * - tilt (both fingers move up or down together) locks only while neither pinch nor twist has, and once
 *   it has, pinch and twist are ignored, so a vertical drag never zooms or turns the view.
 */

export interface Pt { x: number; y: number }
export type Pair = readonly [Pt, Pt];

/** Movement needed before each part of a gesture starts, and how tilt maps to pixels. */
export const THRESHOLDS = {
  /** Change in finger spacing before a pinch starts (px). */
  pinchPx: 10,
  /** Turn of the line between the fingers before a twist starts (degrees). */
  twistDeg: 6,
  /** Fingers closer than this give no reliable angle, so no twist (px). */
  minSpanForTwist: 40,
  /** Each finger's vertical travel before a tilt starts (px). */
  tiltPx: 10,
  /** Degrees of tilt per pixel of vertical drag. */
  tiltDegPerPx: 0.3,
} as const;

export type GestureMode = 'pending' | 'zoom' | 'tilt';

export interface GestureDelta {
  /** Factor to scale the view by since the last update: above 1 zooms in, below 1 out. */
  zoom: number;
  /** Change in compass heading (degrees, clockwise positive). Fingers turning clockwise turn the heading counterclockwise. */
  heading: number;
  /** Change in tilt from straight down (degrees): dragging up tilts toward level. */
  tilt: number;
  /** Midpoint movement since the last update (px), for panning. Zero in a tilt gesture. */
  pan: Pt;
  /** Midpoint of the fingers now (px): where the zoom and rotation are anchored. */
  mid: Pt;
  /** Midpoint at the previous update. */
  prevMid: Pt;
}

export function midpoint(p: Pair): Pt {
  return { x: (p[0].x + p[1].x) / 2, y: (p[0].y + p[1].y) / 2 };
}

export function span(p: Pair): number {
  return Math.hypot(p[1].x - p[0].x, p[1].y - p[0].y);
}

/** Angle of the line from the first finger to the second, in degrees (screen clockwise positive, as y is down). */
export function lineAngle(p: Pair): number {
  return Math.atan2(p[1].y - p[0].y, p[1].x - p[0].x) * 180 / Math.PI;
}

/** Signed shortest difference between two angles, in (-180, 180]. */
export function angleDiff(from: number, to: number): number {
  const d = (((to - from) % 360) + 360) % 360;
  return d > 180 ? d - 360 : d;
}

export class TwoFingerGesture {
  private prev: Pair;
  private readonly start: Pair;
  private pinching = false;
  private twisting = false;
  private tilting = false;

  constructor(start: Pair) {
    this.start = start;
    this.prev = start;
  }

  get mode(): GestureMode {
    return this.tilting ? 'tilt' : this.pinching || this.twisting ? 'zoom' : 'pending';
  }

  get pinch(): boolean { return this.pinching; }
  get twist(): boolean { return this.twisting; }

  /** Feed the fingers' current positions; returns the change since the previous call. */
  update(cur: Pair): GestureDelta {
    const T = THRESHOLDS;
    const prevMid = midpoint(this.prev);
    const mid = midpoint(cur);
    const out: GestureDelta = { zoom: 1, heading: 0, tilt: 0, pan: { x: 0, y: 0 }, mid, prevMid };

    if (!this.tilting) {
      if (!this.pinching && Math.abs(span(cur) - span(this.start)) >= T.pinchPx) this.pinching = true;
      if (!this.twisting && span(this.start) >= T.minSpanForTwist && span(cur) >= T.minSpanForTwist
        && Math.abs(angleDiff(lineAngle(this.start), lineAngle(cur))) >= T.twistDeg) this.twisting = true;
    }
    if (!this.pinching && !this.twisting && !this.tilting) {
      const dyA = cur[0].y - this.start[0].y;
      const dyB = cur[1].y - this.start[1].y;
      if (Math.sign(dyA) === Math.sign(dyB) && Math.min(Math.abs(dyA), Math.abs(dyB)) >= T.tiltPx) this.tilting = true;
    }

    if (this.tilting) {
      out.tilt = -(mid.y - prevMid.y) * T.tiltDegPerPx;
    } else {
      if (this.pinching) {
        const a = span(this.prev);
        const b = span(cur);
        if (a > 0 && b > 0) out.zoom = b / a;
      }
      if (this.twisting && span(this.prev) >= T.minSpanForTwist && span(cur) >= T.minSpanForTwist) {
        out.heading = -angleDiff(lineAngle(this.prev), lineAngle(cur));
      }
      if (this.pinching || this.twisting) out.pan = { x: mid.x - prevMid.x, y: mid.y - prevMid.y };
    }
    this.prev = cur;
    return out;
  }
}
