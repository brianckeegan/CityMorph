/**
 * Water-led overlay (issue #127): a blue-green network laid out before centers. After the sponge-city and
 * blue-green infrastructure literature (REPORT.md in analysis/frameworks, section 2.8), water is the first structure of the
 * plan rather than an exclusion and a retreat trigger.
 *
 * Step 2b, `waterNetwork`: a deterministic D8 flow accumulation on the cell grid's elevation (priority-flood, so every cell
 * drains to an outlet: the map's edge or open water) finds drainage lines and low points. The lines (plus mapped streams and
 * ditches that carry some flow) are widened into corridors of `corridorWidth` and reserved as open space; sinks and low points on
 * the network become storage zones, as many as it takes for their volume to hold `capture` of a design storm's runoff. The
 * network then acts through the existing steps:
 *  - Step 2 penalties gain a flow-path term (minor lines and ponding) and the corridors and storage zones themselves;
 *  - Step 3 siting scores fall to 0 in reserved cells (`terrainScore`), so centers and growth seeds stay out;
 *  - Step 5 caps impervious cover in the cells beside the network, and `depave` turns that share of the parking and a
 *    quarter of the street area along it into swales;
 *  - Step 6's detention basins and restoration greenway count toward the storage, and are reported next to it.
 *
 * This is NOT a hydrologic model. There is no rainfall time series, no infiltration or soil data, no pipe network, no
 * channel hydraulics, and no flood depths. It is a screening index on the terrain at the model's 100 m cells: a
 * runoff coefficient from impervious cover, a volume balance routed down the D8 tree, and storage as cell area times a
 * depth. It compares plans; it does not size a basin or map a flood.
 */
import { type CellData, type LandCover, type Metrics, type Params, type PlanMode, RS_USE, type SimResult, type WaterParams, type WaterResult } from '../../types';
import { REPLACED_PARKING, typicalStories } from '../standards';
import { ratio } from '../ratio';
import { WATER_DEFAULTS, WATER_RANGE } from './waterSettings';
import { clamp01 } from '../math';
import { GREEN_TO_WALK_TO, nearParks } from '../metrics';
import { isCityCell } from '../today';

export { WATER_DEFAULTS, WATER_RANGE };

/** Contributing area (ha) at which a flow path is a drainage line. A quarter of it, if the cell holds a mapped stream or ditch. */
export const LINE_HA = 200;
/** Minor flow paths start at a third of the drainage-line area; they take a penalty but no corridor. */
const MINOR_SHARE = 1 / 3;
/** From this share of 10 m squares touched, a cell holds a mapped ditch: one that runs across about half of it (all the way is 0.1). */
export const DITCH_SHARE = 0.05;
/** A depression this deep (m) in the filled terrain is a low point that ponds. */
export const PONDING_M = 0.15;
/** Largest share of the city's cells that storage zones may take. */
const MAX_STORAGE_SHARE = 0.04;
/** Storage depth in a storage zone or detention basin (m), in a restored greenway, and in a swale. */
export const STORAGE_DEPTH = 1;
const GREENWAY_DEPTH = 0.3;
const SWALE_DEPTH = 0.15;
/** The illustrative design storm (mm of rain) and the runoff coefficients of open ground and pavement. */
export const DESIGN_STORM_MM = 50;
export const RUNOFF_OPEN = 0.1;
export const RUNOFF_PAVED = 0.9;
/** Weight of the flow-path term in the Step 2 penalty (with terrain sensitivity). */
export const FLOW_WEIGHT = 0.6;
/** Share of a cell the network takes from which no center or seed goes there. */
export const RESERVE_SHARE = 0.5;
/** Step 5: the most impervious cover a cell beside the network may carry after new building. */
export const IMPERVIOUS_CAP = 0.7;
/** The part of the street right-of-way along the network that `depave` can turn into a swale (parking is all of it). */
const STREET_SWALE_SHARE = 0.25;


// ----------------------------------------------------------------------------------------------- flow
/** D8 flow over a terrain: where each cell drains, in upstream-first order, and how much drains through it. */
export interface Flow {
  /** Receiving cell (the next one downstream), or -1 at an outlet. */
  receiver: Int32Array;
  /** Every cell, upstream before downstream. */
  order: Int32Array;
  /** Contributing cells, the cell itself included. */
  acc: Float32Array;
  /** How far (m) the terrain was filled to drain, 0 on ground that drains by itself. */
  depth: Float32Array;
  /** 1 where water leaves the map or meets open water. */
  outlet: Uint8Array;
}

