import * as THREE from 'three';
import { LineMaterial } from 'three/addons/lines/LineMaterial.js';
import { LineSegments2 } from 'three/addons/lines/LineSegments2.js';
import { LineSegmentsGeometry } from 'three/addons/lines/LineSegmentsGeometry.js';
import { type Route, type RouteSet, routesOf } from '../sim/routes';
import type { TransitNetwork } from '../sim/transport';
import { TRANSIT_INK, TRANSIT_NEUTRAL, TRANSIT_ROUTE_COLORS, TRANSIT_WIDTHS as CLASS_WIDTHS } from './palette';
import { offsetRoutes } from './routeOffset';
import type { Terrain } from './terrain';
import type { World } from './world';

/** The halo around a line, and the dash pattern of a crosstown link, in screen pixels. */
const HALO = 2;
const DASH = 14, GAP = 6;
/** Height (m) above the ground the network floats at; it is drawn over everything anyway. */
const LIFT = 8;
/** The color a route is drawn in. */
export const routeColor = (r: Route) => (r.color >= 0 ? TRANSIT_ROUTE_COLORS[r.color] : TRANSIT_NEUTRAL);

/**
 * The designed transit network, drawn over the scene like a transit map (issue #158). One visual language for every
 * generator: the network is read into routes (`sim/routes.ts`), each in a color of its own from one palette (the
 * busiest six; the rest in a neutral), in one of five widths by load, crosstown links dashed, parallel routes offset
 * side by side, and the same symbols for a stop, a terminal and a transfer. The method is named by the legend, never
 * by the drawing. Lines keep to their streets and drape on the terrain, so they follow tilt and rotation. Also drawn
 * is what the generator was built from (zones, attractors or trip origins as squares sized by weight; the
 * destination as a ringed dot). Widths are in screen pixels, so it reads the same from the whole region down to a few
 * blocks; the sideways offset is recomputed as the zoom changes.
 */
export class TransitLayer {
  private group = new THREE.Group();
  private lines = new THREE.Group();
  private shown: TransitNetwork | null = null;
  private set: RouteSet | null = null;
  private labels = new Map<number, THREE.Texture>();
  private bucket = NaN;

  constructor(private world: World, private terrain: Terrain) {
    this.group.renderOrder = 20;
    this.group.add(this.lines);
    world.scene.add(this.group);
    // The offset between parallel routes is in meters at the current zoom: redo it when the zoom moves a half octave.
    world.onFrame(() => {
      if (!this.set) return;
      const b = this.zoomBucket();
      if (b !== this.bucket) this.buildLines(b);
    });
  }

  /** Draw `net` (or nothing). Redraws only when the network or the terrain relief changes. */
  show(net: TransitNetwork | null, force = false): void {
    if (net === this.shown && !force) return;
    this.shown = net;
    this.clear();
    this.set = net ? routesOf(net) : null;
    if (net) this.build(net);
    this.world.invalidate();
  }

  /** The routes on the map now (for the legend and for tests). */
  get routes(): RouteSet | null {
    return this.set;
  }

  private clear(): void {
    this.clearLines();
    for (const o of [...this.group.children]) {
      if (o === this.lines) continue;
      this.group.remove(o);
      const m = o as THREE.Mesh;
      m.geometry?.dispose();
      const mat = m.material as THREE.Material & { map?: THREE.Texture | null };
      mat?.map?.dispose();
      mat?.dispose();
    }
    for (const t of this.labels.values()) t.dispose();
    this.labels.clear();
    this.bucket = NaN;
  }

  private clearLines(): void {
    for (const o of [...this.lines.children]) {
      this.lines.remove(o);
      const m = o as THREE.Mesh;
      m.geometry?.dispose();
      (m.material as THREE.Material | undefined)?.dispose();
    }
  }

  private at(x: number, y: number): THREE.Vector3 {
    return this.world.toScene(x, y, this.terrain.groundY(x, y) + LIFT);
  }

  /** Meters per screen pixel at the camera's target, rounded to a half octave. */
  private zoomBucket(): number {
    const { camera, controls, renderer } = this.world;
    const h = renderer.domElement.clientHeight || 800;
    const mpp = (2 * camera.position.distanceTo(controls.target) * Math.tan((camera.fov * Math.PI) / 360)) / h;
    return Math.round(Math.log2(Math.max(mpp, 0.05)) * 2);
  }

