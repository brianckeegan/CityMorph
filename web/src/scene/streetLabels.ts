/**
 * Street-name labels for major thoroughfares: pure geometry (no WebGL, no DOM) so it can be tested.
 *
 * Newer bundles carry a `roadNames` layer (merged, named polylines with OSM `name` and `ref`):
 * `piecesFromRoadNames` turns it into pieces. Older bundles carry road geometry by class
 * (layers.json) and, per cell, the index of the nearest named street (cells.bin `street` + manifest
 * `streetNames`), but not the name of each road: `derivePieces` joins the two, walking every
 * arterial and collector polyline, reading the street id of the cells it crosses, and cutting the
 * line into named runs. `anchorsFor` picks where along a run a label can sit, and `selectLabels`
 * chooses which of the projected candidates to draw.
 */

export type RoadClass = 'arterial' | 'collector';

/** A named stretch of road: flat [x0, y0, x1, y1, ...] in local meters. */
export interface RoadPiece {
  name: string;
  cls: RoadClass;
  pts: number[];
  length: number;
}

export interface StreetSource {
  roads: Partial<Record<RoadClass, number[][]>>;
  cellSize: number;
  nx: number;
  ny: number;
  street: ArrayLike<number> | undefined;
  streetNames: string[] | undefined;
}

/** Sampling step (m) along a road when reading street ids. */
export const SAMPLE_STEP = 40;
/** Shortest named run kept as a label candidate (m). */
export const MIN_PIECE = 300;
/** Pieces of one street whose ends meet within this distance (m) are joined. */
const JOIN_GAP = 40;
/** Votes are taken over this many samples either side of a sample. */
const VOTE_RADIUS = 3;

function polylineLength(p: number[]): number {
  let s = 0;
  for (let i = 2; i < p.length; i += 2) s += Math.hypot(p[i] - p[i - 2], p[i + 1] - p[i - 1]);
  return s;
}

/** Points every `step` meters along a polyline (first and last vertex included). */
export function resample(p: number[], step: number): number[] {
  const out = [p[0], p[1]];
  let carry = 0;
  for (let i = 2; i < p.length; i += 2) {
    const ax = p[i - 2], ay = p[i - 1], dx = p[i] - ax, dy = p[i + 1] - ay;
    const len = Math.hypot(dx, dy);
    if (len === 0) continue;
    let t = step - carry;
    while (t <= len) {
      out.push(ax + (dx * t) / len, ay + (dy * t) / len);
      t += step;
    }
    carry = len - (t - step);
  }
  const n = out.length;
  if (out[n - 2] !== p[p.length - 2] || out[n - 1] !== p[p.length - 1]) out.push(p[p.length - 2], p[p.length - 1]);
  return out;
}

/** One entry of the bundle's `roadNames` layer: a merged polyline with its OSM name and/or route number. */
export interface RoadName {
  name: string | null;
  ref: string | null;
  cls: RoadClass;
  xy: number[];
}

/** The label text of a road: "Name (REF)", the name alone, or the route number of an unnamed road. */
export function roadLabel(name: string | null | undefined, ref: string | null | undefined): string {
  if (name && ref && !name.includes(ref)) return `${name} (${ref})`;
  return name || ref || '';
}

/** Label pieces from the bundle's `roadNames` layer, longest first. */
export function piecesFromRoadNames(names: readonly RoadName[], minLength = MIN_PIECE): RoadPiece[] {
  const out: RoadPiece[] = [];
  for (const r of names) {
    const name = roadLabel(r.name, r.ref);
    if (!name || r.xy.length < 4) continue;
    const length = polylineLength(r.xy);
    if (length >= minLength) out.push({ name, cls: r.cls, pts: r.xy, length });
  }
  return out.sort((p, q) => q.length - p.length);
}

