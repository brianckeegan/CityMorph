/**
 * Terrain-derived flood screening where FEMA has not mapped: the in-browser twin of
 * pipeline/civicmorph_pipeline/hydro.py (`hand` and `flood_estimate`). Height above the nearest
 * OSM river or stream, by straight distance; low ground close to a stream is the estimated
 * floodplain, only where FEMA is unmapped and never over open water.
 */
import { type Grid, nearest } from './raster';

/** hydro.HAND_FLOOD_M: estimated floodplain lies within this height above the nearest stream ... */
export const HAND_FLOOD_M = 2.5;
/** hydro.HAND_REACH_M: ... and within this distance of it. */
export const HAND_REACH_M = 300;
/** hydro.HAND_CAP_M: HAND is stored capped here. */
export const HAND_CAP_M = 60;

/** Port of hydro.hand: height above nearest drainage (m) and the distance to it (m), every pixel. */
export function hand(dem: ArrayLike<number>, drainage: Uint8Array, g: Grid, reach = HAND_REACH_M): { hand: Float32Array; dist: Float32Array } {
  const out = new Float32Array(g.size), dist = new Float32Array(g.size);
  const near = nearest(g, drainage);
  if (!near) return { hand: out.fill(HAND_CAP_M), dist: dist.fill(1e5) };
  const { w, h } = g;
  // The channel bed is the lowest ground in a 3x3 window of the stream pixel (edges clamp, as
  // scipy's minimum_filter reflects).
  const bed = (i: number): number => {
    const r = Math.floor(i / w), c = i - r * w;
    let lo = Infinity;
    for (let dr = -1; dr <= 1; dr++)
      for (let dc = -1; dc <= 1; dc++) {
        const v = dem[Math.min(h - 1, Math.max(0, r + dr)) * w + Math.min(w - 1, Math.max(0, c + dc))];
        if (v < lo) lo = v;
      }
    return lo;
  };
  const bedAt = new Map<number, number>();
  for (let i = 0; i < out.length; i++) {
    dist[i] = near.dist[i];
    if (near.dist[i] <= reach) {
      const s = near.idx[i];
      let b = bedAt.get(s);
      if (b === undefined) { b = bed(s); bedAt.set(s, b); }
      out[i] = Math.min(HAND_CAP_M, Math.max(-HAND_CAP_M, dem[i] - b));
    } else out[i] = HAND_CAP_M;
  }
  return { hand: out, dist };
}

/** Port of hydro.flood_estimate: HAND and the estimated floodplain mask (low ground near a stream,
 * only where `unmapped` and not over `water`). */
export function floodEstimate(
  dem: ArrayLike<number>, drainage: Uint8Array, g: Grid, unmapped: Uint8Array, water?: Uint8Array,
  threshold = HAND_FLOOD_M, reach = HAND_REACH_M,
): { hand: Float32Array; est: Uint8Array } {
  const { hand: h, dist } = hand(dem, drainage, g, reach);
  const est = new Uint8Array(g.size);
  for (let i = 0; i < est.length; i++)
    est[i] = h[i] <= threshold && dist[i] <= reach && unmapped[i] && !(water && water[i]) ? 1 : 0;
  return { hand: h, est };
}