const NB: [number, number][] = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [-1, 1], [1, -1], [-1, -1]];
const EPS = 1e-4;

/**
 * Priority-flood (Barnes et al.) from the outlets with a tiny gradient on flats: each cell's receiver is the neighbor
 * that reached it first, which is its lowest neighbor on the filled terrain, so every cell drains to an outlet and ties
 * break by index. Outlets are the grid's edge and every cell that is mostly water. O(n log n), deterministic.
 */
export function flowOver(elev: ArrayLike<number>, water: ArrayLike<number> | undefined, nx: number, ny: number): Flow {
  const n = nx * ny;
  const filled = new Float64Array(n);
  const receiver = new Int32Array(n).fill(-1);
  const outlet = new Uint8Array(n);
  const seen = new Uint8Array(n);
  const heap = new Int32Array(n);
  let size = 0;
  const less = (a: number, b: number) => filled[a] < filled[b] || (filled[a] === filled[b] && a < b);
  const push = (i: number) => {
    let k = size++;
    while (k > 0) {
      const up = (k - 1) >> 1;
      if (!less(i, heap[up])) break;
      heap[k] = heap[up];
      k = up;
    }
    heap[k] = i;
  };
  const pop = (): number => {
    const top = heap[0];
    const last = heap[--size];
    let k = 0;
    for (;;) {
      let c = 2 * k + 1;
      if (c >= size) break;
      if (c + 1 < size && less(heap[c + 1], heap[c])) c++;
      if (!less(heap[c], last)) break;
      heap[k] = heap[c];
      k = c;
    }
    if (size > 0) heap[k] = last;
    return top;
  };
  const z = (i: number) => (Number.isFinite(elev[i]) ? elev[i] : 0);
  for (let i = 0; i < n; i++) {
    const c = i % nx, r = (i / nx) | 0;
    if (c === 0 || r === 0 || c === nx - 1 || r === ny - 1 || (water && water[i] >= 0.5)) {
      filled[i] = z(i);
      seen[i] = 1;
      outlet[i] = 1;
      push(i);
    }
  }
  const popped = new Int32Array(n);
  let m = 0;
  while (size > 0) {
    const i = pop();
    popped[m++] = i;
    const c = i % nx, r = (i / nx) | 0;
    for (const [dc, dr] of NB) {
      const cc = c + dc, rr = r + dr;
      if (cc < 0 || rr < 0 || cc >= nx || rr >= ny) continue;
      const j = rr * nx + cc;
      if (seen[j]) continue;
      seen[j] = 1;
      filled[j] = Math.max(z(j), filled[i] + EPS);
      receiver[j] = i;
      push(j);
    }
  }
  const acc = new Float32Array(n).fill(1);
  const order = new Int32Array(m);
  for (let k = 0; k < m; k++) order[k] = popped[m - 1 - k];
  for (let k = 0; k < m; k++) { const i = order[k]; if (receiver[i] >= 0) acc[receiver[i]] += acc[i]; }
  const depth = new Float32Array(n);
  for (let i = 0; i < n; i++) depth[i] = Math.max(0, filled[i] - z(i));
  return { receiver, order, acc, depth, outlet };
}

const flowCache = new WeakMap<object, { water: object | undefined; flow: Flow }>();

/** The flow over a city's terrain, kept per city (the field arrays are shared across runs). */
export function terrainFlow(d: CellData): Flow {
  const f = d.fields;
  const key = f.elev as object;
  const hit = flowCache.get(key);
  if (hit && hit.water === (f.water as object | undefined)) return hit.flow;
  const flow = flowOver(f.elev, f.water, d.manifest.nx, d.manifest.ny);
  flowCache.set(key, { water: f.water as object | undefined, flow });
  return flow;
}

// ------------------------------------------------------------------------------------------- the network
export interface WaterNet {
  flow: Flow;
  /** 1 on a drainage line (closed downstream to an outlet) and on its outlet cell. */
  line: Uint8Array;
  /** 1 on a minor flow path: a penalty, no corridor. */
  minor: Uint8Array;
  /** Share of each cell the corridor takes before the storage zones, 0-1. */
  corridor: Float32Array;
  /** What the plan treats as taken, 0-1: 1 in reserved cells (corridor of half a cell or more, storage zones). */
  taken: Float32Array;
  storage: Uint8Array;
  /** 1 on a cell beside the network (within one cell of a line, or any with corridor): impervious cap and depaving apply. */
  halo: Uint8Array;
  /** Step 2's flow-path term: 1 on ponding, 0.5 on minor lines (corridor cells are handled by `taken`). */
  flowPath: Float32Array;
  /** Pluvial exposure weight per cell (1 on lines and ponding, 0.5 on minor lines). */
  pluvial: Float32Array;
  /** Per-cell depaved share (of the cell) at the setting. */
  depaved: Float32Array;
  /** Log-scaled flow strength 0-1 on the lines, for the map. */
  strength: Float32Array;
  stats: WaterResult['stats'];
}

