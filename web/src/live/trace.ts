/**
 * Outlines of the set pixels of a raster mask, as polygons (outer ring plus holes). Used for map
 * layers that must be unions (open space, flood zones) and for street-enclosed blocks.
 */
import { type Ring, pointInRing, ringArea, simplifyLine } from './geo';

/**
 * Directed pixel-edge loops with the set pixels on the left (counterclockwise outers, clockwise holes).
 * Pixels that touch only at a corner stay separate pieces. Coordinates are meters.
 */
export function traceLoops(mask: Uint8Array, w: number, h: number, res: number): Ring[] {
  const W = w + 1;
  const outs = new Map<number, number[]>(); // start vertex -> end vertices
  const add = (a: number, b: number) => {
    const l = outs.get(a);
    if (l) l.push(b); else outs.set(a, [b]);
  };
  const on = (c: number, r: number) => c >= 0 && r >= 0 && c < w && r < h && mask[r * w + c] !== 0;
  for (let r = 0; r < h; r++)
    for (let c = 0; c < w; c++) {
      if (!mask[r * w + c]) continue;
      if (!on(c, r - 1)) add(r * W + c, r * W + c + 1); // south side, heading east
      if (!on(c + 1, r)) add(r * W + c + 1, (r + 1) * W + c + 1); // east side, heading north
      if (!on(c, r + 1)) add((r + 1) * W + c + 1, (r + 1) * W + c); // north side, heading west
      if (!on(c - 1, r)) add((r + 1) * W + c, r * W + c); // west side, heading south
    }
  const loops: Ring[] = [];
  for (const [start, ends] of outs) {
    while (ends.length) {
      const ring: Ring = [];
      let a = start;
      let b = ends.pop()!;
      for (;;) {
        ring.push((a % W) * res, Math.floor(a / W) * res);
        if (b === start) break;
        const next = outs.get(b)!;
        let k = 0;
        if (next.length > 1) {
          // Two ways out at a pinch point: turn left, which keeps pieces that only touch at a corner apart.
          const dx = (b % W) - (a % W), dy = Math.floor(b / W) - Math.floor(a / W);
          k = next.findIndex((n) => dx * (Math.floor(n / W) - Math.floor(b / W)) - dy * ((n % W) - (b % W)) > 0);
          if (k < 0) k = 0;
        }
        a = b;
        b = next.splice(k, 1)[0];
      }
      loops.push(ring);
    }
  }
  return loops;
}

/** Drop collinear points of a closed loop and simplify it; returns null when it collapses. */
export function simplifyLoop(ring: Ring, tol: number): Ring | null {
  const closed = ring.concat(ring[0], ring[1]);
  const s = simplifyLine(closed, tol);
  const out = s.slice(0, -2);
  return out.length >= 6 ? out : null;
}

/** Polygons [outer, ...holes] from a mask, outers at least `minArea` m2, outlines simplified to `tol` m. */
export function maskPolygons(mask: Uint8Array, w: number, h: number, res: number, minArea: number, tol: number): Ring[][] {
  const outers: { ring: Ring; area: number; holes: Ring[] }[] = [];
  const holes: Ring[] = [];
  for (const loop of traceLoops(mask, w, h, res)) {
    const a = ringArea(loop);
    if (a > 0) {
      if (a < minArea) continue;
      const s = simplifyLoop(loop, tol);
      if (s) outers.push({ ring: s, area: a, holes: [] });
    } else if (-a >= minArea * 0.5) {
      const s = simplifyLoop(loop, tol);
      if (s) holes.push(s);
    }
  }
  outers.sort((p, q) => p.area - q.area);
  for (const hole of holes) {
    const owner = outers.find((o) => pointInRing(hole[0], hole[1], o.ring) || pointInRing((hole[0] + hole[2]) / 2 + 1e-3, (hole[1] + hole[3]) / 2 + 1e-3, o.ring));
    if (owner) owner.holes.push(hole);
  }
  return outers.map((o) => [o.ring, ...o.holes]);
}

/** Blocks: outer rings only, area within [minArea, maxArea]. */
export function maskBlocks(mask: Uint8Array, w: number, h: number, res: number, minArea: number, maxArea: number, tol: number): Ring[] {
  const out: Ring[] = [];
  for (const loop of traceLoops(mask, w, h, res)) {
    const a = ringArea(loop);
    if (a < minArea || a > maxArea) continue;
    const s = simplifyLoop(loop, tol);
    if (s) out.push(s.concat(s[0], s[1])); // blocks.json rings are closed
  }
  return out;
}
