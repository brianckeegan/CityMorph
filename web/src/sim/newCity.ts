/** What the two plans that start from bare land (clean slate and growth) share: land, streets, corridors, stops and massing. */

import { type CellData, Domain, type Params, type StreetNetwork, type StreetPattern, type StreetStats, Zone, ZoneWhy } from '../types';
import { type CivicKept } from './civic';
import { exposureMaps, reservedShare } from './hazards';
import { clamp01 } from './math';
import { Heap, UNREACHABLE } from './network';
import { penalties } from './penalty';
import { FLOOR_H, PENALTY_LIMITS, STREET_SHARE, WALK_LIMIT, WALKABLE, ZONE_STANDARDS } from './standards';
import { buildNetwork, patternProfile, prevailingBearing, squareStats, terrainField, type TerrainField } from './streets';
import { isCityCell } from './today';

/** A path that steps cell to cell in eight directions is this much longer than the straight line, on average over all directions. */
const GRID_PATH = 1.055;

/** Distance between stops on a planned corridor (m). */
export const STOP_SPACING = 600;

/** A street pattern resolved for one run: its street shares by zone and walking detour. */
export interface StreetLayout {
  pattern: StreetPattern;
  /** Rotation in radians. */
  bearing: number;
  irregularity: number;
  /** Block size in hectares, and the superblock arterial spacing in meters. */
  blockHa: number;
  arterial: number;
  /** Smoothed ground for the terrain-following pattern. */
  terrain?: TerrainField;
  /** Street right-of-way share of each hectare, by zone. */
  shares: Record<number, number>;
  /** Walking distance over straight-line distance, as measured on the pattern (1.27 for the square grid). */
  detour: number;
}

const bearingCache = new WeakMap<object, number>();

/** The city's prevailing street bearing (radians), from its walking network; 0 when it has none. */
export function cityBearing(d: CellData): number {
  if (!d.walk) return 0;
  let b = bearingCache.get(d.walk);
  if (b === undefined) {
    b = prevailingBearing(d.walk.xy, d.walk.offsets, d.walk.targets);
    bearingCache.set(d.walk, b);
  }
  return b;
}

/**
 * Resolve the street pattern: street shares scale with the pattern's measured street length
 * per hectare (the square grid's own tables are used as they are), and walking detour is
 * the one measured on it.
 */
export function streetLayout(d: CellData, p: Params): StreetLayout {
  const { pattern, bearing, irregularity } = p.clean;
  const blockHa = Math.max(0.5, Math.min(2, p.clean.blockHa ?? 1)), arterial = Math.max(400, Math.min(800, p.clean.arterial ?? 600));
  if (pattern === 'square') return { pattern, bearing: 0, irregularity, blockHa: 1, arterial, shares: STREET_SHARE, detour: patternProfile('square').detour };
  const rad = bearing == null ? cityBearing(d) : (bearing * Math.PI) / 180;
  const prof = patternProfile(pattern, irregularity, blockHa);
  const shares: Record<number, number> = {};
  for (const z of [Zone.T3, Zone.T4, Zone.T5, Zone.T6])
    shares[z] = Math.min(0.45, STREET_SHARE[z] * (prof.density / (z === Zone.T3 ? 0.015 : 0.02)));
  const terrain = pattern === 'terrain' ? cachedTerrain(d) : undefined;
  return { pattern, bearing: rad, irregularity, blockHa, arterial, terrain, shares, detour: prof.detour };
}

const terrainCache = new WeakMap<object, TerrainField>();

/** The city's smoothed ground (cached per dataset), for terrain-following streets. */
function cachedTerrain(d: CellData): TerrainField {
  let t = terrainCache.get(d.fields.elev);
  if (!t) {
    t = terrainField(d.fields.elev, d.manifest.nx, d.manifest.ny, d.manifest.cellSize);
    terrainCache.set(d.fields.elev, t);
  }
  return t;
}

/**
 * When the planned city cannot house everyone, intensity is raised in steps: first at
 * centers and along transit (T4-T6), then at the suburban edge (T3). Every step stays
 * within each zone's built form (stories x coverage) and the height limit.
 */
export const BOOSTS: { hi: number; lo: number }[] = [
  { hi: 1, lo: 1 }, { hi: 1.25, lo: 1 }, { hi: 1.5, lo: 1 }, { hi: 2, lo: 1 }, { hi: 2.5, lo: 1 },
  { hi: 3, lo: 1 }, { hi: 3, lo: 1.5 }, { hi: 3, lo: 2 },
];

