/**
 * Today's building footprints, indexed for placement (no WebGL): what a new building would land on, how much floor
 * area that holds, and which buildings must stay (issue #183).
 */
import type { Buildings } from '../data/load';
import { pointInRing, type Existing } from './placement';

const CELL = 50;
/** Floor-to-floor height (m) used to read storeys from a building's height. */
const STOREY = 3.3;

export class Footprints implements Existing {
  /** Per building: x0, y0, x1, y1. */
  private boxes: Float32Array;
  private hash = new Map<number, number[]>();
  /** Per building: the mean of its corners, footprint area (m2) and floor area (m2). */
  readonly cx: Float32Array;
  readonly cy: Float32Array;
  readonly area: Float32Array;
  private floor: Float32Array;
  /** The buildings no new building may replace; set by the caller for the plan shown. */
  keep: (b: number) => boolean = () => false;

  constructor(readonly data: Buildings) {
    const { coords, starts, heights } = data;
    const nb = starts.length;
    this.boxes = new Float32Array(nb * 4);
    this.cx = new Float32Array(nb);
    this.cy = new Float32Array(nb);
    this.area = new Float32Array(nb);
    this.floor = new Float32Array(nb);
    for (let b = 0; b < nb; b++) {
      const s = starts[b], e = this.end(b);
      let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity, sx = 0, sy = 0, a2 = 0;
      for (let v = s; v < e; v++) {
        const x = coords[v * 2], y = coords[v * 2 + 1], w = v + 1 < e ? v + 1 : s;
        x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y);
        sx += x; sy += y;
        a2 += x * coords[w * 2 + 1] - coords[w * 2] * y;
      }
      this.boxes.set([x0, y0, x1, y1], b * 4);
      this.cx[b] = sx / (e - s);
      this.cy[b] = sy / (e - s);
      this.area[b] = Math.abs(a2) / 2;
      this.floor[b] = this.area[b] * Math.max(1, Math.round(heights[b] / STOREY));
      for (let cx = Math.floor(x0 / CELL); cx <= Math.floor(x1 / CELL); cx++)
        for (let cy = Math.floor(y0 / CELL); cy <= Math.floor(y1 / CELL); cy++) {
          const k = this.key(cx, cy), list = this.hash.get(k);
          if (list) list.push(b);
          else this.hash.set(k, [b]);
        }
    }
  }

  private key(cx: number, cy: number): number {
    return cx * 100003 + cy;
  }

  private end(b: number): number {
    return b + 1 < this.data.starts.length ? this.data.starts[b + 1] : this.data.coords.length / 2;
  }

  floorOf(b: number): number {
    return this.floor[b];
  }

  keeps(b: number): boolean {
    return this.keep(b);
  }

  /** Buildings whose bounding box overlaps the box, each once. */
  near(x0: number, y0: number, x1: number, y1: number): number[] {
    const out: number[] = [];
    for (let cx = Math.floor(x0 / CELL); cx <= Math.floor(x1 / CELL); cx++)
      for (let cy = Math.floor(y0 / CELL); cy <= Math.floor(y1 / CELL); cy++)
        for (const b of this.hash.get(this.key(cx, cy)) ?? []) {
          const o = b * 4;
          if (x0 < this.boxes[o + 2] && x1 > this.boxes[o] && y0 < this.boxes[o + 3] && y1 > this.boxes[o + 1] && !out.includes(b)) out.push(b);
        }
    return out;
  }

  /** The share of `ring` (of `area` m2) that existing buildings cover, and their mean height (m), by building center. */
  inRing(ring: number[], area: number): { coverage: number; height: number } {
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (let v = 0; v < ring.length; v += 2) {
      x0 = Math.min(x0, ring[v]); x1 = Math.max(x1, ring[v]); y0 = Math.min(y0, ring[v + 1]); y1 = Math.max(y1, ring[v + 1]);
    }
    let n = 0, foot = 0, hs = 0;
    for (const b of this.near(x0, y0, x1, y1)) {
      if (this.area[b] === 0 || !pointInRing(this.cx[b], this.cy[b], ring)) continue;
      n++;
      hs += this.data.heights[b];
      foot += this.area[b];
    }
    return { coverage: area > 0 ? foot / area : 0, height: n ? hs / n : 0 };
  }

  anyFootprint(x0: number, y0: number, x1: number, y1: number, hit: (coords: ArrayLike<number>, from: number, to: number, b: number) => boolean): boolean {
    return this.near(x0, y0, x1, y1).some((b) => hit(this.data.coords, this.data.starts[b], this.end(b), b));
  }
}
