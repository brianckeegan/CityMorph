import { describe, expect, it } from 'vitest';
import { assemble, parseRoad, type Parts } from '../src/data/load';
import { buildNetwork, buildRoadNetwork } from '../src/live/graph';
import type { Feature } from '../src/live/osm';
import { runSimulation } from '../src/sim/model';
import { planNetwork, snapshot } from '../src/sim/transport';
import { params, town } from './fixtures';

function way(id: string, tags: Record<string, string>, line: number[], nodes: number[]): Feature {
  return { id, tags, rings: [], line, nodes, point: null };
}

// Three ways in a row: a residential street, a secondary road marked foot=no, a residential street.
//   1 --- 2 ======= 3 --- 4      (2 to 3 is the secondary road, foot=no)
const WAYS = [
  way('w1', { highway: 'residential' }, [0, 0, 500, 0], [1, 2]),
  way('w2', { highway: 'secondary', foot: 'no' }, [500, 0, 1500, 0], [2, 3]),
  way('w3', { highway: 'residential' }, [1500, 0, 2000, 0], [3, 4]),
];

const connected = (offsets: Uint32Array, targets: Uint32Array, a: number, b: number) => {
  const seen = new Set([a]);
  for (const v of seen) for (let k = offsets[v]; k < offsets[v + 1]; k++) seen.add(targets[k]);
  return seen.has(b);
};

describe('the vehicle layer of a live build (issue #85)', () => {
  it('carries a foot=no road that the walk graph leaves out', () => {
    const walk = buildNetwork(WAYS);
    const w2 = walk.index!.get(2)!, w3 = walk.index!.get(3)!;
    expect(connected(walk.offsets, walk.targets, w2, w3)).toBe(false); // walking cannot cross it
    const road = buildRoadNetwork(WAYS, walk);
    expect(road.offsets.length - 1).toBe(2); // the two ends of the secondary road; residential streets are not thoroughfares
    expect(Array.from(road.cls)).toEqual([2, 2]);
    expect(road.lengths[0]).toBeCloseTo(1000);
    // Each end meets the walk graph at the node it shares with the residential street.
    expect(Array.from(road.walkNode).sort()).toEqual([w2, w3].sort());
  });

  it('gives motorway-only nodes no walk node, but a ramp that meets a thoroughfare keeps one', () => {
    const ways = [
      ...WAYS,
      way('m1', { highway: 'motorway' }, [0, 400, 1000, 400], [10, 11]),
      way('m2', { highway: 'motorway_link' }, [1000, 400, 1500, 100], [11, 12]),
      way('m3', { highway: 'primary' }, [1500, 100, 1500, 0], [12, 3]),
    ];
    const walk = buildNetwork(ways);
    const road = buildRoadNetwork(ways, walk);
    // Nodes: 2, 3 (secondary), 10, 11, 12 (motorway and ramp), 3 again via the primary road.
    const byXy = (x: number, y: number) => {
      for (let k = 0; k < road.xy.length / 2; k++) if (road.xy[2 * k] === x && road.xy[2 * k + 1] === y) return k;
      return -1;
    };
    expect(road.walkNode[byXy(0, 400)]).toBe(-1); // a motorway end
    expect(road.walkNode[byXy(1000, 400)]).toBe(-1); // motorway to ramp: only motorway-class arcs
    expect(road.walkNode[byXy(1500, 100)]).toBeGreaterThanOrEqual(0); // the ramp meets the primary road (walk-snapped within 15 m or by id)
    expect(road.cls.includes(4)).toBe(true);
  });
});

describe('the vehicle layer in a bundle (issue #85)', () => {
  it('reads roadgraph.bin: coordinates, CSR, walk joins and classes, with lengths from the coordinates', () => {
    const xy = Float32Array.from([0, 0, 300, 400, 300, 1000]);
    const offsets = Uint32Array.from([0, 1, 3, 4]);
    const targets = Uint32Array.from([1, 0, 2, 1]);
    const walkNode = Int32Array.from([7, -1, 9]);
    const cls = Uint8Array.from([3, 3, 4, 4]);
    const parts = [xy, offsets, targets, walkNode, cls];
    const bytes = new Uint8Array(parts.reduce((t, a) => t + a.byteLength, 0));
    let o = 0;
    for (const a of parts) { bytes.set(new Uint8Array(a.buffer), o); o += a.byteLength; }
    const road = parseRoad(bytes.buffer, { nodes: 3, arcs: 4 });
    expect(Array.from(road.offsets)).toEqual([0, 1, 3, 4]);
    expect(Array.from(road.walkNode)).toEqual([7, -1, 9]);
    expect(Array.from(road.cls)).toEqual([3, 3, 4, 4]);
    expect(Array.from(road.lengths)).toEqual([500, 500, 600, 600]);
  });

  it('a bundle without the layer (before format 2) still loads and plans transit on the walk graph', () => {
    const d = town();
    const n = d.n;
    const names = d.manifest.fields;
    const cells = new Float32Array(names.length * n);
    names.forEach((k, i) => cells.set(d.fields[k as keyof typeof d.fields], i * n));
    expect(d.manifest.roadGraph).toBeUndefined();
    expect(d.manifest.formatVersion).toBeUndefined();
    const parts: Parts = {
      cellsBuf: cells.buffer, distBuf: d.centerDist.buffer as ArrayBuffer, hmBuf: new Uint16Array(4).buffer,
      walkBuf: null, roadBuf: null, layers: {} as Parts['layers'], basemap: {} as Parts['basemap'],
    };
    const b = assemble('x/', { ...d.manifest, heightmap: { w: 2, h: 2, res: 30, min: 0, scale: 0.1 } }, parts, Promise.resolve({} as never), Promise.resolve([]));
    expect(b.cells.road).toBeUndefined();
    expect(b.cells.n).toBe(n);
    // The same town with its walk graph still plans lines.
    const withWalk = { ...b.cells, walk: d.walk };
    const s = snapshot(runSimulation(withWalk, params()));
    expect(planNetwork(withWalk, s, params(), 'slime').segs.length).toBeGreaterThan(0);
  });
});
