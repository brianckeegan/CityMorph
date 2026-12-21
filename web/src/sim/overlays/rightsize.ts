/**
 * Right-sizing overlay (issue #128), Step 5b. After Detroit Future City (2012), Schilling and Logan (2008) and
 * Hollander and Nemeth (2011): rank every built cell by distress, sort the city into three tiers, and decide
 * who leaves and what the freed land becomes.
 *
 *   - Distress (0-1, higher is worse) is the average of four percentile ranks among built cells: low residential
 *     density, low floor area, vacant land or a high parking share, and long street length per resident.
 *   - Tiers: the `threshold` share of the most distressed cells is *transform*; the next band (as large, up to
 *     half of what is left) is *reinvent*; the rest is *stabilize*.
 *   - A negative target (issue #121) removes residents in this order, a whole cell at a time, instead of the
 *     fixed exposure-then-centrality rule. With a target of zero or more, the transform tier's residents move
 *     into the stabilize tier: consolidation (issue #116) by a rule.
 *   - The freed lots take the use `reuse` names: green space, stormwater land, productive landscape, or a mix.
 *
 * It reads only what the earlier steps produce, so it stacks with the other overlays. It never touches the clean
 * slate. In growth it works on the grown city: its thinnest cells move into the denser ones.
 */
import { civicExempt, civicShare, isCivic } from '../civic';
import { Domain, RS_TIER, RS_USE, type CellData, type Params, type RightsizeResult } from '../../types';

/** A cell's share of land that is neither street, open nor water: the lots that become open space when it empties. */
const lotShare = (f: CellData['fields'], i: number) => Math.min(1, Math.max(0, 1 - f.road[i] - f.open[i] - f.water[i]));
const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v);

/** Typical street right-of-way (m), between the 22, 15 and 11 m streets of the data. Street length = paved area / this. */
export const AVG_ROW_M = 15;
/** A cell counts as emptied when this share of its residents has left. */
const EMPTIED = 0.95;
/** Productive landscape counts as this much green space in the metrics: cultivated rather than open. */
export const PRODUCTIVE_GREEN = 0.5;

/** One group of residents who leave cells: per cell, the share of the cell's land that becomes open space, and the total. */
export interface RsMove { pop: Float32Array; land: Float32Array; moved: number }

const emptyMove = (n: number): RsMove => ({ pop: new Float32Array(n), land: new Float32Array(n), moved: 0 });

/** The water overlay (issue #127) is on, when it is merged. Read loosely so this module stands alone. */
export function waterOverlayOn(p: Params): boolean {
  return (p as unknown as { water?: { on?: boolean } }).water?.on === true;
}

/** Percentile rank in [0, 1] of `value` over `idx` (ties share the middle rank), written into `out` at each index. */
function rankInto(out: Float32Array, idx: number[], value: (i: number) => number): void {
  const m = idx.length;
  if (m < 2) { for (const i of idx) out[i] = 0.5; return; }
  const order = idx.slice().sort((a, b) => value(a) - value(b) || a - b);
  let s = 0;
  while (s < m) {
    let e = s;
    while (e + 1 < m && value(order[e + 1]) === value(order[s])) e++;
    const r = (s + e) / 2 / (m - 1);
    for (let k = s; k <= e; k++) out[order[k]] = r;
    s = e + 1;
  }
}

export interface Tiers {
  tier: Uint8Array;
  score: Float32Array;
  /** The ranked cells, most distressed first. */
  ranked: number[];
}

/** Band sizes (cells) for a share of the ranked cells: transform, then reinvent. */
export function tierCounts(m: number, threshold: number): { transform: number; reinvent: number } {
  const t = clamp01(threshold);
  const transform = Math.min(m, Math.round(t * m));
  const reinvent = Math.min(m - transform, Math.round(Math.min(t, (1 - t) / 2) * m));
  return { transform, reinvent };
}

function assignTiers(n: number, ranked: number[], score: Float32Array, threshold: number): Tiers {
  const tier = new Uint8Array(n);
  const { transform, reinvent } = tierCounts(ranked.length, threshold);
  ranked.forEach((i, k) => { tier[i] = k < transform ? RS_TIER.transform : k < transform + reinvent ? RS_TIER.reinvent : RS_TIER.stabilize; });
  return { tier, score, ranked };
}

