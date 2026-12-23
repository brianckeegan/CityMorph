/**
 * What the zoomed-in view builds: from a plan's floor area per 100 m cell to buildings on blocks (no WebGL). A drawing
 * and nothing more: no homes, jobs or floor area read it.
 */
import type { CityBundle } from '../data/load';
import { CI_THRESHOLD, civicShare } from '../sim/civic';
import { viewStoriesOf } from '../sim/penalty';
import { PENALTY_LIMITS, ZONE_STANDARDS } from '../sim/standards';
import { Domain, Sector, type CellData, type Params, type SimResult } from '../types';
import type { Footprints } from './footprints';
import { classifyUse, nativeForm, type Use } from './landUse';
import { edgeInsets, gridBlockRings, HALF_ROW, placeMassings, pointInRing, RoadIndex, type BlockInput, type Rect } from './placement';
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

interface Cand { ring: number[]; inset: ArrayLike<number>; id: number; cell: number; area: number; floor: number; use: Use; zone: number; stories: number }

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

  constructor(private blocks: number[][], roads: CityBundle['layers']['roads'], private today: Footprints, private grid: { nx: number; ny: number; cellSize: number }) {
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
          for (const p of cutBlock(this.blocks[b], edgeInsets(this.blocks[b], this.roads))) { this.index(this.pieceHash, p.ring, this.pieces.length); this.pieces.push(p); }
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

  /** Each cell's new floor area goes to the blocks it overlaps; a block takes the use and height of the cell that gives it most. */
  private repairCands(r: SimResult): Cand[] {
    const sum = new Map<number, { floor: number; cell: number; most: number }>();
    for (let i = 0; i < r.newFloor.length; i++) {
      if (!(r.newFloor[i] > 0)) continue;
      for (const [p, share] of this.piecesOf(i)) {
        const v = r.newFloor[i] * share, s = sum.get(p);
        if (!s) sum.set(p, { floor: v, cell: i, most: v });
        else { s.floor += v; if (v > s.most) { s.most = v; s.cell = i; } }
      }
    }
    return [...sum].sort((a, b) => a[0] - b[0]).map(([p, s]) => ({
      ...this.pieces[p], id: p, cell: s.cell, floor: s.floor, use: classifyUse(r.domain[s.cell], r.zone[s.cell], r.sector[s.cell], r.flags[s.cell]),
      zone: Math.max(3, Math.min(6, r.zone[s.cell])), stories: Math.max(2, r.stories[s.cell]),
    }));
  }

  /**
   * Sprawl repair: new buildings on today's blocks. The buildings in their way are replaced (red ghosts, like retreat's
   * removals), but never on civic land (#135) or in a water corridor (#127).
   */
  plan(r: SimResult, f: CellData['fields'], p: Pick<Params, 'concentration' | 'maxStories' | 'penalties'>, cap = Infinity): Drawing {
    const { nx, cellSize } = this.grid;
    const cands = this.repairCands(r);
    const buildable = (x: number, y: number) => {
      const i = Math.floor(y / cellSize) * nx + Math.floor(x / cellSize);
      return r.newFloor[i] > 0 || !(r.penalty[i] > PENALTY_LIMITS.reserve || r.sector[i] === Sector.None || r.sector[i] === Sector.O1 || r.sector[i] === Sector.O2 || f.water[i] > 0.5);
    };
    const corridor = r.water?.corridor;
    const sites: Site[] = cands.map((c) => {
      const info = this.info[c.id] ??= this.today.inRing(c.ring, c.area);
      const d = r.domain[c.cell];
      let score = siteScore(f.parking[c.cell], info.coverage, info.height, d === Domain.Commercial || d === Domain.Campus || d === Domain.Industrial ? 1 : 0, r.parkingReform ?? 0);
      if (corridor && corridor[c.cell] > 0) score = 0;
      return { id: c.id, district: districtOf(c.cell, nx), area: c.area, use: c.use, score, floor: c.floor, civic: civicShare(f, c.cell) };
    });
    const plans = planSites(sites, p.concentration);
    const inputs: BlockInput[] = [];
    cands.forEach((c, k) => {
      let s = plans[k];
      if (!s.kept) return;
      if (s.redevelop && corridor && corridor[c.cell] > 0) s = { ...s, redevelop: false, form: nativeForm(c.use) };
      inputs.push({ ring: c.ring, inset: c.inset, zone: c.zone, stories: c.stories, id: c.id, use: c.use, form: s.form, storiesScale: s.scale, targetFloor: s.target,
        group: districtOf(c.cell, nx), buildable, roads: this.roads,
        maxStories: Math.max(2, Math.min(ZONE_STANDARDS[c.zone].stories, p.maxStories, viewStoriesOf(f.view_cap[c.cell], p.penalties.views.weight))),
      });
    });
    inputs.sort((a, b) => b.targetFloor! - a.targetFloor! || a.id - b.id); // the largest first, so small blocks take up the slack
    const gone = new Set<number>();
    this.today.keep = (b) => {
      const i = Math.floor(this.today.cy[b] / cellSize) * nx + Math.floor(this.today.cx[b] / cellSize);
      const civic = civicShare(f, i);
      return civic >= CI_THRESHOLD || (civic >= CIVIC_KEEP && this.today.area[b] >= SMALL_BUILDING) || (corridor?.[i] ?? 0) > 0;
    };
    return { rects: placeMassings(inputs, this.today, cap, gone), gone };
  }
}

