import * as THREE from 'three';
import type { CityBundle } from '../data/load';
import { exposureMaps, hazardCell } from '../sim/hazards';
import type { Params, SimResult } from '../types';
import { DOMAIN_COLORS, SECTOR_COLORS, ZONE_COLORS, hazardColor } from './palette';
import type { MapMode } from './overlays';
import type { Terrain } from './terrain';
import type { World } from './world';

export type Epoch = 'today' | 'proposed';

/** Regional prisms are drawn taller than life so a 3-story change reads from 15 km away. */
export const REGIONAL_HEIGHT_SCALE = 3;

/**
 * Regional view: every built 100 m cell is a prism whose height is the cell's mean
 * building height and whose footprint shrinks with building coverage, colored by the
 * active map mode. One InstancedMesh, rebuilt on every model result.
 */
export class CellPrisms {
  readonly mesh: THREE.InstancedMesh;
  private dummy = new THREE.Object3D();
  private color = new THREE.Color();
  private count = 0;
  /** instance index -> cell index, for picking. */
  readonly cellOf: Int32Array;

  constructor(private world: World, private terrain: Terrain, private city: CityBundle) {
    const geo = new THREE.BoxGeometry(1, 1, 1);
    geo.translate(0, 0.5, 0);
    const mat = new THREE.MeshStandardMaterial({ roughness: 0.8, metalness: 0.0 });
    const max = city.cells.n;
    this.mesh = new THREE.InstancedMesh(geo, mat, max);
    this.mesh.castShadow = true;
    this.mesh.receiveShadow = true;
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.cellOf = new Int32Array(max);
    world.scene.add(this.mesh);
  }

  update(result: SimResult | null, epoch: Epoch, mode: MapMode, params?: Params): void {
    const { nx, cellSize } = this.city.manifest;
    const f = this.city.cells.fields;
    let k = 0;
    for (let i = 0; i < this.city.cells.n; i++) {
      if (f.city[i] < 0.5) continue;
      const proposed = epoch === 'proposed' && result;
      const h = proposed ? result.height[i] : f.bldg_h[i];
      const floor = proposed ? result.totalFloor[i] : f.floor_res[i] + f.floor_nonres[i];
      if (h < 1 || floor < 40) continue;
      const col = i % nx, row = (i / nx) | 0;
      const x = (col + 0.5) * cellSize, y = (row + 0.5) * cellSize;
      // Footprint side grows with built coverage so dense cells read as solid blocks.
      const cover = proposed && result.newFloor[i] > 0
        ? Math.min(0.85, Math.max(f.bldg_cov[i], floor / Math.max(h / 3.3, 1) / (cellSize * cellSize)))
        : f.bldg_cov[i];
      const side = cellSize * Math.min(0.92, 0.3 + Math.sqrt(Math.max(cover, 0.02)));
      const g = Math.min(
        this.terrain.groundY(x - 30, y - 30), this.terrain.groundY(x + 30, y + 30),
        this.terrain.groundY(x - 30, y + 30), this.terrain.groundY(x + 30, y - 30),
      );
      this.dummy.position.copy(this.world.toScene(x, y, g - 2));
      this.dummy.scale.set(side, h * REGIONAL_HEIGHT_SCALE + 2, side);
      this.dummy.updateMatrix();
      this.mesh.setMatrixAt(k, this.dummy.matrix);
      this.mesh.setColorAt(k, this.colorFor(i, result, epoch, mode, params));
      this.cellOf[k] = i;
      k++;
    }
    this.count = k;
    this.fireBuf = undefined;
    this.mesh.count = k;
    this.mesh.instanceMatrix.needsUpdate = true;
    if (this.mesh.instanceColor) this.mesh.instanceColor.needsUpdate = true;
    this.mesh.computeBoundingSphere();
    this.world.invalidate(true);
  }

  private fireBuf?: Float32Array;

  private colorFor(i: number, r: SimResult | null, epoch: Epoch, mode: MapMode, params?: Params): THREE.Color {
    const c = this.color;
    if (mode === 'hazards' && r && params) {
      // The hazard map describes land, so it colors today's buildings too.
      this.fireBuf ??= exposureMaps(this.city.cells, params).fireBuffered;
      const h = hazardCell(this.city.cells.fields, i, params, r.flags[i], this.fireBuf);
      if (!h) return c.set('#e4ded0');
      const [R, G, B] = hazardColor(h.cls, h.strength);
      return c.setRGB(R / 255, G / 255, B / 255, THREE.SRGBColorSpace);
    }
    if (!r || epoch === 'today') return c.set('#d8d2c4');
    switch (mode) {
      case 'sectors':
        return c.set(SECTOR_COLORS[r.sector[i]] ?? '#d8d2c4');
      case 'domains':
        return c.set(DOMAIN_COLORS[r.domain[i]] ?? '#d8d2c4');
      case 'change':
        return r.newFloor[i] > 0 ? c.set('#e07b39') : c.set('#d8d2c4');
      default:
        return r.newFloor[i] > 0 ? c.set(ZONE_COLORS[r.zone[i]] ?? '#d8d2c4') : c.set('#e4ded0');
    }
  }

  get visibleCount(): number {
    return this.count;
  }
}