/** Share of a cell in the regulatory floodway above which a new city leaves it natural. Stricter than a repair plan's
 *  `NATURAL_FLOODWAY_SHARE`: a new city need not work around buildings that are already there. */
export const NEW_CITY_FLOODWAY_SHARE = 0.1;

/** Least share of a cell that can be built on for a center to sit there, in a new city. */
export const CENTER_LAND = 0.3;

/**
 * Steps 1-2 for a plan that starts from bare land (clean slate, growth): the penalty, view
 * caps, what nature keeps (domain Preserve) and each cell's buildable share. A new city has
 * no reason to build on marginal land: anything 60% penalized or more becomes greenway or
 * natural land, and so (by default) does any cell touching the floodway and every prominence. Land wholly exposed to wildfire or a
 * nuisance is left out whatever the weight of that protection, unless it is switched off (0).
 */
export function landform(d: CellData, p: Params) {
  const f = d.fields;
  const n = d.n;
  const penalty = new Float32Array(n);
  const viewStories = new Float32Array(n);
  const zoned = new Float32Array(n);
  penalties(d, p, penalty, viewStories, zoned);
  const domain = new Uint8Array(n);
  const naturalLand = (i: number) => (p.natural.floodway && f.flood_fw[i] > NEW_CITY_FLOODWAY_SHARE) ||
    (p.natural.prominence && f.tpi[i] > p.penalties.hilltop.buffer);
  const ex = exposureMaps(d, p), whole = 1 - 1e-6;
  const exposed = (i: number) => (p.penalties.fire.weight > 0 && ex.fireBuffered[i] >= whole) || (p.penalties.nuisance.weight > 0 && ex.nuisance[i] >= whole);
  const land = new Float32Array(n); // buildable share of each cell
  const why = new Uint8Array(n); // what keeps a cell out of the city (`ZoneWhy`)
  const passable = new Uint8Array(n); // walkable for routing (incl. greenway trails)
  for (let i = 0; i < n; i++) {
    if (!isCityCell(f.city[i])) continue;
    const wet = clamp01(f.water[i]);
    why[i] = wet > 0.6 ? ZoneWhy.Water : naturalLand(i) ? ZoneWhy.Natural : penalty[i] >= PENALTY_LIMITS.reserve ? ZoneWhy.Penalty : exposed(i) ? ZoneWhy.Hazard : ZoneWhy.None;
    if (why[i]) domain[i] = Domain.Preserve;
    else {
      domain[i] = Domain.Vacant;
      // School grounds and kept hospitals and emergency stations stay as civic space: no new city on them.
      land[i] = f.city[i] * (1 - wet) * (1 - penalty[i]) * (1 - reservedShare(f, i, p));
    }
    passable[i] = isPassable(f, i) ? 1 : 0;
  }
  return { penalty, zoned, viewStories, domain, land, passable, naturalLand, why };
}

/** Stops along corridors about every STOP_SPACING, and each cell's walk to the nearest. */
export function corridorStops(d: CellData, corridors: number[], detour: number): { stops: number[]; dStop: Float32Array } {
  const stops: number[] = [];
  for (let s = 0; s < corridors.length; s += 4) {
    const [x1, y1, x2, y2] = corridors.slice(s, s + 4);
    const L = Math.hypot(x2 - x1, y2 - y1);
    const m = Math.max(1, Math.round(L / STOP_SPACING));
    for (let t = 0; t <= m; t++) stops.push(x1 + ((x2 - x1) * t) / m, y1 + ((y2 - y1) * t) / m);
  }
  return { stops, dStop: stopDistances(d, stops, undefined, detour) };
}

/** Each city cell's walk to the nearest of `stops` (flat x, y), never more than `base` where given. */
export function stopDistances(d: CellData, stops: number[], base: Float32Array | undefined, detour: number): Float32Array {
  const { nx, cellSize } = d.manifest;
  const dStop = base ? Float32Array.from(base) : new Float32Array(d.n).fill(1e9);
  for (let i = 0; i < d.n; i++) {
    if (!d.fields.city[i]) continue;
    const x = ((i % nx) + 0.5) * cellSize, y = (Math.floor(i / nx) + 0.5) * cellSize;
    for (let s = 0; s < stops.length; s += 2) dStop[i] = Math.min(dStop[i], Math.hypot(x - stops[s], y - stops[s + 1]) * detour);
  }
  return dStop;
}

