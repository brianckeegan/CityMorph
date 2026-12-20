/**
 * Step 2: convert the raw exports (out/raw/<city>-<generator>.json) into transitive.js data
 * (out/data/<city>-<generator>.json): { routes, patterns, stops, places }.
 *
 * Our networks are sets of short segments, not routes. Method:
 *  1. Weld segment ends within 1 m into nodes; keep one edge per node pair (the busiest load, ring if any is ring).
 *  2. Cut the graph into "chains": maximal paths whose inner nodes all have degree 2. Their ends are terminals
 *     (degree 1) or junctions (degree 3+).
 *  3. At every junction, pair up the incident chains into through-routes. Candidate pairs are scored by turning
 *     angle (a straight continuation is best) plus a penalty for a different load class; pairs are taken
 *     greedily, best first, so the trunk continues through a junction and branches end at it. A chain with
 *     a degree-2 cycle (a ring) closes into a loop route.
 *  4. Each route is one transitive.js route with one pattern (a stop sequence). The route's load class is the
 *     length-weighted mean load of its chains, binned into the same five classes the app uses.
 *  5. Stops: the model's stops snapped to the nearest graph node when within 60 m; every terminal and junction
 *     is made a stop (so a pattern never skips a transfer). Degree-2 nodes without a stop are dropped; the
 *     renderer draws straight between stops, so the road's shape comes from the stop spacing (about 500 m).
 *     Stops within 350 m of a center take the center's name.
 */
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const RAW = join(HERE, 'out', 'raw');
const OUT = join(HERE, 'out', 'data');
mkdirSync(OUT, { recursive: true });

const CLASSES = 5;
const R = 6371008.8;
const dist = (a, b) => {
  const k = Math.cos(((a[1] + b[1]) / 2) * Math.PI / 180);
  return Math.hypot((a[0] - b[0]) * k, a[1] - b[1]) * Math.PI / 180 * R;
};
const bearing = (a, b) => Math.atan2((b[0] - a[0]) * Math.cos(a[1] * Math.PI / 180), b[1] - a[1]);
const angdiff = (x, y) => { let d = Math.abs(x - y) % (2 * Math.PI); return d > Math.PI ? 2 * Math.PI - d : d; };

