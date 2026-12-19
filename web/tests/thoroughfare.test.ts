import { describe, expect, it } from 'vitest';
import { runSimulation } from '../src/sim/model';
import { planNetwork, slimeMold, snapshot } from '../src/sim/transport';
import { CLASS_COST, Router, followThoroughfares, snapToThoroughfare } from '../src/sim/thoroughfare';
import type { ChosenCenter, WalkGraph } from '../src/types';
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