/** Heights from floor area and a connected street grid over the built cells (100 m blocks
 *  in T4-T6, 200 x 100 m in T3). `stories` holds each cell's cap and is updated. */
export function massing(
  d: CellData, zone: Uint8Array, land: Float32Array, newFloor: Float32Array, stories: Uint8Array,
  layout: StreetLayout,
): { height: Float32Array; streets: Uint8Array; network?: StreetNetwork; streetStats: StreetStats } {
  const { nx, ny, cellSize } = d.manifest;
  const cellArea = cellSize * cellSize;
  const built = (i: number) => newFloor[i] > 0;
  const square = layout.pattern === 'square';
  const height = new Float32Array(d.n);
  const streets = new Uint8Array(d.n);
  for (let i = 0; i < d.n; i++) {
    if (!built(i)) continue;
    const z = zone[i];
    const std = ZONE_STANDARDS[z];
    const footprint = std.coverage * cellArea * land[i] * (1 - layout.shares[z]);
    stories[i] = Math.max(1, Math.min(stories[i], Math.ceil(newFloor[i] / Math.max(footprint, 1))));
    height[i] = stories[i] * FLOOR_H;
    if (!square) continue; // the network's own geometry replaces the cell-edge bits
    const col = i % nx, row = (i / nx) | 0;
    let e = 1; // south edge
    if (z >= Zone.T4 || col % 2 === 0) e |= 2; // west edge
    if (col + 1 >= nx || !built(i + 1)) e |= 4; // close the east edge of the built area
    if (row + 1 >= ny || !built(i + nx)) e |= 8; // and the north edge
    streets[i] = e;
  }
  // The street share on this city's own network: street length for the land it serves, at the planning tables' scale.
  const measured = (density: number) => Math.min(0.45, STREET_SHARE[Zone.T4] * (density / 0.02));
  if (square) {
    const sq = squareStats(streets, nx, ny, cellSize, built);
    return { height, streets, streetStats: { ...sq.stats, streetShare: STREET_SHARE[Zone.T4], cityStreetShare: measured(sq.density) } };
  }
  const { network, stats, density } = buildNetwork(layout.pattern, layout.bearing, layout.irregularity, nx, ny, cellSize, built,
    { blockHa: layout.blockHa, arterial: layout.arterial, terrain: layout.terrain });
  stats.streetShare = layout.shares[Zone.T4];
  stats.cityStreetShare = measured(density);
  return { height, streets, network, streetStats: stats };
}

export function xyOf(cell: number, nx: number, size: number): [number, number] {
  return [((cell % nx) + 0.5) * size, (Math.floor(cell / nx) + 0.5) * size];
}




/** Walkable for routing in a city laid out anew (including greenway trails): inside the limits, dry and not too steep. */
export const isPassable = (f: CellData['fields'], i: number): boolean =>
  isCityCell(f.city[i]) && clamp01(f.water[i]) < WALKABLE.water && f.slope[i] < WALKABLE.slope;

/** Walking meters over passable cells (8-neighbor grid with a street-grid detour factor), from one cell or the nearest of several. */
export function gridDistances(
  passable: Uint8Array, nx: number, ny: number, size: number, src: number | readonly number[], row: Uint16Array, dist: Float32Array,
  detour: number, reach = WALK_LIMIT,
): void {
  dist.fill(Infinity);
  row.fill(UNREACHABLE);
  const factor = Math.max(1, detour / GRID_PATH);
  const heap = new Heap();
  for (const s of typeof src === 'number' ? [src] : src) {
    dist[s] = 0;
    heap.push(s, 0);
  }
  const steps = [[1, 0, 1], [-1, 0, 1], [0, 1, 1], [0, -1, 1], [1, 1, Math.SQRT2], [1, -1, Math.SQRT2], [-1, 1, Math.SQRT2], [-1, -1, Math.SQRT2]];
  while (heap.size) {
    const [u, du] = heap.pop();
    if (du > dist[u]) continue;
    row[u] = Math.round(du);
    const x = u % nx, y = (u / nx) | 0;
    for (const [dx, dy, w] of steps) {
      const xx = x + dx, yy = y + dy;
      if (xx < 0 || yy < 0 || xx >= nx || yy >= ny) continue;
      const v = yy * nx + xx;
      if (!passable[v]) continue;
      // Work in float32, like `dist`: a float64 key that rounds on storage would look
      // stale when popped (du > dist[u]) and the cell would never be settled.
      const dv = Math.fround(du + w * size * factor);
      if (dv < dist[v] && dv <= reach) {
        dist[v] = dv;
        heap.push(v, dv);
      }
    }
  }
}

