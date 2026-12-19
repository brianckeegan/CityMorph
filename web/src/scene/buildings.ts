import * as THREE from 'three';
import type { Buildings, CityBundle } from '../data/load';
import type { SimResult } from '../types';
import { ZONE_COLORS } from './palette';
import type { Terrain } from './terrain';
import type { World } from './world';

/** Existing OSM building footprints, extruded and merged into one mesh. */
export class ExistingBuildings {
  mesh: THREE.Mesh | null = null;
  /** Bounding boxes on a 50 m hash, so new massings can avoid existing structures. */
  readonly hash = new Map<number, number[]>();
  private boxes: Float32Array = new Float32Array(0);

  constructor(private world: World, private terrain: Terrain, private data: Buildings) {
    this.indexBoxes();
  }

  private key(cx: number, cy: number) {
    return cx * 100003 + cy;
  }

  private indexBoxes(): void {
    const { coords, starts } = this.data;
    const nb = starts.length;
    this.boxes = new Float32Array(nb * 4);
    for (let b = 0; b < nb; b++) {
      const s = starts[b], e = b + 1 < nb ? starts[b + 1] : coords.length / 2;
      let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
      for (let v = s; v < e; v++) {
        const x = coords[v * 2], y = coords[v * 2 + 1];
        x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y);
      }
      this.boxes.set([x0, y0, x1, y1], b * 4);
      for (let cx = Math.floor(x0 / 50); cx <= Math.floor(x1 / 50); cx++)
        for (let cy = Math.floor(y0 / 50); cy <= Math.floor(y1 / 50); cy++) {
          const k = this.key(cx, cy);
          const list = this.hash.get(k);
          if (list) list.push(b);
          else this.hash.set(k, [b]);
        }
    }
  }

  /** True if the axis-aligned box [x0,y0,x1,y1] touches any existing footprint's bbox. */
  overlaps(x0: number, y0: number, x1: number, y1: number): boolean {
    for (let cx = Math.floor(x0 / 50); cx <= Math.floor(x1 / 50); cx++)
      for (let cy = Math.floor(y0 / 50); cy <= Math.floor(y1 / 50); cy++) {
        const list = this.hash.get(this.key(cx, cy));
        if (!list) continue;
        for (const b of list) {
          const o = b * 4;
          if (x0 < this.boxes[o + 2] && x1 > this.boxes[o] && y0 < this.boxes[o + 3] && y1 > this.boxes[o + 1]) return true;
        }
      }
    return false;
  }

  build(): void {
    if (this.mesh) {
      this.world.scene.remove(this.mesh);
      this.mesh.geometry.dispose();
    }
    const { coords, starts, heights } = this.data;
    const pos: number[] = [];
    const col: number[] = [];
    const nb = starts.length;
    const wall = new THREE.Color('#e9e4d8');
    const roof = new THREE.Color('#bdb6a7');
    for (let b = 0; b < nb; b++) {
      const s = starts[b], e = b + 1 < nb ? starts[b + 1] : coords.length / 2;
      const pts: THREE.Vector2[] = [];
      let cx = 0, cy = 0;
      for (let v = s; v < e; v++) {
        pts.push(new THREE.Vector2(coords[v * 2], coords[v * 2 + 1]));
        cx += coords[v * 2];
        cy += coords[v * 2 + 1];
      }
      if (pts.length < 3) continue;
      cx /= pts.length;
      cy /= pts.length;
      const g = this.terrain.groundY(cx, cy);
      const top = g + heights[b];
      const bottom = g - 3;
      if (THREE.ShapeUtils.isClockWise(pts)) pts.reverse();
      for (let i = 0; i < pts.length; i++) {
        const a = pts[i], c = pts[(i + 1) % pts.length];
        const A = this.world.toScene(a.x, a.y), C = this.world.toScene(c.x, c.y);
        // Two triangles per wall, wound outward.
        pos.push(A.x, bottom, A.z, C.x, bottom, C.z, C.x, top, C.z, A.x, bottom, A.z, C.x, top, C.z, A.x, top, A.z);
        for (let k = 0; k < 6; k++) col.push(wall.r, wall.g, wall.b);
      }
      const tris = THREE.ShapeUtils.triangulateShape(pts, []);
      for (const t of tris)
        for (const idx of t) {
          const p = this.world.toScene(pts[idx].x, pts[idx].y);
          pos.push(p.x, top, p.z);
          col.push(roof.r, roof.g, roof.b);
        }
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
    geo.computeVertexNormals();
    const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.85, side: THREE.DoubleSide });
    this.mesh = new THREE.Mesh(geo, mat);
    this.mesh.castShadow = true;
    this.mesh.receiveShadow = true;
    this.world.scene.add(this.mesh);
    this.world.invalidate(true);
  }

  set visible(v: boolean) {
    if (this.mesh) this.mesh.visible = v;
    this.world.invalidate(true);
  }
}

