import * as THREE from 'three';
import { LineMaterial } from 'three/addons/lines/LineMaterial.js';
import { LineSegments2 } from 'three/addons/lines/LineSegments2.js';
import { LineSegmentsGeometry } from 'three/addons/lines/LineSegmentsGeometry.js';
import type { TransitNetwork } from '../sim/transport';
import { GENERATOR_COLORS } from './palette';
import type { Terrain } from './terrain';
import type { World } from './world';

/** Load classes: lines are drawn in five widths, thin for the quietest links. */
const CLASSES = 5;
/** Height (m) above the ground the network floats at; it is drawn over everything anyway. */
const LIFT = 8;

/**
 * The designed transit network, drawn over the scene like a transit map: lines in the
 * generator's color with a white halo, wider where they carry more; stops as white dots;
 * and what the generator was built from (zones, attractors or trip origins as squares
 * sized by weight; the destination as a ringed dot). Widths are in screen pixels, so it
 * reads the same from the whole region down to a few blocks.
 */
export class TransitLayer {
  private group = new THREE.Group();
  private shown: TransitNetwork | null = null;

  constructor(private world: World, private terrain: Terrain) {
    this.group.renderOrder = 20;
    world.scene.add(this.group);
  }

  /** Draw `net` (or nothing). Redraws only when the network or the terrain relief changes. */
  show(net: TransitNetwork | null, force = false): void {
    if (net === this.shown && !force) return;
    this.shown = net;
    this.clear();
    if (net) this.build(net);
    this.world.invalidate();
  }

  private clear(): void {
    for (const o of [...this.group.children]) {
      this.group.remove(o);
      const m = o as THREE.Mesh;
      m.geometry?.dispose();
      const mat = m.material as THREE.Material & { map?: THREE.Texture | null };
      mat?.map?.dispose();
      mat?.dispose();
    }
  }

  private at(x: number, y: number): THREE.Vector3 {
    return this.world.toScene(x, y, this.terrain.groundY(x, y) + LIFT);
  }

  private build(net: TransitNetwork): void {
    const color = new THREE.Color(GENERATOR_COLORS[net.generator]);
    const dpr = this.world.renderer.getPixelRatio();
    // --- lines, in load classes, halo first
    // Crosstown (ring) links in a lighter shade of the generator's color, so they read apart from spokes.
    const ringColor = color.clone().lerp(new THREE.Color(0xffffff), 0.45);
    const byClass: number[][] = Array.from({ length: 2 * CLASSES }, () => []);
    for (let e = 0; e < net.load.length; e++)
      byClass[Math.min(CLASSES - 1, Math.floor(net.load[e] * CLASSES)) + (net.ring?.[e] ? CLASSES : 0)].push(e);
    const width = (c: number) => 2 + 1.6 * (c % CLASSES);
    for (let c = 0; c < 2 * CLASSES; c++) {
      if (!byClass[c].length) continue;
      const pos = new Float32Array(byClass[c].length * 6);
      byClass[c].forEach((e, j) => {
        const a = this.at(net.segs[4 * e], net.segs[4 * e + 1]);
        const b = this.at(net.segs[4 * e + 2], net.segs[4 * e + 3]);
        pos.set([a.x, a.y, a.z, b.x, b.y, b.z], 6 * j);
      });
      for (const halo of [true, false]) {
        const geo = new LineSegmentsGeometry();
        geo.setPositions(pos);
        const mat = new LineMaterial({
          color: halo ? 0xffffff : c >= CLASSES ? ringColor : color, linewidth: width(c) + (halo ? 3 : 0), depthTest: false, depthWrite: false,
          transparent: true, opacity: halo ? 0.9 : 1,
        });
        const line = new LineSegments2(geo, mat);
        line.renderOrder = halo ? 20 : 21 + (c % CLASSES);
        line.frustumCulled = false;
        this.group.add(line);
      }
    }
    // --- inputs, then stops on top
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
    const square = field ? sprite('square', '#2b2238', null, 0.45) : sprite('square', GENERATOR_COLORS[net.generator], '#ffffff');
    sizes.forEach((s, k) => this.points(buckets[k], square, s * dpr, 30));
    this.points(Array.from({ length: net.stops.length / 2 }, (_, j) => this.at(net.stops[2 * j], net.stops[2 * j + 1])),
      sprite('ring', '#ffffff', GENERATOR_COLORS[net.generator]), 8 * dpr, 31);
    const dest = net.inputs.filter((p) => p.kind === 'destination').map((p) => this.at(p.x, p.y));
    // Where crosstown trips ride through the center, mark the core as their transfer point.
    if (!dest.length && net.core && net.metrics.throughCore > 0) dest.push(this.at(net.core.x, net.core.y));
    this.points(dest, sprite('target', '#ffffff', GENERATOR_COLORS[net.generator]), 22 * dpr, 32);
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

/** A small marker texture: a square, a ring (stop), or a ringed dot (destination). */
function sprite(kind: 'square' | 'ring' | 'target', fill: string, stroke: string | null, alpha = 1): THREE.Texture {
  const N = 64;
  const c = document.createElement('canvas');
  c.width = c.height = N;
  const ctx = c.getContext('2d')!;
  ctx.globalAlpha = alpha;
  ctx.fillStyle = fill;
  ctx.lineWidth = kind === 'square' ? 10 : 14;
  if (stroke) ctx.strokeStyle = stroke;
  if (kind === 'square') {
    ctx.fillRect(8, 8, N - 16, N - 16);
    if (stroke) ctx.strokeRect(8, 8, N - 16, N - 16);
  } else {
    ctx.beginPath();
    ctx.arc(N / 2, N / 2, N / 2 - 8, 0, Math.PI * 2);
    ctx.fill();
    if (stroke) ctx.stroke();
    if (kind === 'target' && stroke) {
      ctx.beginPath();
      ctx.arc(N / 2, N / 2, N / 7, 0, Math.PI * 2);
      ctx.fillStyle = stroke;
      ctx.fill();
    }
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}