/** Cut each arterial and collector line into runs of one street name. */
export function derivePieces(src: StreetSource, minLength = MIN_PIECE): RoadPiece[] {
  const { street, streetNames, cellSize, nx, ny } = src;
  if (!street || !streetNames?.length) return [];
  const idAt = (x: number, y: number): number => {
    const c = Math.floor(x / cellSize), r = Math.floor(y / cellSize);
    if (c < 0 || r < 0 || c >= nx || r >= ny) return -1;
    const id = street[r * nx + c];
    return id >= 0 && streetNames[id] ? id : -1;
  };
  const found: RoadPiece[] = [];
  for (const cls of ['arterial', 'collector'] as const) {
    for (const line of src.roads[cls] ?? []) {
      if (line.length < 4 || polylineLength(line) < minLength) continue;
      const pts = resample(line, SAMPLE_STEP);
      const n = pts.length / 2;
      const raw = Array.from({ length: n }, (_, k) => idAt(pts[2 * k], pts[2 * k + 1]));
      // Majority vote in a window, so a cell nearer to a side street does not split the road.
      const vote = raw.map((_, k) => {
        const tally = new Map<number, number>();
        for (let j = Math.max(0, k - VOTE_RADIUS); j <= Math.min(n - 1, k + VOTE_RADIUS); j++)
          if (raw[j] >= 0) tally.set(raw[j], (tally.get(raw[j]) ?? 0) + 1);
        let best = -1, bc = 0;
        for (const [id, c] of tally) if (c > bc || (c === bc && id === raw[k])) { best = id; bc = c; }
        return best;
      });
      // Samples with no street continue the previous run.
      for (let k = 1; k < n; k++) if (vote[k] < 0) vote[k] = vote[k - 1];
      for (let k = n - 2; k >= 0; k--) if (vote[k] < 0) vote[k] = vote[k + 1];
      let start = 0;
      for (let k = 1; k <= n; k++) {
        if (k < n && vote[k] === vote[start]) continue;
        if (vote[start] >= 0 && k - start >= 2) {
          const run = pts.slice(2 * start, 2 * k);
          const length = polylineLength(run);
          if (length >= minLength) found.push({ name: streetNames[vote[start]], cls, pts: run, length });
        }
        start = k;
      }
    }
  }
  return joinPieces(found);
}

/** Join pieces of the same street and class whose ends meet. */
export function joinPieces(pieces: RoadPiece[]): RoadPiece[] {
  const live = pieces.map((p) => ({ ...p, pts: p.pts.slice() }));
  const done: RoadPiece[] = [];
  const key = (p: RoadPiece) => `${p.cls}|${p.name}`;
  const groups = new Map<string, typeof live>();
  for (const p of live) groups.set(key(p), [...(groups.get(key(p)) ?? []), p]);
  for (const group of groups.values()) {
    let merged = true;
    while (merged) {
      merged = false;
      outer: for (let i = 0; i < group.length; i++)
        for (let j = i + 1; j < group.length; j++) {
          const a = group[i], b = group[j];
          const e = (p: number[], end: boolean) => (end ? [p[p.length - 2], p[p.length - 1]] : [p[0], p[1]]);
          for (const [ae, be] of [[true, false], [true, true], [false, false], [false, true]] as const) {
            const pa = e(a.pts, ae), pb = e(b.pts, be);
            if (Math.hypot(pa[0] - pb[0], pa[1] - pb[1]) > JOIN_GAP) continue;
            const pair = (p: number[]) => { const r: number[] = []; for (let k = p.length - 2; k >= 0; k -= 2) r.push(p[k], p[k + 1]); return r; };
            const first = ae ? a.pts : pair(a.pts);
            const second = be ? pair(b.pts) : b.pts;
            a.pts = [...first, ...second];
            a.length = polylineLength(a.pts);
            group.splice(j, 1);
            merged = true;
            break outer;
          }
        }
    }
    done.push(...group);
  }
  return done.sort((p, q) => q.length - p.length);
}

/** A place a label can sit: a point on a road and the road's direction there (unit vector). */
export interface Anchor {
  id: number;
  name: string;
  cls: RoadClass;
  x: number;
  y: number;
  tx: number;
  ty: number;
  /** Length (m) of the whole named piece this anchor belongs to. */
  pieceLength: number;
}