/** A clean slate or a grown city: its own blocks, on empty land, each with the floor area of the cell it is centered in. */
export function drawNewCity(r: SimResult, f: CellData['fields'], grid: { nx: number; ny: number; cellSize: number }, concentration: number, cap = Infinity): Drawing {
  const { nx, ny, cellSize } = grid;
  const cands: Cand[] = [];
  const zeros = new Float32Array(8);
  const consider = (ring: number[], inset: ArrayLike<number>, id: number) => {
    const m = ring.length / 2 - 1;
    if (m < 3) return;
    let cx = 0, cy = 0;
    for (let v = 0; v < m; v++) { cx += ring[v * 2]; cy += ring[v * 2 + 1]; }
    const col = Math.floor(cx / m / cellSize), row = Math.floor(cy / m / cellSize);
    if (col < 0 || row < 0 || col >= nx || row >= ny) return;
    const i = row * nx + col;
    if (r.newFloor[i] <= 0) return;
    cands.push({ ring, inset, id, cell: i, area: ringArea(ring), floor: 0, use: classifyUse(Domain.Outside, r.zone[i], r.sector[i], r.flags[i]), zone: Math.max(3, Math.min(6, r.zone[i])), stories: Math.max(2, r.stories[i]) });
  };
  if (r.network) {
    // Blocks are faces of the street graph, so their edges are street centerlines.
    const insets = new Map<number, Float32Array>();
    r.network.blocks.forEach((b, bi) => {
      const m = b.ring.length / 2 - 1;
      let ins = insets.get(m);
      if (!ins) { ins = new Float32Array(m).fill(HALF_ROW.local); insets.set(m, ins); }
      consider(b.ring, ins, bi);
    });
  } else for (const g of gridBlockRings(r.newFloor, r.streets, nx, cellSize)) consider(g.ring, zeros, g.index); // set back half a street already
  const cellArea = new Map<number, number>();
  for (const c of cands) cellArea.set(c.cell, (cellArea.get(c.cell) ?? 0) + c.area);
  const corridor = r.water?.corridor;
  const plans = planSites(cands.map((c) => ({
    id: c.id, district: districtOf(c.cell, nx), area: c.area, use: c.use, score: corridor && corridor[c.cell] > 0 ? 0 : 0.5,
    floor: (r.newFloor[c.cell] * c.area) / (cellArea.get(c.cell) || 1), civic: civicShare(f, c.cell),
  })), concentration);
  const inputs: BlockInput[] = [];
  cands.forEach((c, k) => {
    const s = plans[k];
    if (!s.kept) return;
    const form = s.redevelop && corridor && corridor[c.cell] > 0 ? nativeForm(c.use) : s.form;
    inputs.push({ ring: c.ring, inset: c.inset, zone: c.zone, stories: c.stories, id: c.id, use: c.use, form, storiesScale: s.scale, targetFloor: s.target });
  });
  return { rects: placeMassings(inputs, null, cap), gone: new Set() };
}
