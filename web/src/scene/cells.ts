import * as THREE from 'three';
import type { CityBundle } from '../data/load';
import { exposureMaps, hazardCell } from '../sim/hazards';
import { withRelocation } from '../sim/relocate';
import { mitigatedCells } from '../sim/mitigate';
import type { Params, SimResult } from '../types';
import { lossShare } from '../sim/loss';
import { FLAG_RETREAT } from '../types';
import { ACCESS_RAMP, NEW_GREEN, STREET_CALM_RGB, STREET_RECLAIM_RGB, DOMAIN_COLORS, SECTOR_COLORS, ZONE_COLORS, hazardColor, lossColor, ramp } from './palette';
import type { MapMode } from './overlays';
import type { Terrain } from './terrain';
import type { World } from './world';
import { isCityCell } from '../sim/today';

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
  /** Faint volumes at today's height over retreat cells: what the retreat takes out. */
  readonly ghost: THREE.InstancedMesh;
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
    this.ghost = new THREE.InstancedMesh(
      geo, new THREE.MeshBasicMaterial({ color: '#6b4aa8', transparent: true, opacity: 0.16, depthWrite: false }), max,
    );
    this.ghost.count = 0;
    this.ghost.raycast = () => {}; // picking goes to the prisms
    this.ghost.renderOrder = 2;
    world.scene.add(this.ghost);
  }

  update(result: SimResult | null, epoch: Epoch, mode: MapMode, params?: Params): void {
    const { nx, cellSize } = this.city.manifest;
    const f = this.city.cells.fields;
    let k = 0, g = 0;
    for (let i = 0; i < this.city.cells.n; i++) {
      if (!isCityCell(f.city[i])) continue;
      const proposed = epoch === 'proposed' && result;
      const today = f.floor_res[i] + f.floor_nonres[i];
      let h = proposed ? result.height[i] : f.bldg_h[i];
      const floor = proposed ? result.totalFloor[i] : today;
      // Retreat lowers the block with the floor area that leaves; the plan's own height stands where new floor is added.
      const lowered = proposed && result.lostResidents[i] > 0 && !(result.newFloor[i] > 0);
      const todayH = f.bldg_h[i];
      if (lowered && today > 0) h = Math.min(h, todayH * Math.max(0, floor) / today);
      if (lowered && todayH >= 1 && today >= 40 && h < todayH - 0.5) {
        const col = i % nx, row = (i / nx) | 0;
        const x = (col + 0.5) * cellSize, y = (row + 0.5) * cellSize;
        const side = cellSize * Math.min(0.92, 0.3 + Math.sqrt(Math.max(f.bldg_cov[i], 0.02)));
        const gy = this.terrain.groundY(x, y);
        this.dummy.position.copy(this.world.toScene(x, y, gy - 2));
        this.dummy.scale.set(side, todayH * REGIONAL_HEIGHT_SCALE + 2, side);
        this.dummy.updateMatrix();
        this.ghost.setMatrixAt(g++, this.dummy.matrix);
      }
      if (h < 1 || floor < 40) continue;
      const col = i % nx, row = (i / nx) | 0;
      const x = (col + 0.5) * cellSize, y = (row + 0.5) * cellSize;
      // Footprint side grows with built coverage so dense cells read as solid blocks.
      const cover = proposed && result.newFloor[i] > 0
        ? Math.min(0.85, Math.max(f.bldg_cov[i], floor / Math.max(h / 3.3, 1) / (cellSize * cellSize)))
        : f.bldg_cov[i];
      const side = cellSize * Math.min(0.92, 0.3 + Math.sqrt(Math.max(cover, 0.02)));
      const gnd = Math.min(
        this.terrain.groundY(x - 30, y - 30), this.terrain.groundY(x + 30, y + 30),
        this.terrain.groundY(x - 30, y + 30), this.terrain.groundY(x + 30, y - 30),
      );
      this.dummy.position.copy(this.world.toScene(x, y, gnd - 2));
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
    this.ghost.count = g;
    this.ghost.instanceMatrix.needsUpdate = true;
    if (g > 0) this.ghost.computeBoundingSphere();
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
      this.fireBuf ??= exposureMaps(this.city.cells, withRelocation(params)).fireBuffered;
      const mc = mitigatedCells(this.city.cells, params);
      const h = hazardCell(mc.fields, i, withRelocation(params), r.flags[i], this.fireBuf, mc.mitigation?.residual, mc.mitigation?.added100);
      if (!h) return c.set('#e4ded0');
      const [R, G, B] = hazardColor(h.cls, h.strength);
      return c.setRGB(R / 255, G / 255, B / 255, THREE.SRGBColorSpace);
    }
    if (!r || epoch === 'today') return c.set('#d8d2c4');
    const lost = lossShare(this.city.cells.fields, r, i);
    if (lost > 0 && mode === 'change') {
      const [R, G, B] = lossColor(lost);
      return c.setRGB(R / 255, G / 255, B / 255, THREE.SRGBColorSpace);
    }
    const base = this.baseColor(i, r, mode);
    if (r.flags[i] & FLAG_RETREAT && mode !== 'none') {
      // Other plan maps tint retreat cells toward the loss hue.
      const [R, G, B] = lossColor(Math.max(lost, 0.35));
      return base.lerp(new THREE.Color().setRGB(R / 255, G / 255, B / 255, THREE.SRGBColorSpace), 0.4);
    }
    return base;
  }

  private baseColor(i: number, r: SimResult, mode: MapMode): THREE.Color {
    const c = this.color;
    switch (mode) {
      case 'sectors':
        return c.set(SECTOR_COLORS[r.sector[i]] ?? '#d8d2c4');
      case 'domains':
        return c.set(DOMAIN_COLORS[r.domain[i]] ?? '#d8d2c4');
      case 'change':
        return r.newFloor[i] > 0 ? c.set(NEW_GREEN) : c.set('#d8d2c4');
      case 'access': {
        // 15-minute city (#129): homes by how many everyday functions are within reach.
        const a = r.access;
        if (!a || (a.count[i] === 0 && a.missing[i] === 0)) return c.set('#e4ded0');
        const [R, G, B] = ramp(a.count[i] / a.categories.length, ACCESS_RAMP);
        return c.setRGB(R / 255, G / 255, B / 255, THREE.SRGBColorSpace);
      }
      case 'street': {
        // Street space: calm cells teal, greener where more of the cell's street is given back.
        if (!r.street?.calm[i]) return c.set('#e4ded0');
        const t = Math.min(1, r.street.reclaim[i] * 4);
        const [a, b] = [STREET_CALM_RGB, STREET_RECLAIM_RGB];
        return c.setRGB((a[0] + (b[0] - a[0]) * t) / 255, (a[1] + (b[1] - a[1]) * t) / 255, (a[2] + (b[2] - a[2]) * t) / 255, THREE.SRGBColorSpace);
      }
      default:
        return r.newFloor[i] > 0 ? c.set(ZONE_COLORS[r.zone[i]] ?? '#d8d2c4') : c.set('#e4ded0');
    }
  }

  get visibleCount(): number {
    return this.count;
  }
}
