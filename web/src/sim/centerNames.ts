/**
 * Center naming and siting hygiene shared by every plan: no two centers share a name, and an
 * activity cluster is only a candidate if it lies inside the city and is not a near-duplicate
 * of a stronger one.
 */

import type { CellData, ChosenCenter } from '../types';

/** Share of a cell inside the city boundary above which it counts as city (see calibrate.ts). */
export const CITY_SHARE = 0.5;
/** Activity clusters closer than this (m) are one center. */
export const MERGE_DIST = 400;
/** How far (m) to look for a distinct cross street. */
const CROSS_RADIUS = 450;

const ABBREV: Record<string, string> = {
  junior: 'jr', senior: 'sr', saint: 'st', street: 'st', avenue: 'ave', boulevard: 'blvd', road: 'rd',
  drive: 'dr', lane: 'ln', court: 'ct', place: 'pl', circle: 'cir', parkway: 'pkwy', highway: 'hwy',
  terrace: 'ter', square: 'sq', north: 'n', south: 's', east: 'e', west: 'w',
};

/** A street name reduced for comparison: "Martin Luther King Junior Boulevard" and
 *  "Martin Luther King Jr. Blvd" share one key. */
export function streetKey(name: string): string {
  return name.toLowerCase().replace(/[.,']/g, '').split(/\s+/).filter(Boolean).map((w) => ABBREV[w] ?? w).join(' ');
}

/** Same street, allowing for a trailing qualifier ("Alewife Brook Pkwy" and "Alewife Brook
 *  Parkway Path"). */
function sameStreet(a: string, b: string): boolean {
  const ka = streetKey(a), kb = streetKey(b);
  return ka === kb || kb.startsWith(`${ka} `) || ka.startsWith(`${kb} `);
}

/** "Baseline Rd (2)" -> "Baseline Rd": the pipeline's duplicate suffix carries no meaning; and a
 *  cross street that is the same street again ("Concord Ave & Concord Ave") is dropped. */
export function baseName(name: string): string {
  const parts = name.replace(/\s*\(\d+\)$/, '').trim().split(' & ');
  return parts.filter((p, k) => !parts.slice(0, k).some((q) => sameStreet(p, q))).join(' & ');
}

/** True when (x, y) falls in a cell that is mostly inside the city boundary. */
export function insideCity(d: CellData, x: number, y: number): boolean {
  const { cellSize, nx, ny } = d.manifest;
  const col = Math.floor(x / cellSize), row = Math.floor(y / cellSize);
  if (col < 0 || row < 0 || col >= nx || row >= ny) return false;
  return d.fields.city[row * nx + col] > CITY_SHARE;
}

/** Street names (nearest first) within `radius` of a point, from the per-cell street ids. */
function nearbyStreets(d: CellData, x: number, y: number, radius: number): string[] {
  const { cellSize, nx, ny, streetNames } = d.manifest;
  const street = d.fields.street;
  if (!streetNames || !street) return [];
  const c0 = Math.floor(x / cellSize), r0 = Math.floor(y / cellSize);
  const reach = Math.ceil(radius / cellSize);
  const best = new Map<number, number>();
  for (let r = r0 - reach; r <= r0 + reach; r++)
    for (let c = c0 - reach; c <= c0 + reach; c++) {
      if (c < 0 || r < 0 || c >= nx || r >= ny) continue;
      const id = street[r * nx + c];
      if (id < 0 || !streetNames[id]) continue;
      const dist = Math.hypot((c + 0.5) * cellSize - x, (r + 0.5) * cellSize - y);
      if (dist > radius) continue;
      if (dist < (best.get(id) ?? Infinity)) best.set(id, dist);
    }
  return [...best.entries()].sort((a, b) => a[1] - b[1]).map(([id]) => streetNames[id]);
}

const COMPASS = ['east', 'northeast', 'north', 'northwest', 'west', 'southwest', 'south', 'southeast'];

/**
 * Make every name distinct, preferably with meaning: first by adding the nearest cross street
 * that is not already in the name, then by the compass side of the group of namesakes, and
 * only last by a number. The first (strongest) center keeps the plain name. Mutates and returns.
 */
export function distinctNames<T extends { name: string; x: number; y: number }>(centers: T[], d: CellData): T[] {
  for (const c of centers) c.name = baseName(c.name);
  // Namesakes share a street key, so spelling variants of one street count as one name.
  const groups = new Map<string, T[]>();
  for (const c of centers) { const k = streetKey(c.name); groups.set(k, [...(groups.get(k) ?? []), c]); }
  const taken = new Set(centers.map((c) => c.name));
  for (const group of groups.values()) {
    if (group.length < 2) continue;
    const base = group[0].name;
    const parts = base.split(' & ');
    const gx = group.reduce((s, c) => s + c.x, 0) / group.length;
    const gy = group.reduce((s, c) => s + c.y, 0) / group.length;
    group.slice(1).forEach((c, k) => {
      const cross = nearbyStreets(d, c.x, c.y, CROSS_RADIUS).find((s) => !parts.some((q) => sameStreet(s, q)));
      let name = cross ? `${base} & ${cross}` : '';
      if (!name || taken.has(name)) {
        const ang = Math.atan2(c.y - gy, c.x - gx);
        const side = COMPASS[(Math.round(ang / (Math.PI / 4)) + 8) % 8];
        name = `${side[0].toUpperCase()}${side.slice(1)} ${base}`;
      }
      if (taken.has(name)) name = `${base} ${k + 2}`;
      taken.add(name);
      c.name = name;
    });
  }
  return centers;
}

/** Activity clusters (by manifest index) that may become centers: inside the city, and not within
 *  MERGE_DIST of a stronger one. */
export function eligibleClusters(d: CellData): Set<number> {
  const ok = new Set<number>();
  const order = d.manifest.centers.map((_, k) => k).sort((a, b) => d.manifest.centers[b].activity - d.manifest.centers[a].activity);
  const kept: number[] = [];
  for (const k of order) {
    const c = d.manifest.centers[k];
    if (!insideCity(d, c.x, c.y)) continue;
    if (kept.some((j) => Math.hypot(d.manifest.centers[j].x - c.x, d.manifest.centers[j].y - c.y) < MERGE_DIST)) continue;
    kept.push(k);
    ok.add(k);
  }
  return ok;
}

export type NamedCenter = Pick<ChosenCenter, 'name' | 'x' | 'y'>;
