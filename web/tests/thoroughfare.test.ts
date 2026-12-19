import { describe, expect, it } from 'vitest';
import { runSimulation } from '../src/sim/model';
import { planNetwork, slimeMold, snapshot } from '../src/sim/transport';
import { CLASS_COST, Router, followThoroughfares, snapToThoroughfare } from '../src/sim/thoroughfare';
import type { ChosenCenter, RoadGraph, WalkGraph } from '../src/types';
import { params, town } from './fixtures';

type Edge = [number, number, number]; // node, node, class

/** Walk graph from node coordinates and classed edges (lengths are the straight distances). */
function graph(xy: [number, number][], edges: Edge[], withClasses = true, cellNode = new Int32Array(0)): WalkGraph {
  const n = xy.length;
  const adj: { to: number; len: number; cls: number }[][] = xy.map(() => []);
  for (const [a, b, c] of edges) {
    const len = Math.hypot(xy[a][0] - xy[b][0], xy[a][1] - xy[b][1]);
    adj[a].push({ to: b, len, cls: c });
    adj[b].push({ to: a, len, cls: c });
  }
  const offsets = new Uint32Array(n + 1), targets: number[] = [], lengths: number[] = [], cls: number[] = [];
  adj.forEach((list, v) => {
    for (const e of list) { targets.push(e.to); lengths.push(e.len); cls.push(e.cls); }
    offsets[v + 1] = targets.length;
  });
  return {
    xy: Float32Array.from(xy.flat()), offsets, targets: Uint32Array.from(targets), lengths: Float32Array.from(lengths),
    cellNode, cls: withClasses ? Uint8Array.from(cls) : undefined,
  };
}

// Two hubs 2 km apart. A local cut-through joins them directly (2 km, through M); an
// arterial goes around by P1 and P2 (3 km).
//
//   P1 ---------------- P2     y = 1500   arterial
//   |                     |
//   A ------- M ------- B      y = 1000   local
const XY: [number, number][] = [[500, 1000], [1500, 1000], [2500, 1000], [500, 1500], [2500, 1500]];
const A = 0, M = 1, B = 2, P1 = 3, P2 = 4;
const EDGES: Edge[] = [[A, M, 1], [M, B, 1], [A, P1, 3], [P1, P2, 3], [P2, B, 3]];

function twoHubTown(withClasses = true) {
  const d = town();
  const cellNode = new Int32Array(d.n).fill(-1); // the plain-length fallback finds hubs through their cells
  cellNode[10 * 30 + 5] = A;
  cellNode[10 * 30 + 25] = B;
  d.walk = graph(XY, EDGES, withClasses, cellNode);
  const s = snapshot(runSimulation(d, params()));
  const mk = (tier: ChosenCenter['tier'], x: number, y: number, k: number): ChosenCenter =>
    ({ id: `t${k}`, index: k, name: `T${k}`, tier, x, y, duPerAcre: 10, duPerAcreBefore: 5 });
  s.centers = [mk('core', XY[A][0], XY[A][1], 0), mk('town', XY[B][0], XY[B][1], 1)];
  return { d, s };
}

const touches = (segs: number[], x: number, y: number) => {
  for (let j = 0; j < segs.length; j += 2) if (Math.abs(segs[j] - x) < 1 && Math.abs(segs[j + 1] - y) < 1) return true;
  return false;
};
const km = (segs: number[]) => {
  let t = 0;
  for (let j = 0; j < segs.length; j += 4) t += Math.hypot(segs[j + 2] - segs[j], segs[j + 3] - segs[j + 1]) / 1000;
  return t;
};