const DEPTH: Record<number, number> = { 3: 10, 4: 12, 5: 14, 6: 16 };
const SETBACK: Record<number, number> = { 3: 6, 4: 3, 5: 1.5, 6: 1 };
const WIDTH: Record<number, number> = { 3: 9, 4: 20, 5: 28, 6: 32 };
const GAP: Record<number, number> = { 3: 10, 4: 5, 5: 3, 6: 2 };

/**
 * Illustrative block-scale massings for repaired cells: liner buildings placed along
 * each block's street edges (the manual's technique for lining parking lots and blank
 * walls), with towers at urban-core blocks. Existing structures are kept.
 */
export class Massings {
  readonly mesh: THREE.InstancedMesh;
  private dummy = new THREE.Object3D();
  private color = new THREE.Color();

  constructor(
    private world: World, private terrain: Terrain, private city: CityBundle,
    private blocks: number[][], private existing: ExistingBuildings,
  ) {
    const geo = new THREE.BoxGeometry(1, 1, 1);
    geo.translate(0, 0.5, 0);
    const mat = new THREE.MeshStandardMaterial({ roughness: 0.7 });
    this.mesh = new THREE.InstancedMesh(geo, mat, 120_000);
    this.mesh.castShadow = true;
    this.mesh.receiveShadow = true;
    this.mesh.count = 0;
    world.scene.add(this.mesh);
  }