/** Distress and tiers for a repaired (today's) city. */
export function designate(d: CellData, p: Params, domain: Uint8Array): Tiers {
  const f = d.fields, n = d.n;
  const built: number[] = [];
  for (let i = 0; i < n; i++) {
    if (domain[i] === Domain.Outside || domain[i] === Domain.Preserve || f.city[i] < 0.5) continue;
    if (isCivic(f, i)) continue; // civic and institutional land (#135) stays as it is: never ranked, never emptied
    if (f.pop0[i] > 0 || f.bldg_cov[i] > 0.03 || f.floor_res[i] + f.floor_nonres[i] > 0) built.push(i);
  }
  const lowPop = new Float32Array(n), lowFloor = new Float32Array(n), vacancy = new Float32Array(n), perRes = new Float32Array(n);
  rankInto(lowPop, built, (i) => -f.pop0[i]);
  rankInto(lowFloor, built, (i) => -(f.floor_res[i] + f.floor_nonres[i]));
  const vacant = (i: number) => clamp01(f.parking[i] + (1 - clamp01(f.bldg_cov[i] / 0.2)) * (1 - f.parking[i]) * 0.5 + (domain[i] === Domain.Vacant ? 0.3 : 0));
  rankInto(vacancy, built, vacant);
  rankInto(perRes, built, (i) => f.road[i] / Math.max(f.pop0[i], 1));
  const score = new Float32Array(n);
  for (const i of built) score[i] = 0.3 * lowPop[i] + 0.2 * lowFloor[i] + 0.25 * vacancy[i] + 0.25 * perRes[i];
  const ranked = built.sort((a, b) => score[b] - score[a] || a - b);
  return assignTiers(n, ranked, score, p.rightsize.threshold);
}

/** What the land a cell frees becomes. `mixed` follows the land: low and wet to stormwater, big lots to food, the rest green. */
export function useOf(d: CellData, p: Params, domain: Uint8Array, i: number): number {
  const f = d.fields;
  const { reuse } = p.rightsize;
  if (reuse === 'green') return RS_USE.green;
  if (reuse === 'productive') return RS_USE.productive;
  // Stormwater land: the water overlay, when on, claims it; without that overlay it is green stormwater land.
  if (reuse === 'water' || waterOverlayOn(p)) return RS_USE.water;
  const wet = f.flood_fw[i] + f.flood_100[i] + 0.45 * f.flood_500[i] >= 0.15 || f.d_stream_min[i] <= 100;
  if (wet) return RS_USE.water;
  return domain[i] === Domain.SprawlResidential ? RS_USE.productive : RS_USE.green;
}

export interface RightSizePlan extends Tiers {
  /** Residents removed from the region in a falling population (replaces issue #121's rule). Empty otherwise. */
  decline: RsMove;
  /** Residents moved from the transform tier into the stabilize tier. Empty with a negative target. */
  consolidate: RsMove;
}

/**
 * Step 5b on a repaired city. `taken` is what retreat, consolidation and dispersal already took per cell; a
 * resident never moves twice. A negative target removes `-target` residents, most distressed cell first, whole
 * cells at a time. Otherwise every resident of the transform tier moves (the rehousing step then fits them to the
 * room the stabilize tier has). Cells that lose residents get `flags |= flag`.
 */
export function rightSize(
  d: CellData, p: Params, domain: Uint8Array, taken: Float32Array, flags: Uint8Array, flag: number,
): RightSizePlan {
  const f = d.fields, n = d.n;
  const t = designate(d, p, domain);
  const decline = emptyMove(n), consolidate = emptyMove(n);
  const want = p.growthMode === 'buildout' ? 0 : -(p.targetResidents ?? 0);
  // Residents who may leave a cell: none on civic land, and only the non-civic share of a partly civic cell (#135).
  const movable = (i: number) => f.pop0[i] * (1 - civicExempt(f, i)) - taken[i];
  const leave = (m: RsMove, i: number, r: number) => {
    m.pop[i] = r;
    m.moved += r;
    m.land[i] = (r / f.pop0[i]) * lotShare(f, i);
    flags[i] |= flag;
  };
  if (want > 0) {
    let need = want;
    // Ranked cells first (most distressed first); then any populated cell the ranking left out, by index.
    const rest: number[] = [];
    for (let i = 0; i < n; i++) if (domain[i] !== Domain.Outside && !t.tier[i] && movable(i) > 0) rest.push(i);
    for (const i of [...t.ranked, ...rest]) {
      if (!(need > 0)) break;
      const left = movable(i);
      if (!(left > 0)) continue;
      const r = Math.min(left, need);
      leave(decline, i, r);
      need -= r;
    }
  } else {
    for (const i of t.ranked) {
      if (t.tier[i] !== RS_TIER.transform) break;
      const left = movable(i);
      if (left > 0) leave(consolidate, i, left);
    }
  }
  return { ...t, decline, consolidate };
}

/** Scales a move down so no more than `room` residents leave (no one is left without a home). */
export function fitMove(m: RsMove, room: number): void {
  if (!(m.moved > room)) return;
  const k = Math.max(0, room) / m.moved;
  for (let i = 0; i < m.pop.length; i++) { m.pop[i] *= k; m.land[i] *= k; }
  m.moved = Math.max(0, room);
}