  private build(net: TransitNetwork): void {
    const set = this.set!;
    const dpr = this.world.renderer.getPixelRatio();
    const ink = TRANSIT_INK;
    // --- what the generator was built from, then stops, on top of the lines
    let wmax = 0;
    for (const p of net.inputs) if (p.kind !== 'destination') wmax = Math.max(wmax, p.weight);
    const field = net.inputs.length > 200; // every home on the grid: a faint field of dots
    const sizes = field ? [3] : [9, 12, 15];
    const buckets: THREE.Vector3[][] = sizes.map(() => []);
    for (const p of net.inputs) {
      if (p.kind === 'destination') continue;
      const t = wmax > 0 ? Math.sqrt(p.weight / wmax) : 0.5;
      buckets[Math.min(sizes.length - 1, Math.floor(t * sizes.length))].push(this.at(p.x, p.y));
    }
    const square = field ? sprite('square', ink, null, 0.45) : sprite('square', TRANSIT_NEUTRAL, '#ffffff');
    sizes.forEach((s, k) => this.points(buckets[k], square, s * dpr, 30));
    // Stops, terminals and transfers share one set of symbols in every generator: a small ring, a larger one, and a larger
    // one still with a heavy ring where routes meet.
    const sizesBy = { stop: 8, terminal: 11, transfer: 14 } as const;
    for (const kind of ['stop', 'terminal', 'transfer'] as const) {
      const at = set.stops.filter((s) => s.kind === kind).map((s) => this.at(s.x, s.y));
      this.points(at, sprite(kind, '#ffffff', ink), sizesBy[kind] * dpr, 31 + (kind === 'transfer' ? 1 : 0));
    }
    const dest = net.inputs.filter((p) => p.kind === 'destination').map((p) => this.at(p.x, p.y));
    // Where crosstown trips ride through the center, mark the core as their transfer point.
    if (!dest.length && net.core && net.metrics.throughCore > 0) dest.push(this.at(net.core.x, net.core.y));
    this.points(dest, sprite('target', '#ffffff', ink), 22 * dpr, 33);
    for (const r of set.routes) if (r.color >= 0) this.labels.set(r.id, labelTexture(r.label, routeColor(r)));
    this.buildLines(this.zoomBucket());
  }

  /** The lines and the route labels, at the zoom `bucket` (half octaves of meters per pixel). */
  private buildLines(bucket: number): void {
    const set = this.set;
    if (!set) return;
    this.bucket = bucket;
    this.clearLines();
    const mpp = 2 ** (bucket / 2);
    const dpr = this.world.renderer.getPixelRatio();
    const width = (r: Route) => CLASS_WIDTHS[r.cls];
    const patterns = offsetRoutes(set, { widthPx: (id) => width(set.routes[id]), mpp });
    // One line object per color, class and dash, halo first, so every halo lies under every line.
    interface Group { color: string; cls: number; dashed: boolean; pos: number[] }
    const groups = new Map<string, Group>();
    for (const r of set.routes) {
      const color = routeColor(r);
      const key = `${color}|${r.cls}|${r.crosstown ? 1 : 0}`;
      let g = groups.get(key);
      if (!g) groups.set(key, (g = { color, cls: r.cls, dashed: r.crosstown, pos: [] }));
      for (const pat of patterns[r.id])
        for (let i = 0; i + 3 < pat.length; i += 2) {
          const a = this.at(pat[i], pat[i + 1]), b = this.at(pat[i + 2], pat[i + 3]);
          g.pos.push(a.x, a.y, a.z, b.x, b.y, b.z);
        }
    }
    const make = (g: Group, halo: boolean): LineSegments2 => {
      const geo = new LineSegmentsGeometry();
      geo.setPositions(g.pos);
      const mat = new LineMaterial({
        color: halo ? 0xffffff : new THREE.Color(g.color).getHex(), linewidth: CLASS_WIDTHS[g.cls] + (halo ? 2 * HALO : 0),
        depthTest: false, depthWrite: false, transparent: true, opacity: halo ? 0.9 : 1,
        dashed: !halo && g.dashed, dashSize: DASH * mpp, gapSize: GAP * mpp,
      });
      const line = new LineSegments2(geo, mat);
      if (!halo && g.dashed) line.computeLineDistances();
      // Halos at the bottom; then the neutral routes; then the colored ones; the wide ones under the narrow ones.
      line.renderOrder = halo ? 20 : (g.color === TRANSIT_NEUTRAL ? 21 : 26) + (CLASS_WIDTHS.length - 1 - g.cls);
      line.frustumCulled = false;
      return line;
    };
    const list = [...groups.values()].filter((g) => g.pos.length);
    for (const g of list) this.lines.add(make(g, true));
    for (const g of list) this.lines.add(make(g, false));
    // A label bubble on each colored route, at the middle of its longest pattern.
    for (const r of set.routes) {
      const tex = this.labels.get(r.id);
      if (!tex) continue;
      const mid = midpoint(patterns[r.id]);
      if (!mid) continue;
      const geo = new THREE.BufferGeometry().setFromPoints([this.at(mid[0], mid[1])]);
      const mat = new THREE.PointsMaterial({ size: 28 * dpr, sizeAttenuation: false, map: tex, transparent: true, depthTest: false, depthWrite: false, alphaTest: 0.05 });
      const pts = new THREE.Points(geo, mat);
      pts.renderOrder = 34;
      pts.frustumCulled = false;
      this.lines.add(pts);
    }
    this.world.invalidate();
  }