  /**
   * Repair mode lines today's blocks and keeps existing structures. A clean slate has
   * no blocks or buildings yet, so its blocks are cut from the new street grid.
   */
  update(r: SimResult): void {
    const { nx, ny, cellSize } = this.city.manifest;
    const clean = r.plan !== 'repair'; // a clean slate or a grown city: blocks from the new grid
    const blocks = clean ? gridBlocks(r, nx, cellSize) : this.blocks;
    let k = 0;
    const cap = this.mesh.instanceMatrix.count;
    for (let bi = 0; bi < blocks.length && k < cap; bi++) {
      const ring = blocks[bi];
      const m = ring.length / 2 - 1; // closed ring
      if (m < 3) continue;
      let cx = 0, cy = 0, area2 = 0;
      for (let v = 0; v < m; v++) {
        const x0 = ring[v * 2], y0 = ring[v * 2 + 1], x1 = ring[v * 2 + 2], y1 = ring[v * 2 + 3];
        cx += x0; cy += y0; area2 += x0 * y1 - x1 * y0;
      }
      cx /= m; cy /= m;
      const col = Math.floor(cx / cellSize), row = Math.floor(cy / cellSize);
      if (col < 0 || row < 0 || col >= nx || row >= ny) continue;
      const i = row * nx + col;
      if (r.newFloor[i] <= 0) continue;
      const z = Math.max(3, Math.min(6, r.zone[i]));
      const stories = Math.max(2, r.stories[i]);
      const ccw = area2 > 0;
      this.color.set(ZONE_COLORS[z]).lerp(new THREE.Color('#f3efe6'), 0.08);
      const depth = DEPTH[z], setback = SETBACK[z], width = WIDTH[z], gap = GAP[z];
      for (let v = 0; v < m && k < cap; v++) {
        const ax = ring[v * 2], ay = ring[v * 2 + 1], bx = ring[v * 2 + 2], by = ring[v * 2 + 3];
        const L = Math.hypot(bx - ax, by - ay);
        if (L < width * 0.8) continue;
        const ux = (bx - ax) / L, uy = (by - ay) / L;
        const nxv = ccw ? -uy : uy, nyv = ccw ? ux : -ux; // inward normal
        const n = Math.max(1, Math.floor((L - depth) / (width + gap)));
        const step = (L - depth) / n;
        for (let s = 0; s < n && k < cap; s++) {
          const t = depth / 2 + step * (s + 0.5);
          const off = setback + depth / 2;
          const px = ax + ux * t + nxv * off, py = ay + uy * t + nyv * off;
          if (!pointInRing(px, py, ring)) continue;
          const half = Math.max(width, depth) / 2;
          if (!clean && this.existing.overlaps(px - half * 0.6, py - half * 0.6, px + half * 0.6, py + half * 0.6)) continue;
          const variation = ((bi * 31 + v * 7 + s * 13) % 3) - 1; // -1..1 stories, deterministic
          const h = Math.max(2, stories + (z >= 4 ? variation : 0)) * 3.3;
          const g = this.terrain.groundY(px, py);
          this.dummy.position.copy(this.world.toScene(px, py, g - 1.5));
          this.dummy.rotation.set(0, Math.atan2(uy, ux), 0);
          this.dummy.scale.set(Math.min(step - gap, width), h + 1.5, depth);
          this.dummy.updateMatrix();
          this.mesh.setMatrixAt(k, this.dummy.matrix);
          this.mesh.setColorAt(k, this.color);
          k++;
        }
      }
      // Urban-core blocks get a slender tower over the podium.
      if (z === 6 && Math.abs(area2) / 2 > 6000 && k < cap && pointInRing(cx, cy, ring)) {
        const g = this.terrain.groundY(cx, cy);
        this.dummy.position.copy(this.world.toScene(cx, cy, g - 1.5));
        this.dummy.rotation.set(0, 0, 0);
        this.dummy.scale.set(22, stories * 3.3 * 1.25, 22);
        this.dummy.updateMatrix();
        this.mesh.setMatrixAt(k, this.dummy.matrix);
        this.mesh.setColorAt(k, this.color);
        k++;
      }
    }
    this.mesh.count = k;
    this.mesh.instanceMatrix.needsUpdate = true;
    if (this.mesh.instanceColor) this.mesh.instanceColor.needsUpdate = true;
    this.mesh.computeBoundingSphere();
    this.world.invalidate(true);
  }

  set visible(v: boolean) {
    this.mesh.visible = v;
    this.world.invalidate(true);
  }
}

function pointInRing(x: number, y: number, ring: number[]): boolean {
  let inside = false;
  const m = ring.length / 2;
  for (let i = 0, j = m - 1; i < m; j = i++) {
    const xi = ring[i * 2], yi = ring[i * 2 + 1], xj = ring[j * 2], yj = ring[j * 2 + 1];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

/** Clean slate: one block per built cell, set back from the streets that bound it. */
function gridBlocks(r: SimResult, nx: number, cellSize: number): number[][] {
  const out: number[][] = [];
  const street = 9, party = 2; // half a street right-of-way; a small gap where cells abut
  for (let i = 0; i < r.newFloor.length; i++) {
    if (r.newFloor[i] <= 0) continue;
    const e = r.streets[i];
    const x0 = (i % nx) * cellSize + (e & 2 ? street : party);
    const x1 = (i % nx + 1) * cellSize - (e & 4 ? street : party);
    const y0 = ((i / nx) | 0) * cellSize + (e & 1 ? street : party);
    const y1 = (((i / nx) | 0) + 1) * cellSize - (e & 8 ? street : party);
    out.push([x0, y0, x1, y0, x1, y1, x0, y1, x0, y0]);
  }
  return out;
}