/** The result record: tiers, the use of each freed lot, hectares by use, and the streets and services that go with emptied cells. */
export function summarize(
  d: CellData, p: Params, t: Tiers, domain: Uint8Array, mode: RightsizeResult['mode'], moves: RsMove[],
  extra: { removed: number; moved: number; stuck: number; placedInStabilize: number; destCells: number },
): RightsizeResult {
  const f = d.fields, n = d.n;
  const cellArea = d.manifest.cellSize ** 2;
  const reuse = new Uint8Array(n);
  const freedHa = { green: 0, water: 0, productive: 0, total: 0 };
  let emptiedCells = 0, streetKm = 0, serviceHa = 0;
  for (let i = 0; i < n; i++) {
    let gone = 0, land = 0;
    for (const m of moves) { gone += m.pop[i]; land = 1 - (1 - land) * (1 - m.land[i]); }
    if (!(land > 0)) continue;
    const use = useOf(d, p, domain, i);
    reuse[i] = use;
    const ha = (land * cellArea * f.city[i]) / 10_000;
    freedHa.total += ha;
    freedHa[use === RS_USE.water ? 'water' : use === RS_USE.productive ? 'productive' : 'green'] += ha;
    const base = mode === 'grown' ? gone : f.pop0[i];
    if (base > 0 && gone >= EMPTIED * base) {
      emptiedCells++;
      streetKm += (f.road[i] * cellArea * f.city[i]) / AVG_ROW_M / 1000;
      serviceHa += (cellArea * f.city[i]) / 10_000;
    }
  }
  const cells = { stabilize: 0, reinvent: 0, transform: 0 };
  for (const i of t.ranked) cells[t.tier[i] === RS_TIER.transform ? 'transform' : t.tier[i] === RS_TIER.reinvent ? 'reinvent' : 'stabilize']++;
  return { tier: t.tier, score: t.score, reuse, cells, mode, ...extra, freedHa, emptiedCells, streetKm, serviceHa };
}

/** Raw arrays of a grown city that the overlay edits. */
export interface GrownCity {
  residents: Float32Array;
  newFloor: Float32Array;
  /** The most floor area (m2) each cell's built form allows. */
  form: Float32Array;
  zone: Uint8Array;
  perResident: number;
  resShare: (zone: number) => number;
}

/**
 * Step 5b on a grown city (growth plan): applies only to its thinnest cells. The transform tier is the thinnest
 * `threshold` share of the cells that hold residents (few residents, little floor, long streets per resident);
 * their residents move into the stabilize tier's remaining room, densest cells first, as many as fit. Cells left
 * with no floor revert to open land (the caller's zoning loop does that). Mutates `city`.
 */
export function rightSizeGrown(d: CellData, p: Params, domain: Uint8Array, city: GrownCity): RightsizeResult {
  const f = d.fields, n = d.n;
  const { residents, newFloor, form, zone, perResident, resShare } = city;
  const built: number[] = [];
  // Cells with any civic land are left out: the growth plan keeps their civic residents as they are (#135), so they
  // could never be emptied whole.
  for (let i = 0; i < n; i++) if (domain[i] !== Domain.Outside && residents[i] > 0 && !(civicShare(f, i) > 0)) built.push(i);
  const lowPop = new Float32Array(n), lowFloor = new Float32Array(n), perRes = new Float32Array(n), score = new Float32Array(n);
  rankInto(lowPop, built, (i) => -residents[i]);
  rankInto(lowFloor, built, (i) => -newFloor[i]);
  rankInto(perRes, built, (i) => f.road[i] / Math.max(residents[i], 1));
  for (const i of built) score[i] = 0.5 * lowPop[i] + 0.25 * lowFloor[i] + 0.25 * perRes[i];
  built.sort((a, b) => score[b] - score[a] || a - b);
  const t = assignTiers(n, built, score, p.rightsize.threshold);

  // Room each stabilize cell has for more residents, fixed up front so a cell is never filled past its built form.
  const cap = new Float32Array(n);
  for (const j of built) {
    if (t.tier[j] !== RS_TIER.stabilize) continue;
    cap[j] = Math.max(0, Math.min((form[j] - newFloor[j]) / perResident, (form[j] * resShare(zone[j])) / perResident - residents[j]));
  }
  const dest = built.filter((j) => cap[j] > 1e-3).sort((a, b) => residents[b] - residents[a] || a - b);
  let free = 0;
  for (const j of dest) free += cap[j];
  const gone = emptyMove(n);
  const given = new Float64Array(n);
  let moved = 0, stuck = 0, k = 0;
  for (const i of built) {
    if (t.tier[i] !== RS_TIER.transform) break;
    // Whole cells only: a cell that does not fit entirely stays, so a cell is either emptied or untouched.
    const r = residents[i];
    if (!(r > 0)) continue;
    if (r > free - moved + 1e-6) { stuck += r; continue; }
    let left = r;
    while (left > 1e-6 && k < dest.length) {
      const j = dest[k];
      const avail = cap[j] - given[j];
      if (avail <= 1e-6) { k++; continue; }
      const take = Math.min(left, avail);
      given[j] += take;
      left -= take;
    }
    residents[i] = 0;
    newFloor[i] = Math.max(0, newFloor[i] - r * perResident);
    if (newFloor[i] < 1) newFloor[i] = 0;
    gone.pop[i] = r;
    gone.moved += r;
    gone.land[i] = lotShare(f, i);
    moved += r;
  }
  let destCells = 0;
  for (const j of dest) {
    if (!(given[j] > 0)) continue;
    residents[j] += given[j];
    newFloor[j] += given[j] * perResident;
    destCells++;
  }
  return summarize(d, p, t, domain, 'grown', [gone], { removed: 0, moved, stuck, placedInStabilize: moved, destCells });
}
