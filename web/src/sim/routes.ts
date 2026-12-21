import type { TransitNetwork } from './transport';

/**
 * Routes for the map (issue #158). The generators return bags of short segments with a load each; a rider thinks in
 * routes. This reads a network into routes without changing it: a pure function of the network, used only to draw it.
 * Ported from `analysis/transit-schematic/convert.mjs` (see its REPORT.md), in local meters.
 *
 *  1. Weld segment ends within 1 m into nodes and keep one edge per node pair (the busiest load).
 *  2. Cut the graph into chains: maximal paths whose inner nodes all have degree 2.
 *  3. At every junction, pair the incident chains into through-routes, cheapest first: a straight continuation of a
 *     similar load costs least, so a trunk runs through a junction and lighter branches end at it.
 *  4. Short stubs fold into the route they leave, as a second pattern of that route.
 *  5. Load classes (five widths) and colors, then stops, terminals and transfers.
 */

/** Number of width classes. */
export const LOAD_CLASSES = 5;
/** Routes that get a color of their own; the rest of a busy network is drawn in one neutral. */
export const TRUNK_ROUTES = 6;

/** Weld tolerance (m) and the stub length (m) under which a route folds into the one it leaves. */
const WELD = 1;
const STUB = 1500;
/** Stops within this distance (m) of a junction or terminal, or of each other, are one place to a rider. */
const SNAP = 60;
const SAME_STOP = 100;
const NEAR_JUNCTION = 150;

export interface Route {
  /** Rank by load times length: 0 is the busiest route. */
  id: number;
  /** "R1", "R2", ... by rank. */
  label: string;
  /** The route's patterns (the main path, then any folded stubs), each a flat [x, y, ...] polyline in local meters. */
  patterns: number[][];
  /** Length in meters. */
  length: number;
  /** Length-weighted load, as a share of the busiest segment. */
  load: number;
  /** Width class 0 (quietest) to 4 (busiest). */
  cls: number;
  /** Most of its length is crosstown (ring) links. */
  crosstown: boolean;
  /** Index into the trunk palette, or -1 when the route is drawn in the neutral color. */
  color: number;
}

export type StopKind = 'stop' | 'terminal' | 'transfer';

export interface RouteStop {
  x: number;
  y: number;
  kind: StopKind;
  /** The routes that call here (their ids). */
  routes: number[];
}

export interface RouteSet {
  routes: Route[];
  stops: RouteStop[];
  /** For each segment of the network (in `net.segs` order), the id of the route it belongs to. */
  segRoute: Int32Array;
  /** Load below which a route is in class 1, 2, 3 and 4 (the class boundaries actually used). */
  bounds: number[];
}

interface Chain { nodes: number[]; edges: number[]; len: number; load: number; ring: number }
interface End { c: number; start: boolean }

const angdiff = (x: number, y: number) => {
  const d = Math.abs(x - y) % (2 * Math.PI);
  return d > Math.PI ? 2 * Math.PI - d : d;
};

/**
 * Width classes by quantile of line length, not by `floor(load * 5)`. The networks' loads fall off fast from the
 * busiest link, so equal steps of load put almost every route in the first class. Here routes are sorted by load and
 * each takes the class of the share of the network's length it sits at, so every width covers about a fifth of the
 * length. Routes of equal load are one group and always share a class (a group is classed by its middle, never split).
 */
export function loadClasses(loads: number[], lens: number[]): { cls: number[]; bounds: number[] } {
  const n = loads.length;
  const order = loads.map((_, i) => i).sort((a, b) => loads[a] - loads[b] || a - b);
  const total = lens.reduce((s, v) => s + v, 0) || 1;
  const cls = new Array<number>(n).fill(0);
  let acc = 0;
  for (let i = 0; i < n; ) {
    let j = i;
    let sum = 0;
    while (j < n && Math.abs(loads[order[j]] - loads[order[i]]) < 1e-6) sum += lens[order[j++]];
    const mid = (acc + sum / 2) / total;
    const k = Math.min(LOAD_CLASSES - 1, Math.floor(mid * LOAD_CLASSES));
    for (let q = i; q < j; q++) cls[order[q]] = k;
    acc += sum;
    i = j;
  }
  const bounds: number[] = [];
  for (let k = 1; k < LOAD_CLASSES; k++) {
    const first = order.find((i) => cls[i] >= k);
    bounds.push(first === undefined ? Infinity : loads[first]);
  }
  return { cls, bounds };
}