/** Spacing (m) between repeated labels on a long road. */
export const REPEAT = 1800;
/** Window (m) over which a road must be straight for a label to sit on it. */
const STRAIGHT_WINDOW = 120;

function pointAt(p: number[], s: number): [number, number, number] {
  let acc = 0;
  for (let i = 2; i < p.length; i += 2) {
    const len = Math.hypot(p[i] - p[i - 2], p[i + 1] - p[i - 1]);
    if (acc + len >= s || i === p.length - 2) {
      const t = len ? Math.min(1, Math.max(0, (s - acc) / len)) : 0;
      return [p[i - 2] + (p[i] - p[i - 2]) * t, p[i - 1] + (p[i + 1] - p[i - 1]) * t, len ? Math.atan2(p[i + 1] - p[i - 1], p[i] - p[i - 2]) : 0];
    }
    acc += len;
  }
  return [p[0], p[1], 0];
}

/** Turn (radians, absolute) of the road across a window centered at arc length s. */
function bendAt(p: number[], s: number, w: number): number {
  const a = pointAt(p, s - w / 2), b = pointAt(p, s), c = pointAt(p, s + w / 2);
  const d1 = Math.atan2(b[1] - a[1], b[0] - a[0]), d2 = Math.atan2(c[1] - b[1], c[0] - b[0]);
  return Math.abs(Math.atan2(Math.sin(d2 - d1), Math.cos(d2 - d1)));
}

/** Label spots along a piece: one per REPEAT meters, each nudged to the straightest nearby stretch. */
export function anchorsFor(piece: RoadPiece, firstId: number, repeat = REPEAT): Anchor[] {
  const n = Math.max(1, Math.round(piece.length / repeat));
  const seg = piece.length / n;
  const out: Anchor[] = [];
  for (let i = 0; i < n; i++) {
    const mid = (i + 0.5) * seg;
    let best = mid, bendBest = Infinity;
    for (let off = -0.25 * seg; off <= 0.25 * seg + 1e-6; off += 40) {
      const s = Math.min(piece.length - STRAIGHT_WINDOW / 2, Math.max(STRAIGHT_WINDOW / 2, mid + off));
      const b = bendAt(piece.pts, s, STRAIGHT_WINDOW) + Math.abs(off) / seg * 0.05;
      if (b < bendBest) { bendBest = b; best = s; }
    }
    const [x, y] = pointAt(piece.pts, best);
    const a = pointAt(piece.pts, best - STRAIGHT_WINDOW / 2), c = pointAt(piece.pts, best + STRAIGHT_WINDOW / 2);
    const len = Math.hypot(c[0] - a[0], c[1] - a[1]) || 1;
    out.push({
      id: firstId + i, name: piece.name, cls: piece.cls, x, y,
      tx: (c[0] - a[0]) / len, ty: (c[1] - a[1]) / len, pieceLength: piece.length,
    });
  }
  return out;
}

/** Every anchor for a set of pieces, ids running from 0. */
export function allAnchors(pieces: RoadPiece[]): Anchor[] {
  const out: Anchor[] = [];
  for (const p of pieces) out.push(...anchorsFor(p, out.length));
  return out;
}

/**
 * A text angle in degrees, in (-90, 90], from a line direction: text along a road never runs
 * upside down. `deg` is any angle (screen convention: clockwise positive).
 */
export function uprightAngle(deg: number): number {
  let a = ((deg % 360) + 360) % 360; // [0, 360)
  if (a > 180) a -= 360; // (-180, 180]
  if (a > 90) a -= 180;
  else if (a <= -90) a += 180;
  return a;
}

// ------------------------------------------------------------------------------ declutter

/** An oriented screen box: center, size and rotation in radians. */
export interface Obb { cx: number; cy: number; w: number; h: number; rot: number }