describe('transit lines follow thoroughfares in a repaired city (issue #51)', () => {
  it('the cost prefers arterials, then collectors, then local streets, and closes paths', () => {
    expect(CLASS_COST[3]).toBe(1);
    expect(CLASS_COST[2]).toBeGreaterThan(1);
    expect(CLASS_COST[2]).toBeLessThan(CLASS_COST[1]);
    expect(CLASS_COST[0]).toBe(Infinity);
  });

  it('a route between two hubs takes the arterial, not the shorter local cut-through', () => {
    const { d, s } = twoHubTown();
    const lines = slimeMold(d, s, 1, 'centers', 1);
    expect(touches(lines.segs, XY[P1][0], XY[P1][1])).toBe(true);
    expect(touches(lines.segs, XY[P2][0], XY[P2][1])).toBe(true);
    expect(touches(lines.segs, XY[M][0], XY[M][1])).toBe(false);
    // Travel metrics keep the true length: 0.5 + 2.0 + 0.5 km of street.
    expect(km(lines.segs)).toBeCloseTo(3, 3);
    const net = planNetwork(d, s, params(), 'slime');
    expect(net.metrics.km).toBeCloseTo(3, 3);
    expect(net.metrics.connected).toBe(1);
  });

  it('keeps today\'s shortest-street behavior when the bundle has no classes', () => {
    const { d, s } = twoHubTown(false);
    const lines = slimeMold(d, s, 1, 'centers', 1);
    expect(touches(lines.segs, XY[M][0], XY[M][1])).toBe(true);
    expect(km(lines.segs)).toBeCloseTo(2, 3);
  });

  it('never routes a vehicle line over a footpath', () => {
    const d = town();
    // The only link between the hubs is a footpath; a longer local street goes around.
    d.walk = graph(XY, [[A, M, 0], [M, B, 0], [A, P1, 1], [P1, P2, 1], [P2, B, 1]]);
    const s = snapshot(runSimulation(d, params()));
    s.centers = [
      { id: 'a', index: 0, name: 'A', tier: 'core', x: XY[A][0], y: XY[A][1], duPerAcre: 1, duPerAcreBefore: 1 },
      { id: 'b', index: 1, name: 'B', tier: 'town', x: XY[B][0], y: XY[B][1], duPerAcre: 1, duPerAcreBefore: 1 },
    ];
    const lines = slimeMold(d, s, 1, 'centers', 1);
    expect(touches(lines.segs, XY[M][0], XY[M][1])).toBe(false);
    expect(touches(lines.segs, XY[P1][0], XY[P1][1])).toBe(true);
  });

  it('snaps a point to a thoroughfare within reach, else to the nearest local street', () => {
    const w = graph(XY, EDGES);
    expect(snapToThoroughfare(w, 520, 1450)).toBe(P1);
    expect(snapToThoroughfare(w, 1500, 1050)).toBe(M); // only M is near
    expect(snapToThoroughfare(w, 480, 1010)).toBe(A);
    expect(snapToThoroughfare(w, 9000, 9000)).toBe(-1);
  });

  it('lays coarse grid lines onto the arterial, once, and leaves unmatched ones alone', () => {
    const w = graph(XY, EDGES);
    // A straight grid link from hub to hub, and a stray one far from any street.
    const out = followThoroughfares(w, [500, 1000, 2500, 1000, 8000, 8000, 8500, 8000], [0.5, 1]);
    expect(touches(out.segs, XY[M][0], XY[M][1])).toBe(false);
    expect(touches(out.segs, XY[P1][0], XY[P1][1])).toBe(true);
    expect(out.segs).toHaveLength(4 * 4); // three arterial edges plus the stray link
    expect(out.load).toEqual(expect.arrayContaining([0.5, 1]));
    expect(new Router(w).path(A, B, 1e9)).toEqual([A, P1, P2, B]);
  });

  it('a segment with no street route stays straight, from the snapped ends, so the network stays joined', () => {
    // Two arterial stubs with no street between them: a grid link from near one to near the other.
    const xy: [number, number][] = [[0, 0], [500, 0], [2000, 0], [2500, 0]];
    const w = graph(xy, [[0, 1, 3], [2, 3, 3]]);
    const out = followThoroughfares(w, [100, 60, 2400, 40], [1]);
    expect(out.segs).toEqual([0, 0, 2500, 0]);
  });

  it('a grid node far from any road still joins the network, from the nearest thoroughfare (issue #90)', () => {
    // A road along y = 0 from x = 0 to 3000; the grid link runs through open land 700 m north of it.
    const w = graph([[0, 0], [1500, 0], [3000, 0]], [[0, 1, 3], [1, 2, 3]]);
    expect(snapToThoroughfare(w, 100, 700)).toBe(-1); // beyond the usual 400 m
    const out = followThoroughfares(w, [100, 700, 2900, 700], [1]);
    expect(out.fallbacks).toMatchObject({ links: 0, of: 1, unsnapped: 0, unrouted: 0 });
    // Laid on the road itself: no corridor through the open land.
    for (let j = 1; j < out.segs.length; j += 2) expect(out.segs[j]).toBe(0);
    expect(km(out.segs)).toBeCloseTo(3, 5);
    // A node farther than the wide reach still has no street: the link stays straight and is counted so.
    const far = followThoroughfares(w, [100, 2500, 2900, 2500], [1]);
    expect(far.fallbacks).toMatchObject({ links: 1, of: 1, unsnapped: 1, unrouted: 0 });
    expect(far.segs).toEqual([100, 2500, 2900, 2500]);
  });

  it('a snap prefers the main network to a closer stub cut off from it (issue #90)', () => {
    // Main road y = 0 (nodes 0-2); a three-node arterial stub at y = 100 that no street joins to it.
    const xy: [number, number][] = [[0, 0], [1000, 0], [2000, 0], [900, 100], [1000, 100], [1100, 100]];
    const w = graph(xy, [[0, 1, 3], [1, 2, 3], [3, 4, 3], [4, 5, 3]]);
    expect(snapToThoroughfare(w, 1000, 90)).toBe(1); // the stub's node 4 is 10 m away; the main road wins at 90 m
    // Grid ends on both sides of the stub route along the main road instead of failing against the stub.
    const out = followThoroughfares(w, [50, 40, 1950, 40], [1]);
    expect(out.fallbacks).toMatchObject({ links: 0, unrouted: 0 });
    expect(km(out.segs)).toBeCloseTo(2, 5);
  });

  it('a link with no crossing nearby takes the long way round instead of a straight cut (issue #90)', () => {
    // Two parallel arterials joined only 3 km away: ends 400 m apart route 6.4 km round, past the usual search limit.
    const xy: [number, number][] = [[0, 0], [3000, 0], [0, 400], [3000, 400]];
    const w = graph(xy, [[0, 1, 3], [2, 3, 3], [1, 3, 3]]);
    const out = followThoroughfares(w, [0, 0, 0, 400], [1]);
    expect(out.fallbacks).toMatchObject({ links: 0, unrouted: 0 });
    expect(km(out.segs)).toBeCloseTo(6.4, 1);
  });

  it('slime mold joins attractors the streets do not (a straight link between the groups)', () => {
    const { d, s } = twoHubTown();
    // Cut the only streets between the hubs: A with P1, P2 with B, nothing between P1 and P2.
    d.walk = graph(XY, [[A, P1, 3], [P2, B, 3]], true, Int32Array.from(d.walk!.cellNode));
    const lines = slimeMold(d, s, 1, 'centers', 1);
    expect(touches(lines.segs, XY[A][0], XY[A][1])).toBe(true);
    expect(touches(lines.segs, XY[B][0], XY[B][1])).toBe(true);
    // The link runs from the street end beside one hub to the street end beside the other.
    expect(touches(lines.segs, XY[P1][0], XY[P1][1]) || touches(lines.segs, XY[A][0], XY[A][1])).toBe(true);
    expect(planNetwork(d, s, params(), 'slime').metrics.connected).toBe(1);
  });

  it('four-step and optimal transport lines in a street grid run along its arterial', () => {
    const d = town();
    const w = d.walk!;
    // Every fourth row and column is an arterial (400 m apart); every other street is local.
    const cls = new Uint8Array(w.targets.length);
    for (let v = 0; v < w.offsets.length - 1; v++)
      for (let k = w.offsets[v]; k < w.offsets[v + 1]; k++) {
        const u = w.targets[k], nx = 30;
        const sameRow = Math.floor(u / nx) === Math.floor(v / nx) && Math.floor(u / nx) % 4 === 0;
        const sameCol = u % nx === v % nx && (u % nx) % 4 === 0;
        cls[k] = sameRow || sameCol ? 3 : 1;
      }
    const s = snapshot(runSimulation(d, params()));
    const onArterial = (segs: number[]) => {
      let on = 0, all = 0;
      for (let j = 0; j < segs.length; j += 4) {
        const len = Math.hypot(segs[j + 2] - segs[j], segs[j + 3] - segs[j + 1]);
        all += len;
        const row = (y: number) => Math.round((y - 50) / 100) % 4 === 0;
        if ((Math.abs(segs[j + 1] - segs[j + 3]) < 1 && row(segs[j + 1])) ||
            (Math.abs(segs[j] - segs[j + 2]) < 1 && row(segs[j]))) on += len;
      }
      return on / all;
    };
    for (const gen of ['fourstep', 'ot'] as const) {
      const plain = planNetwork(d, s, params(), gen);
      const classed = planNetwork({ ...d, walk: { ...w, cls } }, s, params(), gen);
      expect(classed.segs.length).toBeGreaterThan(0);
      expect(onArterial(classed.segs)).toBeGreaterThan(0.5);
      expect(onArterial(classed.segs)).toBeGreaterThan(onArterial(plain.segs));
      expect(classed.metrics.km).toBeGreaterThan(0);
    }
  });
});