const cache = new WeakMap<TransitNetwork, RouteSet>();
/** `buildRoutes`, once per network (the map and the legend both ask). */
export function routesOf(net: TransitNetwork): RouteSet {
  let r = cache.get(net);
  if (!r) cache.set(net, (r = buildRoutes(net)));
  return r;
}

/** Read `net` into routes, stops and the route each segment belongs to. Does not modify `net`. */
export function buildRoutes(net: TransitNetwork): RouteSet {
  const nseg = net.load.length;
  const segRoute = new Int32Array(nseg).fill(-1);
  if (!nseg) return { routes: [], stops: [], segRoute, bounds: [] };

  // 1. nodes and edges
  const nx: number[] = [], ny: number[] = [];
  const grid = new Map<string, number[]>();
  const nodeAt = (x: number, y: number): number => {
    const gx = Math.round(x / 4), gy = Math.round(y / 4);
    for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++)
      for (const i of grid.get(`${gx + dx},${gy + dy}`) ?? []) if (Math.hypot(nx[i] - x, ny[i] - y) < WELD) return i;
    nx.push(x); ny.push(y);
    const key = `${gx},${gy}`;
    const list = grid.get(key);
    if (list) list.push(nx.length - 1); else grid.set(key, [nx.length - 1]);
    return nx.length - 1;
  };
  const dist = (a: number, b: number) => Math.hypot(nx[a] - nx[b], ny[a] - ny[b]);
  const key = (a: number, b: number) => (a < b ? `${a}-${b}` : `${b}-${a}`);
  const edgeIdx = new Map<string, number>();
  const ea: number[] = [], eb: number[] = [], eload: number[] = [], ering: number[] = [];
  const segEdge = new Int32Array(nseg).fill(-1);
  const segNode = new Int32Array(nseg); // for a zero-length segment: its node
  for (let s = 0; s < nseg; s++) {
    const a = nodeAt(net.segs[4 * s], net.segs[4 * s + 1]);
    const b = nodeAt(net.segs[4 * s + 2], net.segs[4 * s + 3]);
    segNode[s] = a;
    if (a === b) continue;
    const k = key(a, b);
    const hit = edgeIdx.get(k);
    const load = net.load[s] ?? 0, ring = net.ring?.[s] ? 1 : 0;
    if (hit !== undefined) {
      eload[hit] = Math.max(eload[hit], load);
      ering[hit] = ering[hit] || ring ? 1 : 0;
      segEdge[s] = hit;
    } else {
      edgeIdx.set(k, ea.length);
      ea.push(Math.min(a, b)); eb.push(Math.max(a, b)); eload.push(load); ering.push(ring);
      segEdge[s] = ea.length - 1;
    }
  }
  const nn = nx.length, ne = ea.length;
  const adj: number[][] = Array.from({ length: nn }, () => []);
  for (let e = 0; e < ne; e++) { adj[ea[e]].push(e); adj[eb[e]].push(e); }
  const other = (e: number, v: number) => (ea[e] === v ? eb[e] : ea[e]);

  // 2. chains between nodes whose degree is not 2
  const isJ = (v: number) => adj[v].length !== 2;
  const used = new Array<boolean>(ne).fill(false);
  const chains: Chain[] = [];
  const walk = (start: number, first: number): { nodes: number[]; edges: number[] } => {
    const nodes = [start], edges: number[] = [];
    let v = start, e = first;
    for (;;) {
      used[e] = true;
      edges.push(e);
      v = other(e, v);
      nodes.push(v);
      if (isJ(v) || v === start) break;
      const next = adj[v].find((x) => x !== e && !used[x]);
      if (next === undefined) break;
      e = next;
    }
    return { nodes, edges };
  };
  const addChain = (p: { nodes: number[]; edges: number[] }) => {
    let len = 0, wl = 0, ring = 0;
    p.edges.forEach((e, i) => {
      const l = dist(p.nodes[i], p.nodes[i + 1]);
      len += l; wl += l * eload[e]; ring += l * ering[e];
    });
    chains.push({ nodes: p.nodes, edges: p.edges, len, load: len ? wl / len : 0, ring: len && ring / len > 0.5 ? 1 : 0 });
  };
  for (let v = 0; v < nn; v++) if (isJ(v)) for (const e of adj[v]) if (!used[e]) addChain(walk(v, e));
  for (let v = 0; v < nn; v++) for (const e of adj[v]) if (!used[e]) addChain(walk(v, e)); // pure rings

  // 3. pair chain ends at junctions into through-routes
  const rough = (l: number) => Math.min(LOAD_CLASSES - 1, Math.floor(l * LOAD_CLASSES)); // only to score a pairing
  const ends = new Map<number, End[]>();
  const addEnd = (v: number, en: End) => { const l = ends.get(v); if (l) l.push(en); else ends.set(v, [en]); };
  chains.forEach((c, i) => {
    addEnd(c.nodes[0], { c: i, start: true });
    addEnd(c.nodes[c.nodes.length - 1], { c: i, start: false });
  });
  const heading = (en: End, v: number) => {
    const c = chains[en.c];
    const to = en.start ? c.nodes[1] : c.nodes[c.nodes.length - 2];
    return Math.atan2(nx[to] - nx[v], ny[to] - ny[v]);
  };
  const cand: { a: End; b: End; cost: number }[] = [];
  for (const [v, list] of ends) {
    for (let i = 0; i < list.length; i++) for (let j = i + 1; j < list.length; j++) {
      if (list[i].c === list[j].c) continue;
      const turn = Math.PI - angdiff(heading(list[i], v), heading(list[j], v)); // 0 = straight on
      const dl = Math.abs(rough(chains[list[i].c].load) - rough(chains[list[j].c].load));
      cand.push({ a: list[i], b: list[j], cost: turn + 0.6 * dl + (chains[list[i].c].ring !== chains[list[j].c].ring ? 0.8 : 0) });
    }
  }
  cand.sort((x, y) => x.cost - y.cost);
  const taken = new Set<string>();
  const slot = (en: End) => `${en.c}:${en.start ? 's' : 'e'}`;
  const link: { start: End | null; end: End | null }[] = chains.map(() => ({ start: null, end: null }));
  for (const p of cand) {
    if (p.cost > 1.9) break; // never join across a turn sharper than about 110 degrees from straight
    if (taken.has(slot(p.a)) || taken.has(slot(p.b))) continue;
    taken.add(slot(p.a)); taken.add(slot(p.b));
    link[p.a.c][p.a.start ? 'start' : 'end'] = p.b;
    link[p.b.c][p.b.start ? 'start' : 'end'] = p.a;
  }

  // walk the links into routes: connected sets of chains, laid out from a free end where there is one
  interface Draft { chains: number[]; paths: number[][]; len: number; load: number; ring: number }
  const seen = new Array<boolean>(chains.length).fill(false);
  const drafts: Draft[] = [];
  const order = chains.map((_, i) => i).sort((a, b) => chains[b].len - chains[a].len || a - b);
  for (const ci of order) {
    if (seen[ci]) continue;
    const comp: number[] = [];
    const stack = [ci];
    seen[ci] = true;
    while (stack.length) {
      const k = stack.pop()!;
      comp.push(k);
      for (const side of ['start', 'end'] as const) {
        const nb = link[k][side];
        if (nb && !seen[nb.c]) { seen[nb.c] = true; stack.push(nb.c); }
      }
    }
    const free = comp.find((k) => !link[k].start || !link[k].end) ?? comp[0];
    let k: number | undefined = free;
    let fwd = !link[free].start; // leave through the linked end, start at the free one
    const visited = new Set<number>();
    const path: number[] = [];
    while (k !== undefined && !visited.has(k)) {
      visited.add(k);
      const p = fwd ? chains[k].nodes : [...chains[k].nodes].reverse();
      for (let i = path.length ? 1 : 0; i < p.length; i++) path.push(p[i]);
      const nb: End | null = link[k][fwd ? 'end' : 'start'];
      if (!nb) break;
      k = nb.c;
      fwd = nb.start;
    }
    let len = 0, wl = 0, ring = 0;
    for (const kk of comp) { len += chains[kk].len; wl += chains[kk].len * chains[kk].load; ring += chains[kk].len * chains[kk].ring; }
    drafts.push({ chains: comp, paths: [path], len, load: len ? wl / len : 0, ring: len ? ring / len : 0 });
  }

  // 4. fold short stubs into the route they branch from, as a second pattern of that route
  drafts.sort((a, b) => a.len - b.len);
  for (let i = 0; i < drafts.length; i++) {
    const r = drafts[i];
    if (r.len >= STUB) break;
    const ends2 = r.paths.flatMap((q) => [q[0], q[q.length - 1]]);
    const target = drafts.find((t, j) => j > i && t.len >= r.len && ends2.some((v) => t.paths.some((q) => q.includes(v))));
    if (!target) continue;
    const tl = target.len + r.len;
    target.load = (target.load * target.len + r.load * r.len) / tl;
    target.ring = (target.ring * target.len + r.ring * r.len) / tl;
    target.len = tl;
    target.paths.push(...r.paths);
    target.chains.push(...r.chains);
    drafts.splice(i, 1);
    i--;
  }
  // rank by load times length: R1 is the busiest route
  drafts.sort((a, b) => b.load * b.len - a.load * a.len || b.len - a.len);

  // 5. classes, colors, edges to routes
  const { cls, bounds } = loadClasses(drafts.map((d) => d.load), drafts.map((d) => d.len));
  const edgeRoute = new Int32Array(ne).fill(-1);
  const routes: Route[] = drafts.map((d, i) => {
    for (const c of d.chains) for (const e of chains[c].edges) edgeRoute[e] = i;
    return {
      id: i, label: `R${i + 1}`,
      patterns: d.paths.map((p) => p.flatMap((v) => [nx[v], ny[v]])),
      length: d.len, load: d.load, cls: cls[i], crosstown: d.ring > 0.5,
      color: i < TRUNK_ROUTES ? i : -1,
    };
  });
  for (let s = 0; s < nseg; s++) {
    if (segEdge[s] >= 0) segRoute[s] = edgeRoute[segEdge[s]];
    else segRoute[s] = adj[segNode[s]].length ? edgeRoute[adj[segNode[s]][0]] : 0; // a zero-length segment: its neighbor's
  }

  // 6. stops: the model's stops snapped to the nearest node, plus every terminal and junction
  const stopAt = new Array<boolean>(nn).fill(false);
  for (let v = 0; v < nn; v++) if (isJ(v)) stopAt[v] = true;
  for (let si = 0; si < net.stops.length / 2; si++) {
    const sx = net.stops[2 * si], sy = net.stops[2 * si + 1];
    let best = -1, bd = SNAP;
    for (let v = 0; v < nn; v++) { const d = Math.hypot(nx[v] - sx, ny[v] - sy); if (d < bd) { bd = d; best = v; } }
    if (best < 0 || stopAt[best]) continue;
    let dup = false;
    for (let v = 0; v < nn && !dup; v++) if (stopAt[v] && dist(v, best) < NEAR_JUNCTION) dup = true;
    if (!dup) stopAt[best] = true;
  }
  // stops closer than 100 m are one place: the busiest junction wins
  const stopNodes: number[] = [];
  for (let v = 0; v < nn; v++) if (stopAt[v]) stopNodes.push(v);
  stopNodes.sort((a, b) => adj[b].length - adj[a].length || a - b);
  const reps: number[] = [];
  const repOf = new Map<number, number>();
  for (const v of stopNodes) {
    const r = reps.find((u) => dist(u, v) < SAME_STOP);
    if (r === undefined) { reps.push(v); repOf.set(v, v); } else repOf.set(v, r);
  }
  const callers = new Map<number, Set<number>>();
  for (const [v, r] of repOf) {
    const set = callers.get(r) ?? new Set<number>();
    for (const e of adj[v]) if (edgeRoute[e] >= 0) set.add(edgeRoute[e]);
    callers.set(r, set);
  }
  const stops: RouteStop[] = reps.map((r) => {
    const rs = [...(callers.get(r) ?? [])].sort((a, b) => a - b);
    const terminal = adj[r].length === 1;
    return { x: nx[r], y: ny[r], kind: rs.length >= 2 ? 'transfer' : terminal ? 'terminal' : 'stop', routes: rs };
  });
  return { routes, stops, segRoute, bounds };
}