/** Separating-axis overlap test for two oriented boxes. */
export function obbOverlap(a: Obb, b: Obb, pad = 0): boolean {
  const axes: [number, number][] = [
    [Math.cos(a.rot), Math.sin(a.rot)], [-Math.sin(a.rot), Math.cos(a.rot)],
    [Math.cos(b.rot), Math.sin(b.rot)], [-Math.sin(b.rot), Math.cos(b.rot)],
  ];
  const radius = (o: Obb, ax: number, ay: number) =>
    (Math.abs(ax * Math.cos(o.rot) + ay * Math.sin(o.rot)) * o.w + Math.abs(-ax * Math.sin(o.rot) + ay * Math.cos(o.rot)) * o.h) / 2;
  const dx = b.cx - a.cx, dy = b.cy - a.cy;
  for (const [ax, ay] of axes)
    if (Math.abs(dx * ax + dy * ay) > radius(a, ax, ay) + radius(b, ax, ay) + pad) return false;
  return true;
}

/** An anchor placed on screen. */
export interface Projected {
  id: number;
  name: string;
  cls: RoadClass;
  /** Screen position (px) and text angle (degrees, clockwise, already upright). */
  x: number;
  y: number;
  angle: number;
  /** Label size (px). */
  w: number;
  h: number;
  /** Length (px) of the road piece on screen, to see that the text fits along it. */
  roadPx: number;
  pieceLength: number;
}

export interface SelectOptions {
  /** Boxes already taken (center labels). */
  blockers: Obb[];
  /** Most labels shown. */
  max: number;
  /** Two labels of one street must be at least this many px apart. */
  sameStreetGap: number;
  /** Ids drawn last time: they keep their place against newcomers of equal rank, so labels do not flicker. */
  previous?: ReadonlySet<number>;
  /** Classes allowed, and the shortest piece (m) by class. */
  minPiece: Record<RoadClass, number>;
}

/**
 * Greedy declutter in priority order (arterial before collector, labels drawn before, then longer
 * roads first). A label is skipped when it overlaps one chosen already or a blocker, when it
 * repeats a street too near, or when the road is too short on screen to carry the text.
 */
export function selectLabels(cands: Projected[], o: SelectOptions): Projected[] {
  const rank = (c: Projected) => (c.cls === 'arterial' ? 0 : 1);
  const order = cands
    .filter((c) => c.pieceLength >= o.minPiece[c.cls] && c.roadPx >= c.w * 1.1)
    .sort((a, b) =>
      rank(a) - rank(b)
      || Number(o.previous?.has(b.id) ?? false) - Number(o.previous?.has(a.id) ?? false)
      || b.pieceLength - a.pieceLength || a.id - b.id);
  const chosen: Projected[] = [];
  const boxes: Obb[] = [...o.blockers];
  for (const c of order) {
    if (chosen.length >= o.max) break;
    if (chosen.some((p) => p.name === c.name && Math.hypot(p.x - c.x, p.y - c.y) < o.sameStreetGap)) continue;
    const box: Obb = { cx: c.x, cy: c.y, w: c.w, h: c.h, rot: (c.angle * Math.PI) / 180 };
    if (boxes.some((b) => obbOverlap(box, b, 3))) continue;
    boxes.push(box);
    chosen.push(c);
  }
  return chosen;
}

/** Zoom bands by camera distance (m): few labels on the whole city, more as the view closes in. */
export interface Band { max: number; minPiece: Record<RoadClass, number>; sameStreetGap: number }

export function bandFor(distance: number): Band {
  if (distance > 9000) return { max: 12, minPiece: { arterial: 2500, collector: Infinity }, sameStreetGap: 520 };
  if (distance > 4500) return { max: 28, minPiece: { arterial: 900, collector: Infinity }, sameStreetGap: 420 };
  return { max: 60, minPiece: { arterial: MIN_PIECE, collector: 700 }, sameStreetGap: 340 };
}

/** Approximate label width (px) at 11 px type. */
export function labelWidth(name: string): number {
  return Math.round(name.length * 6.4 + 8);
}
export const LABEL_HEIGHT = 14;

/** Street names show when the layer is on and today's streets are on the map: always on Today, and
 *  on the repair plan; a clean slate or grown city has none of them. */
export function streetNamesShown(layerOn: boolean, plan: string | undefined, epoch: 'today' | 'proposed'): boolean {
  return layerOn && (epoch === 'today' || plan === undefined || plan === 'repair');
}
