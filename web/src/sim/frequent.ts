import type { FrequentRoute, FrequentTransit } from '../types';

/** A 5-minute walk (m): the reach of frequent service, measured on the street network by the bundle's `d_freq`. */
export const FREQUENT_REACH = 400;

/** "Every 10 min", or "Every 10 min (5 min in the AM peak)" when the peak is busier by a minute or more. */
export function headwayLabel(r: Pick<FrequentRoute, 'midday' | 'am'>): string {
  const m = Math.round(r.midday);
  const base = `Every ${m} min`;
  return r.am !== null && Math.round(r.am) < m ? `${base} (${Math.round(r.am)} in the AM peak)` : base;
}

/** The route's name for a label: "SKIP: SKIP Broadway", or whichever of the two names it has. */
export function routeName(r: Pick<FrequentRoute, 'short' | 'long' | 'id'>): string {
  const s = r.short.trim(), l = r.long.trim();
  if (s && l && s !== l) return `${s}: ${l}`;
  return s || l || r.id;
}

function segDistance(px: number, py: number, ax: number, ay: number, bx: number, by: number): number {
  const dx = bx - ax, dy = by - ay;
  const len2 = dx * dx + dy * dy;
  const t = len2 > 0 ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / len2)) : 0;
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
}

/** The frequent routes within `within` meters of (x, y) in local meters, nearest first, each once. */
export function routesNear(f: FrequentTransit, x: number, y: number, within: number): { route: FrequentRoute; distance: number }[] {
  const out: { route: FrequentRoute; distance: number }[] = [];
  for (const route of f.routes) {
    let best = Infinity;
    for (const line of route.lines)
      for (let k = 1; k < line.length; k++) best = Math.min(best, segDistance(x, y, line[k - 1][0], line[k - 1][1], line[k][0], line[k][1]));
    if (best <= within) out.push({ route, distance: best });
  }
  return out.sort((a, b) => a.distance - b.distance);
}
