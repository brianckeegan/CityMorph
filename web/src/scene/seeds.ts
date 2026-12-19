import * as THREE from 'three';
import { CSS2DObject } from 'three/addons/renderers/CSS2DRenderer.js';
import { resolveSeeds, SNAP_RADIUS, seedGround, snapSeed, type ManualSeed } from '../sim/growth';
import type { CellData, Params } from '../types';
import { el } from '../ui/dom';
import type { Terrain } from './terrain';
import type { World } from './world';

/** Pointer travel (px) below which a press is a click, not a drag. */
const CLICK_PX = 5;

/**
 * Growth plan: the seeds on the map, while "Edit seeds on map" is on. Click open land to add a
 * seed, click a seed to remove it, drag one to move it, shift-click one to make it the core.
 * Every seed is snapped to buildable ground (see `snapSeed`); a place that cannot be built on is
 * refused with a message. The seeds live in `params.growth.manual`, so a run is repeatable.
 */
export class SeedEditor {
  private group = new THREE.Group();
  private down: { x: number; y: number; t: number } | null = null;
  active = false;

  constructor(
    private world: World, private terrain: Terrain, private data: CellData, private params: () => Params,
    /** The seeds changed: rerun the plan. */
    private onChange: () => void, private onMessage: (msg: string) => void,
  ) {
    world.scene.add(this.group);
    const canvas = world.renderer.domElement;
    canvas.addEventListener('pointerdown', (e) => {
      // A second finger turns a tap into a map gesture: no seed.
      this.down = this.active && e.button === 0 && e.isPrimary ? { x: e.clientX, y: e.clientY, t: performance.now() } : null;
    });
    canvas.addEventListener('pointerup', (e) => {
      const d = this.down;
      this.down = null;
      if (!d || this.world.touch.active || !this.active || Math.hypot(e.clientX - d.x, e.clientY - d.y) > CLICK_PX || performance.now() - d.t > 600) return;
      const at = this.pick(e);
      if (at) this.add(at.x, at.y);
    });
  }

  /** Show or hide the seed markers. */
  setActive(on: boolean): void {
    this.active = on;
    this.render();
  }

  private get seeds(): ManualSeed[] { return this.params().growth.manual ?? []; }

  /** Apply a new list of seeds, each snapped to buildable ground. `changed` is the seed just
   *  added or moved (-1: none): if it cannot be built on, or repeats another, nothing changes. */
  private commit(list: ManualSeed[], changed: number, undo = ''): boolean {
    const ground = seedGround(this.data, this.params());
    const { cells, dropped } = resolveSeeds(this.data, ground, list);
    if (dropped) {
      const c = list[changed];
      const free = c && snapSeed(this.data, ground, c.x, c.y) >= 0;
      this.onMessage(free
        ? `There is already a seed there.${undo}`
        : `Seeds need buildable ground: not water, the floodway, hills or land above the Blue Line. Nothing buildable is within {len:${SNAP_RADIUS}} of that spot.${undo}`);
      this.render();
      return false;
    }
    const { nx, cellSize } = this.data.manifest;
    this.params().growth.manual = cells.map((i, k) => ({
      x: ((i % nx) + 0.5) * cellSize, y: (Math.floor(i / nx) + 0.5) * cellSize, core: k === 0,
    }));
    this.onMessage('');
    this.render();
    this.onChange();
    return true;
  }

  private add(x: number, y: number): void {
    const list = this.seeds.map((s) => ({ ...s }));
    list.push({ x, y, core: list.length === 0 });
    this.commit(list, list.length - 1);
  }

  private remove(k: number): void {
    const list = this.seeds.map((s) => ({ ...s }));
    if (list.length <= 1) return this.onMessage('Keep at least one seed.');
    const wasCore = list[k].core;
    list.splice(k, 1);
    if (wasCore) list[0].core = true;
    this.commit(list, -1);
  }

  private makeCore(k: number): void {
    const list = this.seeds.map((s, i) => ({ ...s, core: i === k }));
    this.commit(list, -1);
  }

  private move(k: number, x: number, y: number): void {
    const list = this.seeds.map((s, i) => (i === k ? { ...s, x, y } : { ...s }));
    this.commit(list, k, ' The seed went back.');
  }

  /** Where the pointer meets the terrain, in local meters. */
  private pick(e: PointerEvent): { x: number; y: number } | null {
    const rect = this.world.renderer.domElement.getBoundingClientRect();
    const ndc = new THREE.Vector2(((e.clientX - rect.left) / rect.width) * 2 - 1, -((e.clientY - rect.top) / rect.height) * 2 + 1);
    const ray = new THREE.Raycaster();
    ray.setFromCamera(ndc, this.world.camera);
    const hit = ray.intersectObject(this.terrain.mesh, false)[0];
    return hit ? this.world.toLocal(hit.point) : null;
  }

  /** Redraw the markers from the seeds. */
  render(): void {
    for (const o of [...this.group.children]) {
      this.group.remove(o);
      (o as CSS2DObject).element.remove();
    }
    if (!this.active) return this.world.invalidate();
    this.seeds.forEach((s, k) => {
      const title = `${s.core ? 'Core seed' : 'Town seed'}. Click to remove, drag to move${s.core ? '' : ', shift-click to make it the core'}.`;
      const div = el('div', { class: `seed-marker${s.core ? ' core' : ''}`, title, role: 'button', 'aria-label': title },
        el('span', { class: 'sm-dot' }), el('span', { class: 'sm-x', 'aria-hidden': 'true' }, '\u00d7'));
      const obj = new CSS2DObject(div);
      obj.position.copy(this.world.toScene(s.x, s.y, this.terrain.groundY(s.x, s.y) + 30));
      this.group.add(obj);
      this.drag(div, obj, k, s);
    });
    this.world.invalidate();
  }

  private drag(div: HTMLElement, obj: CSS2DObject, k: number, s: ManualSeed): void {
    let start: { x: number; y: number } | null = null;
    let at: { x: number; y: number } | null = null;
    div.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return;
      e.stopPropagation();
      e.preventDefault();
      div.setPointerCapture(e.pointerId);
      start = { x: e.clientX, y: e.clientY };
      at = null;
    });
    div.addEventListener('pointermove', (e) => {
      if (!start || Math.hypot(e.clientX - start.x, e.clientY - start.y) <= CLICK_PX) return;
      const p = this.pick(e);
      if (!p) return;
      at = p;
      div.classList.add('dragging');
      obj.position.copy(this.world.toScene(p.x, p.y, this.terrain.groundY(p.x, p.y) + 30));
      this.world.invalidate();
    });
    const end = (e: PointerEvent, cancel: boolean) => {
      if (!start) return;
      const moved = at;
      start = null;
      div.releasePointerCapture?.(e.pointerId);
      div.classList.remove('dragging');
      if (cancel) return this.render();
      if (moved) this.move(k, moved.x, moved.y);
      else if (e.shiftKey && !s.core) this.makeCore(k);
      else this.remove(k);
    };
    div.addEventListener('pointerup', (e) => end(e, false));
    div.addEventListener('pointercancel', (e) => end(e, true));
  }
}
