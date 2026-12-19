import * as THREE from 'three';
import type { Buildings, CityBundle } from '../data/load';
import type { SimResult } from '../types';
import { ZONE_COLORS } from './palette';
import type { Terrain } from './terrain';
import type { World } from './world';
import { edgeInsets, gridBlockRings, placeMassings, rectFrame, RoadIndex, type BlockInput } from './placement';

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

  /**
   * Visits every nearby existing footprint (bounding box first, then the polygon's vertex
   * range in `coords`); true as soon as `hit` is.
   */
  anyFootprint(x0: number, y0: number, x1: number, y1: number, hit: (coords: ArrayLike<number>, from: number, to: number) => boolean): boolean {
    const { coords, starts } = this.data;
    const nb = starts.length;
    for (let cx = Math.floor(x0 / 50); cx <= Math.floor(x1 / 50); cx++)
      for (let cy = Math.floor(y0 / 50); cy <= Math.floor(y1 / 50); cy++) {
        const list = this.hash.get(this.key(cx, cy));
        if (!list) continue;
        for (const b of list) {
          const o = b * 4;
          if (x0 >= this.boxes[o + 2] || x1 <= this.boxes[o] || y0 >= this.boxes[o + 3] || y1 <= this.boxes[o + 1]) continue;
          if (hit(coords, starts[b], b + 1 < nb ? starts[b + 1] : coords.length / 2)) return true;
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

/**
 * Illustrative block-scale massings for repaired cells: liner buildings placed along
 * each block's street edges (the manual's technique for lining parking lots and blank
 * walls), with towers at urban-core blocks. Existing structures are kept.
 */
export class Massings {
  readonly mesh: THREE.InstancedMesh;
  private dummy = new THREE.Object3D();
  private color = new THREE.Color();
  private roadIndex: RoadIndex;
  private insets: (Float32Array | undefined)[] = [];

  constructor(
    private world: World, private terrain: Terrain, private city: CityBundle,
    private blocks: number[][], private existing: ExistingBuildings,
  ) {
    this.roadIndex = new RoadIndex(city.layers.roads);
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
    const inputs: BlockInput[] = [];
    const zeros = new Float32Array(8);
    const consider = (ring: number[], inset: ArrayLike<number>, id: number) => {
      const m = ring.length / 2 - 1;
      if (m < 3) return;
      let cx = 0, cy = 0;
      for (let v = 0; v < m; v++) { cx += ring[v * 2]; cy += ring[v * 2 + 1]; }
      const col = Math.floor(cx / m / cellSize), row = Math.floor(cy / m / cellSize);
      if (col < 0 || row < 0 || col >= nx || row >= ny) return;
      const i = row * nx + col;
      if (r.newFloor[i] <= 0) return;
      inputs.push({ ring, inset, zone: Math.max(3, Math.min(6, r.zone[i])), stories: Math.max(2, r.stories[i]), id });
    };
    if (clean) {
      // The grid already sits half a street back, so its edges are the curb.
      for (const g of gridBlockRings(r.newFloor, r.streets, nx, cellSize)) consider(g.ring, zeros, g.index);
    } else {
      this.blocks.forEach((ring, bi) => consider(ring, this.insetOf(bi), bi));
    }
    const rects = placeMassings(inputs, clean ? null : this.existing, this.mesh.instanceMatrix.count);
    const c = new THREE.Color('#f3efe6');
    let k = 0;
    for (const q of rects) {
      const f = rectFrame(q);
      let gLow = Infinity;
      for (const [sx, sy] of [[-1, -1], [1, -1], [1, 1], [-1, 1]])
        gLow = Math.min(gLow, this.terrain.groundY(
          q.cx + f.ux * f.hw * sx - f.uy * f.hd * sy, q.cy + f.uy * f.hw * sx + f.ux * f.hd * sy));
      this.dummy.position.copy(this.world.toScene(q.cx, q.cy, gLow - 1.5));
      this.dummy.rotation.set(0, q.angle, 0);
      this.dummy.scale.set(q.w, q.h + 1.5, q.d);
      this.dummy.updateMatrix();
      this.mesh.setMatrixAt(k, this.dummy.matrix);
      const i = Math.floor(q.cy / cellSize) * nx + Math.floor(q.cx / cellSize);
      this.color.set(ZONE_COLORS[Math.max(3, Math.min(6, r.zone[i] ?? 3))]).lerp(c, 0.08);
      this.mesh.setColorAt(k, this.color);
      k++;
    }
    this.mesh.count = k;
    this.mesh.instanceMatrix.needsUpdate = true;
    if (this.mesh.instanceColor) this.mesh.instanceColor.needsUpdate = true;
    this.mesh.computeBoundingSphere();
    this.world.invalidate(true);
  }

  /** Curb insets for a repair block, computed once from the road classes along each edge. */
  private insetOf(bi: number): Float32Array {
    let e = this.insets[bi];
    if (!e) e = this.insets[bi] = edgeInsets(this.blocks[bi], this.roadIndex);
    return e;
  }

  set visible(v: boolean) {
    this.mesh.visible = v;
    this.world.invalidate(true);
  }
}
