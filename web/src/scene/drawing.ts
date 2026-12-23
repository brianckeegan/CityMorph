/**
 * What the zoomed-in view builds: from a plan's floor area per 100 m cell to buildings on blocks (no WebGL). A drawing
 * and nothing more: no homes, jobs or floor area read it.
 */
import type { CityBundle } from '../data/load';
import { CI_THRESHOLD, civicShare } from '../sim/civic';
import { viewStoriesOf } from '../sim/penalty';
import { FLOOR_H, PENALTY_LIMITS, ZONE_STANDARDS } from '../sim/standards';
import { Domain, Sector, type CellData, type Params, type SimResult } from '../types';
import type { Footprints } from './footprints';
import { classifyUse, nativeForm, type NativeForm, type Use } from './landUse';
import { CLEAR, edgeInsets, gridBlockRings, HALF_ROW, placeMassings, pointInRing, RoadIndex, type BlockInput, type Rect } from './placement';
import { CIVIC_KEEP, DISTRICT_CELLS, planSites, siteScore, type Site } from './redevelop';

/** A block larger than this (m2) is cut as if new local streets ran through it, so buildings can stand where the plan puts them. */
export const MAX_BLOCK = 16_000;
/** On land that is only partly civic, a footprint smaller than this (m2) is taken for a house or shop, not the school or clinic. */
const SMALL_BUILDING = 400;
/** Sample points per side of a cell, to share its floor area among the blocks it overlaps. */
const SAMPLES = 5;

/** The neighborhood a cell is in: floor area moves between blocks inside one first. */
const districtOf = (cell: number, nx: number): number => Math.floor(Math.floor(cell / nx) / DISTRICT_CELLS) * 4096 + Math.floor((cell % nx) / DISTRICT_CELLS);

/** A block, or the part of a large one between two new streets. */
export interface Piece { ring: number[]; inset: number[]; area: number }

function ringArea(ring: number[]): number {
  let a = 0;
  for (let v = 0; v + 3 < ring.length; v += 2) a += ring[v] * ring[v + 3] - ring[v + 2] * ring[v + 1];
  return Math.abs(a) / 2;
}

/** The part of a ring where `x nx + y ny <= c`; the cut becomes an edge on the centerline of a new local street. */
function half(p: { ring: number[]; inset: number[] }, nx: number, ny: number, c: number): { ring: number[]; inset: number[] } {
  const ring: number[] = [], inset: number[] = [];
  const m = p.ring.length / 2 - 1;
  for (let v = 0; v < m; v++) {
    const ax = p.ring[v * 2], ay = p.ring[v * 2 + 1], bx = p.ring[v * 2 + 2], by = p.ring[v * 2 + 3];
    const da = ax * nx + ay * ny - c, db = bx * nx + by * ny - c;
    if (da <= 0) { ring.push(ax, ay); inset.push(p.inset[v]); }
    if (da <= 0 !== db <= 0) {
      const t = da / (da - db);
      ring.push(ax + (bx - ax) * t, ay + (by - ay) * t);
      inset.push(da <= 0 ? HALF_ROW.local : p.inset[v]);
    }
  }
  if (ring.length >= 6) ring.push(ring[0], ring[1]);
  return { ring, inset };
}

/** Cut a block across its longer side until every part is at most `MAX_BLOCK`. */
export function cutBlock(ring: number[], inset: ArrayLike<number>): Piece[] {
  const m = ring.length / 2 - 1;
  let ux = 1, uy = 0, longest = 0;
  for (let v = 0; v < m; v++) {
    const dx = ring[v * 2 + 2] - ring[v * 2], dy = ring[v * 2 + 3] - ring[v * 2 + 1], L = Math.hypot(dx, dy);
    if (L > longest) { longest = L; ux = dx / L; uy = dy / L; }
  }
  const out: Piece[] = [];
  const cut = (p: { ring: number[]; inset: number[] }) => {
    if (p.ring.length < 8) return;
    const area = ringArea(p.ring);
    let u0 = Infinity, u1 = -Infinity, n0 = Infinity, n1 = -Infinity;
    for (let v = 0; v < p.ring.length; v += 2) {
      const u = p.ring[v] * ux + p.ring[v + 1] * uy, n = -p.ring[v] * uy + p.ring[v + 1] * ux;
      u0 = Math.min(u0, u); u1 = Math.max(u1, u); n0 = Math.min(n0, n); n1 = Math.max(n1, n);
    }
    if (area <= MAX_BLOCK || Math.max(u1 - u0, n1 - n0) < 100) { if (area > 1) out.push({ ...p, area }); return; }
    const [nx, ny, c] = u1 - u0 >= n1 - n0 ? [ux, uy, (u0 + u1) / 2] : [-uy, ux, (n0 + n1) / 2];
    cut(half(p, nx, ny, c));
    cut(half(p, -nx, -ny, -c));
  };
  cut({ ring, inset: Array.from(inset) });
  return out;
}