function convert(raw) {
  // 1. nodes and edges
  const nodes = []; // [lon, lat]
  const grid = new Map();
  const nodeAt = (p) => {
    const gx = Math.round(p[0] * 1e4), gy = Math.round(p[1] * 1e4);
    for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++)
      for (const i of grid.get(`${gx + dx},${gy + dy}`) ?? []) if (dist(nodes[i], p) < 1) return i;
    nodes.push(p);
    const key = `${gx},${gy}`;
    grid.set(key, [...(grid.get(key) ?? []), nodes.length - 1]);
    return nodes.length - 1;
  };
  const edges = new Map();
  for (const s of raw.segs) {
    const a = nodeAt(s.a), b = nodeAt(s.b);
    if (a === b) continue;
    const k = a < b ? `${a}-${b}` : `${b}-${a}`;
    const e = edges.get(k);
    if (e) { e.load = Math.max(e.load, s.load); e.ring = e.ring || s.ring ? 1 : 0; }
    else edges.set(k, { a: Math.min(a, b), b: Math.max(a, b), load: s.load, ring: s.ring ? 1 : 0 });
  }
  const adj = nodes.map(() => []);
  const E = [...edges.values()];
  E.forEach((e, i) => { adj[e.a].push(i); adj[e.b].push(i); });
  const other = (e, v) => (E[e].a === v ? E[e].b : E[e].a);

  // 2. chains between nodes whose degree is not 2
  const isJ = (v) => adj[v].length !== 2;
  const used = new Array(E.length).fill(false);
  const chains = []; // { nodes: [..], load, len, ring }
  const walk = (start, first) => {
    const path = [start];
    let v = start, e = first;
    for (;;) {
      used[e] = true;
      v = other(e, v);
      path.push(v);
      if (isJ(v) || v === start) break;
      e = adj[v].find((x) => x !== e && !used[x]);
      if (e === undefined) break;
    }
    return path;
  };
  const chainOf = (path) => {
    let len = 0, wl = 0, ring = 0;
    for (let i = 0; i + 1 < path.length; i++) {
      const e = edges.get(path[i] < path[i + 1] ? `${path[i]}-${path[i + 1]}` : `${path[i + 1]}-${path[i]}`);
      const l = dist(nodes[path[i]], nodes[path[i + 1]]);
      len += l; wl += l * e.load; ring += l * e.ring;
    }
    chains.push({ nodes: path, len, load: len ? wl / len : 0, ring: len && ring / len > 0.5 ? 1 : 0 });
  };
  for (let v = 0; v < nodes.length; v++) if (isJ(v)) for (const e of adj[v]) if (!used[e]) chainOf(walk(v, e));
  for (let v = 0; v < nodes.length; v++) for (const e of adj[v]) if (!used[e]) chainOf(walk(v, e)); // pure rings

  // 3. pair chain ends at junctions into through-routes
  const klass = (l) => Math.min(CLASSES - 1, Math.floor(l * CLASSES));
  const ends = new Map(); // node -> [{ chain, atStart }]
  chains.forEach((c, i) => {
    const s = c.nodes[0], t = c.nodes[c.nodes.length - 1];
    ends.set(s, [...(ends.get(s) ?? []), { c: i, start: true }]);
    if (!(s === t)) ends.set(t, [...(ends.get(t) ?? []), { c: i, start: false }]);
    else ends.get(t).push({ c: i, start: false });
  });
  // direction of a chain leaving the junction (toward its second node, or its last-but-one)
  const heading = (en, v) => {
    const c = chains[en.c];
    const nx = en.start ? c.nodes[1] : c.nodes[c.nodes.length - 2];
    return bearing(nodes[v], nodes[nx]);
  };
  const cand = [];
  for (const [v, list] of ends) {
    if (list.length < 2) continue;
    for (let i = 0; i < list.length; i++) for (let j = i + 1; j < list.length; j++) {
      if (list[i].c === list[j].c) continue;
      const turn = Math.PI - angdiff(heading(list[i], v), heading(list[j], v)); // 0 = straight on
      const dl = Math.abs(klass(chains[list[i].c].load) - klass(chains[list[j].c].load));
      cand.push({ v, a: list[i], b: list[j], cost: turn + 0.6 * dl + (chains[list[i].c].ring !== chains[list[j].c].ring ? 0.8 : 0) });
    }
  }
  cand.sort((x, y) => x.cost - y.cost);
  const taken = new Set(); // "chain:start" end slots
  const link = chains.map(() => ({ start: null, end: null })); // neighbor chain at each end
  const slot = (en) => `${en.c}:${en.start ? 's' : 'e'}`;
  for (const p of cand) {
    if (p.cost > 1.9) break; // never join across a turn sharper than about 110 degrees from straight
    if (taken.has(slot(p.a)) || taken.has(slot(p.b))) continue;
    taken.add(slot(p.a)); taken.add(slot(p.b));
    link[p.a.c][p.a.start ? 'start' : 'end'] = p.b;
    link[p.b.c][p.b.start ? 'start' : 'end'] = p.a;
  }
  // walk the links into routes: connected sets of chains, laid out from a free end where there is one
  const seen = new Array(chains.length).fill(false);
  const routes = [];
  const order = chains.map((_, i) => i).sort((a, b) => chains[b].len - chains[a].len);
  for (const ci of order) {
    if (seen[ci]) continue;
    const comp = [];
    const stack = [ci];
    seen[ci] = true;
    while (stack.length) {
      const k = stack.pop();
      comp.push(k);
      for (const side of ['start', 'end']) {
        const nx = link[k][side];
        if (nx && !seen[nx.c]) { seen[nx.c] = true; stack.push(nx.c); }
      }
    }
    const free = comp.find((k) => !link[k].start || !link[k].end) ?? comp[0];
    let k = free, fwd = !link[free].start; // leave through the linked end, start at the free one
    const visited = new Set();
    const nodesSeq = [];
    while (k !== undefined && !visited.has(k)) {
      visited.add(k);
      const p = fwd ? chains[k].nodes : [...chains[k].nodes].reverse();
      for (let i = nodesSeq.length ? 1 : 0; i < p.length; i++) nodesSeq.push(p[i]);
      const nx = link[k][fwd ? 'end' : 'start'];
      if (!nx) break;
      k = nx.c;
      fwd = nx.start;
    }
    let len = 0, wl = 0, ring = 0;
    for (const kk of comp) { len += chains[kk].len; wl += chains[kk].len * chains[kk].load; ring += chains[kk].len * chains[kk].ring; }
    routes.push({ patterns: [nodesSeq], len, load: len ? wl / len : 0, ring: len && ring / len > 0.5 ? 1 : 0 });
  }
  // 4. fold short stubs into the route they branch from, as a second pattern of that route
  const STUB = 700;
  routes.sort((a, b) => a.len - b.len);
  for (let i = 0; i < routes.length; i++) {
    const r = routes[i];
    if (r.len >= STUB) break;
    const p = r.patterns[0];
    const target = routes.find((t, j) => j > i && t.len >= r.len && [p[0], p[p.length - 1]].some((v) => t.patterns.some((q) => q.includes(v))));
    if (!target) continue;
    const tl = target.len + r.len;
    target.load = (target.load * target.len + r.load * r.len) / tl;
    target.len = tl;
    target.patterns.push(p);
    routes.splice(i, 1);
    i--;
  }

  // 5. stops
  const near = new Array(nodes.length).fill(-1);
  for (let v = 0; v < nodes.length; v++) if (isJ(v)) near[v] = -2; // junctions and terminals are always stops
  for (let si = 0; si < raw.stops.length; si++) {
    let best = -1, bd = 60;
    for (let v = 0; v < nodes.length; v++) { const d = dist(nodes[v], raw.stops[si]); if (d < bd) { bd = d; best = v; } }
    if (best < 0 || near[best] !== -1) continue;
    // a stop within 150 m of a junction or terminal stop is the same place to a rider
    let dup = false;
    for (let v = 0; v < nodes.length && !dup; v++) if (near[v] !== -1 && dist(nodes[v], nodes[best]) < 150) dup = true;
    if (!dup) near[best] = si;
  }
  const isStop = (v) => near[v] !== -1;
  // stops closer than 100 m are one place: the busiest junction wins, and the others take its id
  const rep = new Map();
  const stopNodes = [];
  for (let v = 0; v < nodes.length; v++) if (isStop(v)) stopNodes.push(v);
  stopNodes.sort((a, b) => adj[b].length - adj[a].length);
  const reps = [];
  for (const v of stopNodes) {
    const r = reps.find((u) => dist(nodes[u], nodes[v]) < 100);
    if (r === undefined) { reps.push(v); rep.set(v, v); } else rep.set(v, r);
  }
  const stopId = (v) => `S${rep.get(v) ?? v}`;
  const named = new Map();
  for (const c of raw.centers) {
    let best = -1, bd = 350;
    for (let v = 0; v < nodes.length; v++) if (isStop(v)) { const d = dist(nodes[v], c.at); if (d < bd) { bd = d; best = v; } }
    if (best >= 0 && !named.has(best)) named.set(best, c.name);
  }
  const usedStops = new Set();
  const patterns = [], outRoutes = [];
  const palette = ['#e6194b', '#3cb44b', '#4363d8', '#f58231', '#911eb4', '#008080', '#9a6324', '#800000', '#808000', '#000075', '#f032e6', '#469990'];
  routes.sort((a, b) => b.load * b.len - a.load * a.len);
  routes.forEach((r, i) => {
    const id = `R${i + 1}`;
    const seqs = r.patterns
      .map((nodesSeq) => nodesSeq.filter((v, idx) => idx === 0 || idx === nodesSeq.length - 1 || isStop(v)).map((v) => rep.get(v) ?? v).filter((v, idx, a) => idx === 0 || v !== a[idx - 1]))
      .filter((q) => q.length >= 2);
    if (!seqs.length) return;
    const cls = klass(r.load);
    outRoutes.push({
      route_id: id, route_short_name: id, route_long_name: `${raw.generator} line ${i + 1}`,
      route_type: 3, route_color: palette[i % palette.length].slice(1),
      // custom fields, carried through for styling
      load: +r.load.toFixed(3), load_class: cls, crosstown: r.ring, length_m: Math.round(r.len),
    });
    seqs.forEach((seq, k) => {
      seq.forEach((v) => usedStops.add(v));
      patterns.push({ pattern_id: `P${i + 1}.${k + 1}`, pattern_name: `${id} ${k ? 'branch' : 'main'}`, route_id: id, render: true, stops: seq.map((v) => ({ stop_id: stopId(v) })) });
    });
  });
  const stops = [...usedStops].filter((v) => rep.get(v) === v).map((v) => ({
    stop_id: stopId(v), stop_name: [...rep].map(([m, r]) => (r === v ? named.get(m) : undefined)).find(Boolean) ?? '\u00a0', stop_lat: nodes[v][1], stop_lon: nodes[v][0],
    terminal: adj[v].length === 1, junction: adj[v].length >= 3,
  }));
  return {
    routes: outRoutes, patterns, stops, places: [],
    meta: {
      patterns: patterns.length, city: raw.city, generator: raw.generator, nodes: nodes.length, edges: E.length, chains: chains.length,
      routes: outRoutes.length, stops: stops.length, km: raw.km, settings: raw.settings,
      core: raw.core, centers: raw.centers,
    },
  };
}

for (const f of readdirSync(RAW).filter((x) => x.endsWith('.json')).sort()) {
  const out = convert(JSON.parse(readFileSync(join(RAW, f), 'utf8')));
  writeFileSync(join(OUT, f), JSON.stringify(out));
  const m = out.meta;
  console.log(`${f}: ${m.nodes} nodes, ${m.edges} edges, ${m.chains} chains -> ${m.routes} routes, ${m.stops} stops`);
}