/**
 * Corridors between hubs: a minimum spanning tree plus, for each hub, a link to its
 * nearest hub not already connected when that is under 3.5 km (so lines form loops).
 */
export function transitNetwork(pts: [number, number][]): number[] {
  const m = pts.length;
  if (m < 2) return [];
  const dd = (a: number, b: number) => Math.hypot(pts[a][0] - pts[b][0], pts[a][1] - pts[b][1]);
  const edges = new Set<string>();
  const inTree = new Array(m).fill(false);
  inTree[0] = true;
  for (let added = 1; added < m; added++) {
    let ba = -1, bb = -1, bd = Infinity;
    for (let a = 0; a < m; a++) if (inTree[a]) for (let b = 0; b < m; b++) if (!inTree[b] && dd(a, b) < bd) { bd = dd(a, b); ba = a; bb = b; }
    inTree[bb] = true;
    edges.add(`${Math.min(ba, bb)}-${Math.max(ba, bb)}`);
  }
  for (let a = 0; a < m; a++) {
    let nb = -1, nd = Infinity;
    for (let b = 0; b < m; b++) if (b !== a && !edges.has(`${Math.min(a, b)}-${Math.max(a, b)}`) && dd(a, b) < nd) { nd = dd(a, b); nb = b; }
    if (nb >= 0 && nd < 3500) edges.add(`${Math.min(a, nb)}-${Math.max(a, nb)}`);
  }
  const out: number[] = [];
  for (const e of edges) {
    const [a, b] = e.split('-').map(Number);
    out.push(pts[a][0], pts[a][1], pts[b][0], pts[b][1]);
  }
  return out;
}

/** Per-cell residents with those kept on civic land added (the same array when none are). */
export function withKept(residents: Float32Array, kept: CivicKept | null): Float32Array {
  if (!kept) return residents;
  const out = new Float32Array(residents.length);
  for (let i = 0; i < out.length; i++) out[i] = residents[i] + kept.pop[i];
  return out;
}

/** The middle of the buildable land, in cells. */
export function landCenter(land: Float32Array, nx: number, ny: number): [number, number] {
  let sx = 0, sy = 0, sw = 0;
  for (let i = 0; i < land.length; i++)
    if (land[i] > 0) {
      sx += ((i % nx) + 0.5) * land[i];
      sy += (Math.floor(i / nx) + 0.5) * land[i];
      sw += land[i];
    }
  return sw ? [sx / sw, sy / sw] : [nx / 2, ny / 2];
}

/** Floor area and height with the buildings that stay on civic land: the new city's own, plus today's. */
export function standing(d: CellData, newFloor: Float32Array, height: Float32Array, kept: CivicKept | null): { totalFloor: Float32Array; height: Float32Array } {
  if (!kept) return { totalFloor: newFloor, height };
  const f = d.fields, share = kept.share;
  return {
    totalFloor: newFloor.map((v, i) => v + share[i] * (f.floor_res[i] + f.floor_nonres[i])),
    height: height.map((v, i) => (share[i] > 0 ? Math.max(v, f.bldg_h[i]) : v)),
  };
}

/**
 * How many people a new city holds. `placed` and `today` leave out residents on kept civic land (`kept`), and `today` + `growth` is
 * the goal (none in a build-out; `growth` below 0 is a smaller city). When the land cannot even hold today's residents, no new ones
 * are placed and the shortfall is the growth target: those left out are `displaced` (#100).
 */
export const populationFit = (placed: number, today: number, kept: number, growth: number, buildout = false) => {
  const goal = buildout ? 0 : growth, stay = today + Math.min(0, goal);
  return {
    placedResidents: Math.max(stay, placed) - today, shortfall: Math.max(0, today + Math.max(0, goal) - Math.max(placed, today)),
    displaced: Math.max(0, stay - placed), todayResidents: today + kept,
  };
};

/** The result fields of a plan nobody moves in: it is laid out on bare land. */
export const noMoves = (n: number) => ({
  retreatedResidents: 0, lostResidents: new Float32Array(n), lostFloor: new Float32Array(n),
  consolidatedResidents: 0, consolidatedPop: new Float32Array(n), consolidatedOpenHa: 0,
  retreat: { flood: 0, fire: 0, nuisance: 0, openHa: 0 },
});