interface Cand { ring: number[]; inset: ArrayLike<number>; id: number; cell: number; area: number; floor: number; use: Use; form: NativeForm; zone: number }

export interface Drawing {
  rects: Rect[];
  /** The existing buildings the new ones replace. */
  gone: Set<number>;
}

const HASH = 200;

export class Drawer {
  private roads: RoadIndex;
  private blockHash = new Map<number, number[]>();
  /** Parts of the blocks looked at so far, and where each block's start. */
  readonly pieces: Piece[] = [];
  private pieceHash = new Map<number, number[]>();
  private cut = new Set<number>();
  private info: ({ coverage: number; height: number } | undefined)[] = [];
  private cellPieces = new Map<number, [number, number][]>();

  /**
   * `today` holds the existing buildings; null in a new city, which has none. There the blocks come from the plan, with their edges
   * `edge` meters from the curb (0 where they are drawn at the curb already).
   */
  constructor(private blocks: number[][], roads: Partial<CityBundle['layers']['roads']>, private today: Footprints | null, private grid: { nx: number; ny: number; cellSize: number }, private edge: number = HALF_ROW.local) {
    this.roads = new RoadIndex(roads);
    blocks.forEach((ring, b) => this.index(this.blockHash, ring, b));
  }

  private index(hash: Map<number, number[]>, ring: number[], id: number): void {
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (let v = 0; v < ring.length; v += 2) { x0 = Math.min(x0, ring[v]); x1 = Math.max(x1, ring[v]); y0 = Math.min(y0, ring[v + 1]); y1 = Math.max(y1, ring[v + 1]); }
    for (let i = Math.floor(x0 / HASH); i <= Math.floor(x1 / HASH); i++)
      for (let j = Math.floor(y0 / HASH); j <= Math.floor(y1 / HASH); j++) {
        const k = i * 100003 + j, l = hash.get(k);
        if (l) l.push(id); else hash.set(k, [id]);
      }
  }

  /** The parts of blocks a cell overlaps, with the share of its blocks' land each holds. Cached: blocks do not change. */
  private piecesOf(cell: number): [number, number][] {
    let out = this.cellPieces.get(cell);
    if (out) return out;
    const { nx, cellSize: m } = this.grid;
    const hits = new Map<number, number>();
    let total = 0;
    for (let k = 0; k < SAMPLES * SAMPLES; k++) {
      const x = (cell % nx + ((k % SAMPLES) + 0.5) / SAMPLES) * m, y = (Math.floor(cell / nx) + (Math.floor(k / SAMPLES) + 0.5) / SAMPLES) * m;
      const key = Math.floor(x / HASH) * 100003 + Math.floor(y / HASH);
      for (const b of this.blockHash.get(key) ?? [])
        if (!this.cut.has(b) && pointInRing(x, y, this.blocks[b])) {
          this.cut.add(b);
          for (const p of cutBlock(this.blocks[b], this.today ? edgeInsets(this.blocks[b], this.roads) : new Array<number>(this.blocks[b].length / 2 - 1).fill(this.edge))) { this.index(this.pieceHash, p.ring, this.pieces.length); this.pieces.push(p); }
        }
      const p = (this.pieceHash.get(key) ?? []).find((q) => pointInRing(x, y, this.pieces[q].ring));
      if (p === undefined) continue;
      hits.set(p, (hits.get(p) ?? 0) + 1);
      total++;
    }
    if (total === 0) {
      // No mapped block (the pipeline drops those over 40 ha): build on the cell itself, clear of the roads that cross it.
      const x = (cell % nx) * m, y = Math.floor(cell / nx) * m;
      hits.set(this.pieces.length, total = 1);
      this.pieces.push({ ring: [x, y, x + m, y, x + m, y + m, x, y + m, x, y], inset: new Array<number>(4).fill(HALF_ROW.local), area: m * m });
    }
    out = [...hits].map(([p, c]) => [p, c / total]);
    this.cellPieces.set(cell, out);
    return out;
  }

  /** Each cell's new floor area goes to the blocks it overlaps. A block takes its use from the homes and workplaces it gets, and its zone from the cell that gives it most. */
  private blocksOf(r: SimResult): Cand[] {
    const sum = new Map<number, { floor: number; homes: number; cell: number; most: number }>();
    for (let i = 0; i < r.newFloor.length; i++) {
      if (!(r.newFloor[i] > 0)) continue;
      for (const [p, share] of this.piecesOf(i)) {
        const v = r.newFloor[i] * share, h = r.homeFloor[i] * share, s = sum.get(p);
        if (!s) sum.set(p, { floor: v, homes: h, cell: i, most: v });
        else { s.floor += v; s.homes += h; if (v > s.most) { s.most = v; s.cell = i; } }
      }
    }
    return [...sum].sort((a, b) => a[0] - b[0]).map(([p, s]) => {
      const i = s.cell, d = r.domain[i], use = classifyUse(s.homes / s.floor, d, r.sector[i], r.flags[i]);
      // Outside urban centers and cores, strips, malls, office parks and industrial land have deep lots: homes there take the large form too, lined
      // along the street where it falls short.
      const zone = Math.max(3, Math.min(6, r.zone[i]));
      const form = this.today && zone < 5 && (d === Domain.Commercial || d === Domain.Industrial) ? 'block' : nativeForm(use);
      return { ...this.pieces[p], id: p, cell: i, floor: s.floor, use, form, zone };
    });
  }