const netCache = new WeakMap<object, { key: string; city: object | null; net: WaterNet }>();

/** A cell's width (m) of corridor overlap with a strip of `width` whose centerline lies `dist` m away, as a share of the cell. */
function stripShare(dist: number, size: number, width: number): number {
  const lo = Math.max(dist - size / 2, -width / 2), hi = Math.min(dist + size / 2, width / 2);
  return Math.max(0, hi - lo) / size;
}

/** Existing impervious cover of a cell, 0-1. */
const impervious = (f: CellData['fields'], i: number) => clamp01(f.bldg_cov[i] + f.road[i] + f.parking[i]);

/** Runoff generated in a cell by the design storm (m3), from its impervious share and city area (m2). */
const runoff = (area: number, imp: number) => area * (RUNOFF_OPEN + (RUNOFF_PAVED - RUNOFF_OPEN) * clamp01(imp)) * (DESIGN_STORM_MM / 1000);

/**
 * Routes runoff down the D8 tree through storage: each cell passes on what it generates plus what arrives, less what its
 * storage holds. Returns the volume held and, per cell, what it held. A volume balance, not a hydrograph.
 */
export function routeRunoff(flow: Flow, generated: ArrayLike<number>, capacity: ArrayLike<number>, held?: Float32Array): number {
  const inflow = new Float64Array(generated.length);
  let total = 0;
  for (const i of flow.order) {
    inflow[i] += generated[i];
    const keep = Math.min(capacity[i], inflow[i]);
    if (keep > 0) {
      inflow[i] -= keep;
      total += keep;
      if (held) held[i] = keep;
    }
    const r = flow.receiver[i];
    if (r >= 0) inflow[r] += inflow[i];
  }
  return total;
}

/** Share of a cell's runoff-making land: the city share in city cells, else 0. */
const cityArea = (d: CellData, i: number) => (isCityCell(d.fields.city[i]) ? d.manifest.cellSize ** 2 * d.fields.city[i] : 0);

/** Detention basins and greenway already placed by Step 6: storage the network can count (m3 per cell). */
function mitigationStorage(d: CellData, out: Float32Array | Float64Array): void {
  const m = d.mitigation;
  if (!m) return;
  const depth = m.measure === 'restoration' ? GREENWAY_DEPTH : STORAGE_DEPTH;
  for (let i = 0; i < d.n; i++) if (m.basin[i] > 0) out[i] += cityArea(d, i) * depth;
}

/**
 * Step 2b: the blue-green network of a city at these settings, kept per city, setting and Step 6 measure. `plan` only
 * matters for what depaving can take: today's streets and parking are on the ground in a repair plan, not on a new city's bare land.
 */
export function waterNetwork(d: CellData, w: WaterParams, plan: PlanMode = 'repair'): WaterNet {
  const key = `${w.corridorWidth}|${w.capture}|${w.depave}|${plan === 'repair'}`;
  const hit = netCache.get(d.fields);
  if (hit && hit.key === key && hit.city === (d.mitigation ?? null)) return hit.net;
  const net = build(d, w, plan);
  netCache.set(d.fields, { key, city: d.mitigation ?? null, net });
  return net;
}

