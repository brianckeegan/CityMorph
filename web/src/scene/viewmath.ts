/**
 * Pure camera math for the map-view controls. Scene axes: X east, Y up, Z south (north is -Z).
 * Bearing is the compass direction the view faces, in degrees clockwise from north (0 = north-up).
 * Tilt is the angle of the line of sight from straight down, in degrees (0 = plan view).
 */

export const MIN_TILT = 0;
export const MAX_TILT = 80;
export const MIN_EXAGGERATION = 1;
export const MAX_EXAGGERATION = 5;

const DEG = Math.PI / 180;

export interface Vec3 { x: number; y: number; z: number }
export interface View { bearing: number; tilt: number; distance: number }

/** Wrap an angle into [0, 360). */
export function wrapBearing(deg: number): number {
  return ((deg % 360) + 360) % 360;
}

/** Signed shortest turn from one bearing to another, in (-180, 180]. */
export function bearingDelta(from: number, to: number): number {
  const d = wrapBearing(to - from);
  return d > 180 ? d - 360 : d;
}

export function clampTilt(deg: number): number {
  return Math.min(MAX_TILT, Math.max(MIN_TILT, deg));
}

export function clampExaggeration(v: number): number {
  return Math.min(MAX_EXAGGERATION, Math.max(MIN_EXAGGERATION, v));
}

/** Bearing of a camera sitting at `offset` from its target (the camera looks back toward the target). */
export function bearingFromOffset(offset: Vec3): number {
  return wrapBearing(Math.atan2(-offset.x, offset.z) / DEG);
}

/** Bearing from the camera's screen-up vector: still defined in plan view, where the offset has no horizontal part. */
export function bearingFromUp(up: Vec3): number {
  return wrapBearing(Math.atan2(up.x, -up.z) / DEG);
}

/** Tilt from straight down for a camera at `offset` from its target. */
export function tiltFromOffset(offset: Vec3): number {
  const d = Math.hypot(offset.x, offset.y, offset.z);
  return d === 0 ? 0 : Math.acos(Math.min(1, Math.max(-1, offset.y / d))) / DEG;
}

/** Camera offset from its target for a view. Zero tilt is nudged off the pole so the camera keeps an up direction. */
export function offsetForView(v: View): Vec3 {
  const tilt = Math.max(clampTilt(v.tilt), 0.05) * DEG;
  const b = v.bearing * DEG;
  const r = v.distance * Math.sin(tilt);
  return { x: -r * Math.sin(b), y: v.distance * Math.cos(tilt), z: r * Math.cos(b) };
}

/** Ease in and out; t in [0, 1]. */
export function ease(t: number): number {
  const c = Math.min(1, Math.max(0, t));
  return c * c * (3 - 2 * c);
}

/** Format a bearing for the compass: "0\u00b0 N", "45\u00b0 NE". */
export function bearingLabel(deg: number): string {
  const names = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
  const b = wrapBearing(deg);
  return `${Math.round(b) % 360}\u00b0 ${names[Math.round(b / 45) % 8]}`;
}