/** A vehicle layer from node coordinates and classed edges; `joined` lists the nodes that meet the walk graph. */
function roadLayer(xy: [number, number][], edges: Edge[], joined: number[]): RoadGraph {
  const g = graph(xy, edges);
  const walkNode = new Int32Array(xy.length).fill(-1);
  for (const v of joined) walkNode[v] = v;
  return { xy: g.xy, offsets: g.offsets, targets: g.targets, lengths: g.lengths, cls: g.cls!, walkNode };
}

describe('transit routes on the vehicle layer (issue #85)', () => {
  const hubs = (d: ReturnType<typeof town>) => {
    const s = snapshot(runSimulation(d, params()));
    s.centers = [
      { id: 'a', index: 0, name: 'A', tier: 'core', x: XY[A][0], y: XY[A][1], duPerAcre: 1, duPerAcreBefore: 1 },
      { id: 'b', index: 1, name: 'B', tier: 'town', x: XY[B][0], y: XY[B][1], duPerAcre: 1, duPerAcreBefore: 1 },
    ];
    return s;
  };
  /** Nodes the walk graph reaches from `from`. */
  const reach = (w: WalkGraph, from: number) => {
    const seen = new Set([from]);
    for (const v of seen) for (let k = w.offsets[v]; k < w.offsets[v + 1]; k++) seen.add(w.targets[k]);
    return seen;
  };

  it('uses a link only vehicles can take (foot=no); walking does not', () => {
    const d = town();
    // The walk graph lacks the link P1-P2 (foot=no); the vehicle layer has the whole arterial.
    d.walk = graph(XY, [[A, P1, 3], [P2, B, 3]], true, Int32Array.from(d.walk!.cellNode));
    const s = hubs(d);
    expect(reach(d.walk, A).has(B)).toBe(false); // pedestrians cannot get across
    const without = slimeMold(d, s, 1, 'centers', 1);
    expect(without.fallbacks!.links).toBe(1); // today: a straight link joins the pieces
    d.road = roadLayer(XY, [[A, P1, 3], [P1, P2, 3], [P2, B, 3]], [A, P1, P2, B]);
    const lines = slimeMold(d, s, 1, 'centers', 1);
    expect(lines.fallbacks).toEqual({ links: 0, of: 3 });
    expect(touches(lines.segs, XY[P1][0], XY[P1][1])).toBe(true);
    expect(touches(lines.segs, XY[P2][0], XY[P2][1])).toBe(true);
    expect(km(lines.segs)).toBeCloseTo(3, 3);
    expect(reach(d.walk, A).has(B)).toBe(false); // the layer did not touch the walk graph
    // Grid-generated lines follow the layer too, with no straight fallback.
    const out = followThoroughfares(d.road, [500, 1000, 2500, 1000], [1]);
    expect(out.fallbacks).toMatchObject({ links: 0, of: 1 });
    expect(km(out.segs)).toBeCloseTo(3, 3);
  });

  it('gives a motorway no stops except where it meets a walkable road', () => {
    const d = town();
    // A - M1 - M2 - B along a motorway 2 km long; A and B are interchanges (an arterial meets them),
    // M1 and M2 are motorway-only nodes.
    const xy: [number, number][] = [[500, 1000], [1200, 1000], [1800, 1000], [2500, 1000], [300, 1000], [2700, 1000]];
    const edges: Edge[] = [[4, 0, 3], [0, 1, 4], [1, 2, 4], [2, 3, 4], [3, 5, 3]];
    d.road = roadLayer(xy, edges, [0, 3, 4, 5]);
    const s = hubs(d);
    const stopAt = (stops: number[], x: number) => stops.some((v, j) => j % 2 === 0 && Math.abs(v - x) < 2);
    const net = planNetwork(d, s, params(), 'slime');
    expect(net.segs.length).toBeGreaterThan(0);
    expect(stopAt(net.stops, 500) && stopAt(net.stops, 2500)).toBe(true);
    expect(stopAt(net.stops, 1200) || stopAt(net.stops, 1800)).toBe(false);
    // Control: were the motorway nodes walkable, the 700 m spacing would put stops there.
    d.road = roadLayer(xy, edges, [0, 1, 2, 3, 4, 5]);
    const open = planNetwork(d, s, params(), 'slime');
    expect(stopAt(open.stops, 1200) || stopAt(open.stops, 1800)).toBe(true);
    // Lines may start only where a street is: never at a motorway-only node.
    expect(snapToThoroughfare(d.road, 1250, 1000, 300)).toBe(-1);
  });

  it('without the layer a repaired city routes on the walk graph, as before', () => {
    const { d, s } = twoHubTown();
    expect(d.road).toBeUndefined();
    const net = planNetwork(d, s, params(), 'slime');
    expect(net.metrics.km).toBeCloseTo(3, 3);
    expect(net.fallbacks).toEqual({ links: 0, of: 3 });
  });
});