  /**
   * The plan's new buildings, on today's blocks or a new city's own. In sprawl repair the buildings in their way are replaced (red ghosts,
   * like retreat's removals), but never on civic land (#135) or in a water corridor (#127). In every plan each block gets the floor area
   * the plan puts there, and no building rises above the height limit or into a view corridor.
   */
  plan(r: SimResult, f: CellData['fields'], p: Pick<Params, 'concentration' | 'maxStories' | 'penalties'>, cap = Infinity): Drawing {
    const { nx, cellSize } = this.grid;
    const today = this.today, cands = this.blocksOf(r);
    const buildable = (x: number, y: number) => {
      const i = Math.floor(y / cellSize) * nx + Math.floor(x / cellSize);
      return r.newFloor[i] > 0 || today !== null && !(r.penalty[i] > PENALTY_LIMITS.reserve || r.sector[i] === Sector.None || r.sector[i] === Sector.O1 || r.sector[i] === Sector.O2 || f.water[i] > 0.5);
    };
    const heightLimit = (x: number, y: number) => {
      const st = viewStoriesOf(f.view_cap[Math.floor(y / cellSize) * nx + Math.floor(x / cellSize)], p.penalties.views.weight);
      return st < 99 ? st * FLOOR_H : Infinity;
    };
    const corridor = r.water?.corridor;
    const sites: Site[] = cands.map((c) => {
      const info = today ? this.info[c.id] ??= today.inRing(c.ring, c.area) : null;
      const d = r.domain[c.cell];
      let score = !info ? 0.5 : siteScore(f.parking[c.cell], info.coverage, info.height, d === Domain.Commercial || d === Domain.Campus || d === Domain.Industrial ? 1 : 0, r.parkingReform ?? 0);
      if (corridor && corridor[c.cell] > 0) score = 0;
      return { id: c.id, district: districtOf(c.cell, nx), area: c.area, use: c.use, form: c.form, score, floor: c.floor, civic: civicShare(f, c.cell) };
    });
    const plans = planSites(sites, p.concentration);
    const inputs: BlockInput[] = [];
    cands.forEach((c, k) => {
      let s = plans[k];
      if (!s.kept) s = { ...s, target: 0, form: 'liner' }; // built on only if the neighborhood's kept blocks fall short
      if (s.redevelop && corridor && corridor[c.cell] > 0) s = { ...s, redevelop: false, form: c.form };
      const maxStories = Math.min(ZONE_STANDARDS[c.zone].stories, p.maxStories);
      inputs.push({ ring: c.ring, inset: c.inset, zone: c.zone, stories: Math.max(1, Math.min(maxStories, r.stories[c.cell])), id: c.id, use: c.use, form: s.form, storiesScale: s.scale,
        targetFloor: s.target, group: districtOf(c.cell, nx), buildable, roads: today ? this.roads : undefined, maxStories, heightLimit });
    });
    inputs.sort((a, b) => b.targetFloor! - a.targetFloor! || a.id - b.id); // the largest first, so small blocks take up the slack
    const gone = new Set<number>();
    if (today) today.keep = (b) => {
      const i = Math.floor(today.cy[b] / cellSize) * nx + Math.floor(today.cx[b] / cellSize);
      const civic = civicShare(f, i);
      return civic >= CI_THRESHOLD || (civic >= CIVIC_KEEP && today.area[b] >= SMALL_BUILDING) || (corridor?.[i] ?? 0) > 0;
    };
    return { rects: placeMassings(inputs, today ?? CLEAR, cap, gone), gone };
  }
}

/** A clean slate or a grown city: the same rules on its own blocks and clear ground. */
export function drawNewCity(r: SimResult, f: CellData['fields'], p: Pick<Params, 'concentration' | 'maxStories' | 'penalties'>, grid: { nx: number; ny: number; cellSize: number }, cap = Infinity): Drawing {
  // Blocks of the street graph run to the street centerlines; those cut from the square grid stop at the curb.
  const blocks = r.network ? r.network.blocks.map((b) => b.ring) : gridBlockRings(r.newFloor, r.streets, grid.nx, grid.cellSize).map((g) => g.ring);
  return new Drawer(blocks, {}, null, grid, r.network ? HALF_ROW.local : 0).plan(r, f, p, cap);
}
