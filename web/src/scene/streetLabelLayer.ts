import * as THREE from 'three';
import type { CityBundle } from '../data/load';
import { baseName } from '../sim/centerNames';
import {
  allAnchors, bandFor, derivePieces, LABEL_HEIGHT, labelWidth, piecesFromRoadNames, selectLabels, uprightAngle,
  type Anchor, type Obb, type Projected,
} from './streetLabels';
import type { Terrain } from './terrain';
import type { World } from './world';

const TAN = 60; // meters either side of an anchor used to read the road's screen direction

/** A box the labels must stay clear of, in local meters (a center label's anchor point). */
export interface CenterMark { x: number; y: number; name: string; withTier: boolean }

/**
 * Street names drawn along the major roads as plain DOM text over the canvas. Anchors are
 * computed once per city; each frame only projects them, declutters, and moves the few shown.
 */
export class StreetLabelLayer {
  readonly root = document.createElement('div');
  private anchors: Anchor[];
  private y = new Map<number, number>();
  private els = new Map<number, HTMLElement>();
  private shown = new Set<number>();
  private enabled = true;
  private centers: CenterMark[] = [];
  private centersVisible = false;
  private readonly v = new THREE.Vector3();

  constructor(private world: World, private terrain: Terrain, city: CityBundle, host: HTMLElement) {
    const m = city.manifest;
    // The bundle's own named polylines when it has them; otherwise the names are voted from the street ids.
    const pieces = city.layers.roadNames
      ? piecesFromRoadNames(city.layers.roadNames)
      : derivePieces({
        roads: city.layers.roads, cellSize: m.cellSize, nx: m.nx, ny: m.ny,
        street: city.cells.fields.street, streetNames: m.streetNames?.map(baseName),
      });
    this.anchors = allAnchors(pieces);
    this.root.className = 'street-labels';
    this.root.setAttribute('aria-hidden', 'true');
    host.appendChild(this.root);
  }

  get count(): number { return this.anchors.length; }

  setEnabled(on: boolean): void {
    if (on === this.enabled) return;
    this.enabled = on;
    this.world.invalidate();
  }

  /** Center labels to keep clear of; `visible` false when they are hidden. */
  setCenters(centers: CenterMark[], visible: boolean): void {
    this.centers = centers;
    this.centersVisible = visible;
  }

  setCentersVisible(visible: boolean): void { this.centersVisible = visible; }

  /** The terrain's vertical exaggeration changed: ground heights must be read again. */
  heightsChanged(): void { this.y.clear(); }

  private ground(a: Anchor): number {
    let h = this.y.get(a.id);
    if (h === undefined) { h = this.terrain.groundY(a.x, a.y) + 4; this.y.set(a.id, h); }
    return h;
  }

  private project(x: number, y: number, z: number, w: number, h: number): [number, number, boolean] {
    this.v.copy(this.world.toScene(x, y, z)).project(this.world.camera);
    return [(this.v.x * 0.5 + 0.5) * w, (-this.v.y * 0.5 + 0.5) * h, this.v.z > -1 && this.v.z < 1];
  }

  /** Call once per rendered frame. */
  update(): void {
    const w = this.root.clientWidth, h = this.root.clientHeight;
    if (!this.enabled || !w || !h) return this.hideAll();
    const cam = this.world.camera;
    cam.updateMatrixWorld();
    const band = bandFor(cam.position.distanceTo(this.world.controls.target));
    const cand: Projected[] = [];
    for (const a of this.anchors) {
      if (a.cls === 'collector' && band.minPiece.collector === Infinity) continue;
      if (a.pieceLength < band.minPiece[a.cls]) continue;
      const z = this.ground(a);
      const [px, py, ok] = this.project(a.x, a.y, z, w, h);
      if (!ok || px < -40 || py < -20 || px > w + 40 || py > h + 20) continue;
      const [qx, qy] = this.project(a.x + a.tx * TAN, a.y + a.ty * TAN, z, w, h);
      const dx = qx - px, dy = qy - py;
      const pxPerM = Math.hypot(dx, dy) / TAN;
      const label = a.name;
      cand.push({
        id: a.id, name: label, cls: a.cls, x: px, y: py,
        angle: uprightAngle((Math.atan2(dy, dx) * 180) / Math.PI),
        w: labelWidth(label), h: LABEL_HEIGHT, roadPx: a.pieceLength * pxPerM, pieceLength: a.pieceLength,
      });
    }
    const blockers: Obb[] = [];
    if (this.centersVisible)
      for (const c of this.centers) {
        const [px, py, ok] = this.project(c.x, c.y, this.terrain.groundY(c.x, c.y) + 40, w, h);
        if (!ok) continue;
        const cw = 30 + c.name.length * 6.4 + (c.withTier ? 90 : 0);
        blockers.push({ cx: px + cw / 2 - 12, cy: py - 14, w: cw, h: 24, rot: 0 });
      }
    const chosen = selectLabels(cand, { ...band, blockers, previous: this.shown });
    const now = new Set<number>();
    for (const c of chosen) {
      now.add(c.id);
      let el = this.els.get(c.id);
      if (!el) {
        el = document.createElement('div');
        el.className = 'street-label';
        el.textContent = c.name;
        this.root.appendChild(el);
        this.els.set(c.id, el);
      }
      el.style.transform = `translate(${c.x.toFixed(1)}px, ${c.y.toFixed(1)}px) translate(-50%, -50%) rotate(${c.angle.toFixed(1)}deg)`;
      el.classList.add('on');
      el.dataset.cls = c.cls;
    }
    for (const id of this.shown) if (!now.has(id)) this.els.get(id)?.classList.remove('on');
    this.shown = now;
  }

  private hideAll(): void {
    for (const id of this.shown) this.els.get(id)?.classList.remove('on');
    this.shown.clear();
  }
}