  private points(at: THREE.Vector3[], map: THREE.Texture, size: number, order: number): void {
    if (!at.length) { map.dispose(); return; }
    const geo = new THREE.BufferGeometry().setFromPoints(at);
    const mat = new THREE.PointsMaterial({
      size, sizeAttenuation: false, map, transparent: true, depthTest: false, depthWrite: false, alphaTest: 0.05,
    });
    const pts = new THREE.Points(geo, mat);
    pts.renderOrder = order;
    pts.frustumCulled = false;
    this.group.add(pts);
  }
}

/** The middle (by length) of the longest of a route's patterns. */
function midpoint(pats: number[][]): [number, number] | null {
  let best: number[] | null = null, bl = 0;
  for (const p of pats) {
    let l = 0;
    for (let i = 0; i + 3 < p.length; i += 2) l += Math.hypot(p[i + 2] - p[i], p[i + 3] - p[i + 1]);
    if (l > bl) { bl = l; best = p; }
  }
  if (!best) return null;
  let at = bl / 2;
  for (let i = 0; i + 3 < best.length; i += 2) {
    const l = Math.hypot(best[i + 2] - best[i], best[i + 3] - best[i + 1]);
    if (at <= l) { const t = l ? at / l : 0; return [best[i] + (best[i + 2] - best[i]) * t, best[i + 1] + (best[i + 3] - best[i + 1]) * t]; }
    at -= l;
  }
  return [best[0], best[1]];
}

/** A route's label: its name in a bubble of the route's color, with a white edge. */
function labelTexture(text: string, fill: string): THREE.Texture {
  const N = 64;
  const c = document.createElement('canvas');
  c.width = c.height = N;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = fill;
  ctx.strokeStyle = '#ffffff';
  ctx.lineWidth = 6;
  ctx.beginPath();
  ctx.roundRect(4, 14, N - 8, N - 28, 14);
  ctx.fill();
  ctx.stroke();
  const m = /^#(..)(..)(..)$/.exec(fill)!;
  const lum = (0.299 * parseInt(m[1], 16) + 0.587 * parseInt(m[2], 16) + 0.114 * parseInt(m[3], 16)) / 255;
  ctx.fillStyle = lum > 0.62 ? '#1f1a2b' : '#ffffff';
  ctx.font = 'bold 24px sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, N / 2, N / 2 + 1);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/** A small marker texture: a square, a stop's ring, a terminal's or a transfer's heavier one, or the core's ringed dot. */
export type MarkKind = 'square' | 'stop' | 'terminal' | 'transfer' | 'target';
function sprite(kind: MarkKind, fill: string, stroke: string | null, alpha = 1): THREE.Texture {
  const N = 64;
  const c = document.createElement('canvas');
  c.width = c.height = N;
  const ctx = c.getContext('2d')!;
  ctx.globalAlpha = alpha;
  ctx.fillStyle = fill;
  ctx.lineWidth = kind === 'square' ? 10 : kind === 'stop' ? 12 : kind === 'terminal' ? 16 : 14;
  if (stroke) ctx.strokeStyle = stroke;
  if (kind === 'square') {
    ctx.fillRect(8, 8, N - 16, N - 16);
    if (stroke) ctx.strokeRect(8, 8, N - 16, N - 16);
  } else {
    ctx.beginPath();
    ctx.arc(N / 2, N / 2, N / 2 - 8, 0, Math.PI * 2);
    ctx.fill();
    if (stroke) ctx.stroke();
    if ((kind === 'target' || kind === 'transfer') && stroke) {
      // the core's target and a transfer both have a dark center; the transfer's is smaller and its ring is wider
      ctx.beginPath();
      ctx.arc(N / 2, N / 2, kind === 'target' ? N / 7 : N / 9, 0, Math.PI * 2);
      ctx.fillStyle = stroke;
      ctx.fill();
    }
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}