function build(d: CellData, w: WaterParams, plan: PlanMode): WaterNet {
  const { nx, ny, cellSize } = d.manifest;
  const n = d.n;
  const f = d.fields;
  const flow = terrainFlow(d);
  const cellHa = (cellSize * cellSize) / 10_000;
  const lineMin = Math.max(10, Math.round(LINE_HA / cellHa));
  const streamMin = Math.max(5, Math.round(lineMin / 4));

  // Drainage lines: enough contributing area, or a mapped stream or ditch with some; then closed down to an outlet.
  const line = new Uint8Array(n), minor = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    const a = flow.acc[i];
    const mapped = (f.d_stream_min[i] <= cellSize / 2 || (f.ditch && f.ditch[i] >= DITCH_SHARE)) && a >= streamMin;
    if (a >= lineMin || mapped) line[i] = 1;
    else if (a >= lineMin * MINOR_SHARE) minor[i] = 1;
  }
  for (const i of flow.order) if (line[i] && flow.receiver[i] >= 0) line[flow.receiver[i]] = 1;
  for (let i = 0; i < n; i++) if (line[i]) minor[i] = 0;

  // Corridors: a strip of the width around every line cell, as the share of each cell it covers.
  const corridor = new Float32Array(n);
  const halo = new Uint8Array(n);
  const width = Math.min(WATER_RANGE.corridorWidth.max, Math.max(WATER_RANGE.corridorWidth.min, w.corridorWidth));
  const reach = Math.max(1, Math.ceil((width / 2 + cellSize / 2) / cellSize));
  for (let i = 0; i < n; i++) {
    if (!line[i]) continue;
    const c = i % nx, r = (i / nx) | 0;
    for (let dr = -reach; dr <= reach; dr++)
      for (let dc = -reach; dc <= reach; dc++) {
        const cc = c + dc, rr = r + dr;
        if (cc < 0 || rr < 0 || cc >= nx || rr >= ny) continue;
        const j = rr * nx + cc;
        const s = Math.min(stripShare(Math.hypot(dc, dr) * cellSize, cellSize, width), 1);
        if (s > corridor[j]) corridor[j] = s;
        if (Math.abs(dc) <= 1 && Math.abs(dr) <= 1) halo[j] = 1;
      }
  }
  for (let i = 0; i < n; i++) if (corridor[i] > 0) halo[i] = 1;

  // Depaving along the network: all the parking and a quarter of the street right-of-way, at the setting.
  const depaved = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    if (!halo[i] || !isCityCell(f.city[i])) continue;
    const paved = (plan === 'repair' ? f.parking[i] : 0) + STREET_SWALE_SHARE * f.road[i];
    depaved[i] = clamp01(w.depave) * Math.min(paved, impervious(f, i));
  }

  // Storage zones: ponding cells first, then the line cells with most flow, on land that is unbuilt. Counted until the
  // network (these zones, Step 6 basins and the swales) holds `capture` of today's design-storm runoff.
  const storage = new Uint8Array(n);
  const stored = new Float32Array(n); // capacity (m3) already in place
  mitigationStorage(d, stored);
  const generated = new Float64Array(n);
  let totalRunoff = 0;
  for (let i = 0; i < n; i++) {
    const a = cityArea(d, i);
    if (a <= 0) continue;
    generated[i] = runoff(a, impervious(f, i));
    totalRunoff += generated[i];
    stored[i] += depaved[i] * a * SWALE_DEPTH;
  }
  const basin = d.mitigation?.basin;
  const cand: number[] = [];
  const cityCells = (() => { let c = 0; for (let i = 0; i < n; i++) if (isCityCell(f.city[i])) c++; return c; })();
  for (let i = 0; i < n; i++) {
    if (!isCityCell(f.city[i]) || !(line[i] || flow.depth[i] >= PONDING_M)) continue;
    if (f.water[i] >= 0.5 || f.bldg_cov[i] + f.parking[i] > 0.15 || f.pop0[i] > 3 || (basin && basin[i] > 0)) continue;
    cand.push(i);
  }
  const score = (i: number) => (flow.depth[i] >= PONDING_M ? 1e9 : 0) + flow.acc[i];
  cand.sort((a, b) => score(b) - score(a) || a - b);
  const limit = Math.min(cand.length, Math.floor(MAX_STORAGE_SHARE * cityCells));
  const want = clamp01(w.capture) * totalRunoff;
  const capacity = new Float64Array(n);
  const held = (k: number): number => {
    for (let i = 0; i < n; i++) capacity[i] = stored[i];
    for (let q = 0; q < k; q++) capacity[cand[q]] += cityArea(d, cand[q]) * STORAGE_DEPTH;
    return routeRunoff(flow, generated, capacity);
  };
  let used = 0;
  if (want > 0 && limit > 0 && held(0) < want) {
    let lo = 0, hi = limit;
    if (held(hi) < want) lo = hi;
    else while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (held(mid) >= want) hi = mid; else lo = mid; }
    used = lo === limit ? limit : hi;
  }
  for (let q = 0; q < used; q++) storage[cand[q]] = 1;
  const capture = totalRunoff > 0 ? held(used) / totalRunoff : 0;
  const full = capture * totalRunoff < want * 0.99;

  const taken = new Float32Array(n);
  for (let i = 0; i < n; i++) taken[i] = storage[i] ? 1 : corridor[i];

  const flowPath = new Float32Array(n), pluvial = new Float32Array(n), strength = new Float32Array(n);
  let top = 1;
  for (let i = 0; i < n; i++) if (line[i]) top = Math.max(top, flow.acc[i]);
  for (let i = 0; i < n; i++) {
    const pond = flow.depth[i] >= PONDING_M;
    flowPath[i] = pond ? 1 : minor[i] ? 0.5 : 0;
    pluvial[i] = pond || line[i] ? 1 : minor[i] ? 0.5 : 0;
    if (line[i]) strength[i] = clamp01(Math.log(flow.acc[i] / lineMin + 1) / Math.log(top / lineMin + 1));
  }

  // Connectivity of the lines (8-neighbor) and whether each piece reaches an outlet.
  const comp = new Int32Array(n).fill(-1);
  let components = 0, reach_ok = true, lineCells = 0, outlets = 0;
  const stack: number[] = [];
  for (let i = 0; i < n; i++) {
    if (!line[i]) continue;
    if (isCityCell(f.city[i])) lineCells++;
    if (comp[i] >= 0) continue;
    let out = false;
    comp[i] = components;
    stack.push(i);
    while (stack.length) {
      const j = stack.pop()!;
      if (flow.outlet[j]) out = true;
      const c = j % nx, r = (j / nx) | 0;
      for (const [dc, dr] of NB) {
        const cc = c + dc, rr = r + dr;
        if (cc < 0 || rr < 0 || cc >= nx || rr >= ny) continue;
        const k = rr * nx + cc;
        if (line[k] && comp[k] < 0) { comp[k] = components; stack.push(k); }
      }
    }
    if (!out) reach_ok = false;
    components++;
  }
  for (let i = 0; i < n; i++) if (line[i] && flow.outlet[i]) outlets++;
  let corridorHa = 0, storageHa = 0, storageM3 = 0;
  for (let i = 0; i < n; i++) {
    const a = cityArea(d, i);
    corridorHa += ((storage[i] ? 1 : corridor[i]) * a) / 10_000;
    if (storage[i]) { storageHa += a / 10_000; storageM3 += a * STORAGE_DEPTH; }
  }
  let depavedHa = 0;
  for (let i = 0; i < n; i++) depavedHa += (depaved[i] * cityArea(d, i)) / 10_000;
  return {
    flow, line, minor, corridor, taken, storage, halo, flowPath, pluvial, depaved, strength,
    stats: { lineKm: (lineCells * cellSize) / 1000, corridorHa, storageHa, storageM3, components, outlets, reachOutlet: reach_ok, depavedHa, capture, full },
  };
}

