import * as THREE from 'three';
import { LineMaterial } from 'three/addons/lines/LineMaterial.js';
import { LineSegments2 } from 'three/addons/lines/LineSegments2.js';
import { LineSegmentsGeometry } from 'three/addons/lines/LineSegmentsGeometry.js';
import type { FrequentTransit } from '../types';
import { frequentColor } from './palette';
import type { Terrain } from './terrain';
import type { World } from './world';

/** Height (m) above the ground today's lines float at: just under the designed network (`transit.ts`, 8 m). */
const LIFT = 6;
/** Draw order: under the designed network (20 and up) and its halo. */
const ORDER = 17;
/** Densify a segment longer than this (m) so a long straight run follows the ground. */
const STEP = 120;

/**
 * Today's frequent transit (#159): the routes that run every 20 minutes or better, drawn as thin muted lines in their agency's
 * color (or a neutral gray), under the designed network. Widths are in screen pixels; the layer is off until asked for.
 */
export class FrequentLayer {
  private group = new THREE.Group();
  private built = false;

  constructor(private world: World, private terrain: Terrain, private data: FrequentTransit) {
    this.group.renderOrder = ORDER;
    this.group.visible = false;
    world.scene.add(this.group);
  }

  show(on: boolean): void {
    if (on && !this.built) this.build();
    if (this.group.visible !== on) {
      this.group.visible = on;
      this.world.invalidate();
    }
  }

  private build(): void {
    this.built = true;
    // One draw per color, a white halo first so the muted line reads on any map color.
    const byColor = new Map<string, number[]>();
    for (const r of this.data.routes) {
      const color = frequentColor(r.color);
      const pos = byColor.get(color) ?? [];
      for (const line of r.lines)
        for (let k = 1; k < line.length; k++) {
          const [ax, ay] = line[k - 1], [bx, by] = line[k];
          const n = Math.max(1, Math.ceil(Math.hypot(bx - ax, by - ay) / STEP));
          for (let j = 0; j < n; j++) {
            const a = this.at(ax + ((bx - ax) * j) / n, ay + ((by - ay) * j) / n);
            const b = this.at(ax + ((bx - ax) * (j + 1)) / n, ay + ((by - ay) * (j + 1)) / n);
            pos.push(a.x, a.y, a.z, b.x, b.y, b.z);
          }
        }
      byColor.set(color, pos);
    }
    for (const halo of [true, false])
      for (const [color, pos] of byColor) {
        if (!pos.length) continue;
        const geo = new LineSegmentsGeometry();
        geo.setPositions(new Float32Array(pos));
        const mat = new LineMaterial({
          color: halo ? 0xffffff : new THREE.Color(color).getHex(), linewidth: halo ? 5 : 3, depthTest: false, depthWrite: false,
          transparent: true, opacity: halo ? 0.45 : 0.8,
        });
        const line = new LineSegments2(geo, mat);
        line.renderOrder = halo ? ORDER : ORDER + 1;
        line.frustumCulled = false;
        this.group.add(line);
      }
  }

  private at(x: number, y: number): THREE.Vector3 {
    return this.world.toScene(x, y, this.terrain.groundY(x, y) + LIFT);
  }
}
