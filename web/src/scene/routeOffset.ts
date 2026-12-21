import type { RouteSet } from '../sim/routes';

/**
 * Parallel routes, side by side (issue #158). Routes in this app run on streets, and two of them often run a block
 * or two apart or share a corridor, so at the map's zoom their wide lines draw on top of one another. This nudges
 * the points of each route sideways, apart from the points of other nearby, parallel routes, until their strips of
 * the given pixel width sit next to each other with a hairline between. Presentation only: the network is not touched.
 *
 * Points that meet another route (junctions, stops, route ends) stay where they are, and the push eases in over a
 * ramp on either side, so a route swings out of a bundle and back into its junction the way a metro map does.
 * `mpp` is meters per screen pixel, so the offset follows the zoom: the caller rebuilds as the camera moves.
 */
export interface OffsetOptions {
  /** Line width in pixels for each route id. */
  widthPx: (route: number) => number;
  /** Meters per screen pixel at the current zoom. */
  mpp: number;
  /** The most any point moves (m). */
  maxShift?: number;
}

interface Pt { x: number; y: number; ox: number; oy: number; tx: number; ty: number; r: number; w: number }

const GAP_PX = 2; // the strips' halos touch; this leaves the hairline between them
const ITER = 8;

/** Offset patterns for every route: `result[route][pattern]` is a flat [x, y, ...] polyline (densified). */
export function offsetRoutes(set: RouteSet, opt: OffsetOptions): number[][][] {
  const { mpp } = opt;
  let widest = 0;
  for (const r of set.routes) widest = Math.max(widest, opt.widthPx(r.id));
  const maxSep = Math.min(220, (widest + GAP_PX) * mpp);
  const maxShift = opt.maxShift ?? maxSep * 1.5;
  const step = Math.max(30, Math.min(80, maxSep / 3));
  const ramp = Math.max(150, 3 * maxSep);

  // Densify, and note which points are pinned (route ends, and anywhere a stop or junction is).
  const lines: { pts: Pt[]; pin: boolean[] }[][] = [];
  const all: Pt[] = [];
  for (const rt of set.routes) {
    const per: { pts: Pt[]; pin: boolean[] }[] = [];
    for (const pat of rt.patterns) {
      const pts: Pt[] = [], pin: boolean[] = [];
      const add = (x: number, y: number, pinned: boolean) => {
        pts.push({ x, y, ox: x, oy: y, tx: 0, ty: 0, r: rt.id, w: opt.widthPx(rt.id) });
        pin.push(pinned);
      };
      const m = pat.length / 2;
      for (let i = 0; i + 1 < m; i++) {
        const x0 = pat[2 * i], y0 = pat[2 * i + 1], x1 = pat[2 * i + 2], y1 = pat[2 * i + 3];
        const n = Math.max(1, Math.ceil(Math.hypot(x1 - x0, y1 - y0) / step));
        for (let k = 0; k < n; k++) add(x0 + ((x1 - x0) * k) / n, y0 + ((y1 - y0) * k) / n, i === 0 && k === 0);
      }
      if (m) add(pat[2 * m - 2], pat[2 * m - 1], true);
      // a polyline's own vertices at a stop are pinned too
      for (let i = 0; i < pts.length; i++)
        if (!pin[i] && set.stops.some((s) => Math.abs(s.x - pts[i].x) < 3 && Math.abs(s.y - pts[i].y) < 3)) pin[i] = true;
      // canonical tangent: the same sign for a route and one running the other way
      for (let i = 0; i < pts.length; i++) {
        const a = pts[Math.max(0, i - 1)], b = pts[Math.min(pts.length - 1, i + 1)];
        let tx = b.ox - a.ox, ty = b.oy - a.oy;
        const l = Math.hypot(tx, ty) || 1;
        tx /= l; ty /= l;
        if (tx < -1e-9 || (Math.abs(tx) <= 1e-9 && ty < 0)) { tx = -tx; ty = -ty; }
        pts[i].tx = tx; pts[i].ty = ty;
      }
      per.push({ pts, pin });
      all.push(...pts);
    }
    lines.push(per);
  }

  // How far each point is, along its line, from the nearest pinned point: the push ramps up from zero there.
  const weight = new Map<Pt, number>();
  for (const per of lines) for (const { pts, pin } of per) {
    const d = new Array<number>(pts.length).fill(Infinity);
    for (let i = 0; i < pts.length; i++) if (pin[i]) d[i] = 0;
    for (let i = 1; i < pts.length; i++) d[i] = Math.min(d[i], d[i - 1] + Math.hypot(pts[i].ox - pts[i - 1].ox, pts[i].oy - pts[i - 1].oy));
    for (let i = pts.length - 2; i >= 0; i--) d[i] = Math.min(d[i], d[i + 1] + Math.hypot(pts[i].ox - pts[i + 1].ox, pts[i].oy - pts[i + 1].oy));
    pts.forEach((p, i) => weight.set(p, Math.min(1, d[i] / ramp)));
  }

  if (set.routes.length > 1) {
    const cell = Math.max(maxSep, 1);
    for (let it = 0; it < ITER; it++) {
      const hash = new Map<string, Pt[]>();
      for (const p of all) {
        const k = `${Math.floor(p.x / cell)},${Math.floor(p.y / cell)}`;
        const l = hash.get(k);
        if (l) l.push(p); else hash.set(k, [p]);
      }
      const push = new Map<Pt, number>();
      for (const p of all) {
        const wgt = weight.get(p)!;
        if (wgt <= 0) continue;
        const nxn = -p.ty, nyn = p.tx; // canonical left normal
        let up = 0, down = 0; // the strongest push toward each side of the line, from the neighbors beside it
        const cx = Math.floor(p.x / cell), cy = Math.floor(p.y / cell);
        for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++)
          for (const q of hash.get(`${cx + dx},${cy + dy}`) ?? []) {
            if (q.r === p.r) continue;
            if (Math.abs(p.tx * q.tx + p.ty * q.ty) < 0.7) continue; // crossing, not running alongside
            const sep = ((p.w + q.w) / 2 + GAP_PX) * mpp;
            const vx = p.x - q.x, vy = p.y - q.y;
            const lat = vx * nxn + vy * nyn, lon = vx * p.tx + vy * p.ty;
            if (Math.abs(lon) >= sep || Math.abs(lat) >= sep) continue;
            // lat > 0: I am on q's left, so it pushes me further left (along the normal)
            const side = Math.abs(lat) < 0.5 ? (p.r < q.r ? 1 : -1) : Math.sign(lat);
            const need = (sep - Math.abs(lat)) / 2;
            if (side > 0) up = Math.max(up, need); else down = Math.max(down, need);
          }
        push.set(p, (up - down) * wgt);
      }
      for (const [p, s] of push) {
        const nxn = -p.ty, nyn = p.tx;
        p.x += nxn * s; p.y += nyn * s;
        const dx = p.x - p.ox, dy = p.y - p.oy, d = Math.hypot(dx, dy);
        if (d > maxShift) { p.x = p.ox + (dx / d) * maxShift; p.y = p.oy + (dy / d) * maxShift; }
      }
      // keep each route's shift smooth along its length, and fixed at the pinned points
      for (const per of lines) for (const { pts, pin } of per) {
        const sx = pts.map((p) => p.x - p.ox), sy = pts.map((p) => p.y - p.oy);
        for (let i = 1; i + 1 < pts.length; i++) {
          if (pin[i]) { pts[i].x = pts[i].ox; pts[i].y = pts[i].oy; continue; }
          pts[i].x = pts[i].ox + 0.25 * sx[i - 1] + 0.5 * sx[i] + 0.25 * sx[i + 1];
          pts[i].y = pts[i].oy + 0.25 * sy[i - 1] + 0.5 * sy[i] + 0.25 * sy[i + 1];
        }
      }
    }
  }
  return lines.map((per) => per.map(({ pts }) => pts.flatMap((p) => [p.x, p.y])));
}