// ---------------------------------------------------------------------------------------------- the hooks
/**
 * Step 2: the share of a cell kept after the water network. Minor flow paths and ponding take `FLOW_WEIGHT` of the
 * terrain sensitivity (`flowRelax` 0 turns the term off: the "into hazard zones" provocation, #121, relaxes it), and the
 * corridor and storage zones take their share of the land.
 */
export function waterKeep(net: WaterNet, i: number, keep: number, sensitivity: number, flowRelax = 1): number {
  keep *= 1 - clamp01(FLOW_WEIGHT * sensitivity * flowRelax) * net.flowPath[i];
  return keep * (1 - net.taken[i]);
}

/** Step 3: a site score after the network (0 where it takes half the cell or more, scaled down by a narrower corridor). */
export function waterSite(net: WaterNet, i: number, score: number): number {
  return net.taken[i] >= RESERVE_SHARE ? 0 : score * (1 - net.taken[i]);
}

/**
 * Step 5: the most new floor area (m2) a cell beside the network can take without its impervious cover passing
 * `IMPERVIOUS_CAP`. Infinity elsewhere. New floor adds a footprint of floor / (0.8 x stories), net of 70% of the parking it
 * replaces, as the impervious-cover metric counts it.
 */
export function waterCapRoom(net: WaterNet, f: CellData['fields'], i: number, stories: number, cellArea: number): number {
  if (!net.halo[i]) return Infinity;
  const base = impervious(f, i) * cellArea;
  const free = REPLACED_PARKING * f.parking[i] * cellArea;
  const footprint = Math.max(free, IMPERVIOUS_CAP * cellArea - base + free);
  return footprint * typicalStories(stories);
}

// ------------------------------------------------------------------------------------------- the result
/**
 * Adds the blue-green network to a finished plan: the corridor map and statistics, the Water group of metrics (runoff index, storage,
 * pluvial exposure) for today and the plan, and the depaving's effect on impervious cover and green space. Every plan
 * calls it; with the overlay off it returns the result untouched.
 */
export function withWater(d: CellData, p: Params, r: SimResult): SimResult {
  const w = p.water;
  if (!w?.on) return r;
  const net = waterNetwork(d, w, r.plan);
  const f = d.fields, n = d.n;
  const cellArea = d.manifest.cellSize ** 2;
  const inCity = (i: number) => isCityCell(f.city[i]);
  const depave = clamp01(w.depave), repair = r.plan === 'repair';
  const cover: LandCover = { ...r.landCover, green: Float64Array.from(r.landCover.green), paved: Float64Array.from(r.landCover.paved), parks: Uint8Array.from(r.landCover.parks) };
  const generatedToday = new Float64Array(n), generated = new Float64Array(n), capacity = new Float64Array(n);
  mitigationStorage(d, capacity);
  let depavedM2 = 0, runoffToday = 0, runoffPlan = 0, rain = 0, storage = 0, newGreenM2 = 0, land = 0;
  for (let i = 0; i < n; i++) {
    if (!inCity(i)) continue;
    const a = cellArea * f.city[i];
    land += a;
    // Depaving takes the pavement the plan leaves. A new city has its own streets, not today's.
    const streets = cover.streets[i];
    const dep = Math.min(repair ? net.depaved[i] : net.halo[i] ? depave * STREET_SWALE_SHARE * streets : 0, streets, cover.paved[i]);
    cover.paved[i] -= dep;
    // Corridor land that is neither built, paved nor green already is open space the plan did not count before.
    const added = dep + (net.storage[i] ? 1 : net.corridor[i]) * Math.max(0, 1 - cover.green[i] - dep - cover.paved[i] - f.water[i]);
    cover.green[i] += added;
    if (added > 0 && cover.green[i] > GREEN_TO_WALK_TO) cover.parks[i] = 1;
    newGreenM2 += added * a;
    depavedM2 += dep * a;
    generatedToday[i] = runoff(a, impervious(f, i));
    generated[i] = runoff(a, cover.paved[i]);
    runoffToday += generatedToday[i];
    runoffPlan += generated[i];
    rain += (a * DESIGN_STORM_MM) / 1000;
    capacity[i] += dep * a * SWALE_DEPTH + (net.storage[i] ? a * STORAGE_DEPTH : 0);
    // Overlay (#128): lots that right-sizing gives to stormwater hold water to the depth of a swale.
    if (r.rightsize && r.rightsize.reuse[i] === RS_USE.water && !net.storage[i]) capacity[i] += r.rightsize.freed[i] * a * SWALE_DEPTH;
    storage += capacity[i];
  }
  const flow = net.flow;
  const retained = routeRunoff(flow, generated, capacity);
  const captured = runoffPlan > 0 ? retained / runoffPlan : 0;

  let pluvToday = 0, pluvPlan = 0;
  for (let i = 0; i < n; i++) {
    if (!inCity(i) || net.pluvial[i] === 0) continue;
    pluvToday += f.pop0[i] * net.pluvial[i];
    pluvPlan += r.residents[i] * net.pluvial[i];
  }

  const baseline: Metrics = { ...r.baseline, runoffIndex: rain > 0 ? runoffToday / rain : 0, stormStorageM3: 0, pluvialResidents: pluvToday };
  const proposed: Metrics = { ...r.proposed, runoffIndex: rain > 0 ? (runoffPlan - retained) / rain : 0, stormStorageM3: storage, pluvialResidents: pluvPlan * (1 - captured) };
  proposed.imperviousShare = r.proposed.imperviousShare - (land > 0 ? depavedM2 / land : 0);
  const greenHa = proposed.greenHa + newGreenM2 / 10_000;
  proposed.greenHa = greenHa;
  proposed.greenPerResident = ratio(greenHa * 10_000, proposed.population);
  proposed.nearGreenShare = nearParks(d, cover.parks, inCity, (i) => r.residents[i]);
  const water: WaterResult = {
    corridor: Float32Array.from(net.taken), line: net.line, storage: net.storage, flow: net.strength,
    stats: { ...net.stats, depavedHa: depavedM2 / 10_000, storageM3: storage, capture: captured },
  };
  return { ...r, baseline, proposed, landCover: cover, water };
}
