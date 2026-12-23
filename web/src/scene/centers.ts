import * as THREE from 'three';
import { CSS2DObject } from 'three/addons/renderers/CSS2DRenderer.js';
import { addCenter, editGround, locked, moveCenter, removeCenter, restore, restoreCenter, setTier, snapshot, type EditSnapshot } from '../sim/centerEdits';
import { resolveSeeds, SNAP_RADIUS, seedGround, snapSeed, type ManualSeed } from '../sim/growth';
import { MAX_ADDED } from '../sim/presets';
import { SPACING } from '../sim/siting';
import type { CellData, CenterTier, ChosenCenter, Params, SimResult } from '../types';
import { el } from '../ui/dom';
import type { Terrain } from './terrain';
import type { World } from './world';

/** Pointer travel (px) below which a press is a click, not a drag. */
const CLICK_PX = 5;
/** A touch held this long (ms) without moving opens the chooser for a new center. */
const LONG_PRESS_MS = 500;
/** How long (ms) the Undo toast stays. */
const TOAST_MS = 8000;
const MAX_UNDO = 30;
const MAX_SEEDS = 16;
const FULL = `A plan holds at most ${MAX_ADDED} centers placed by hand. Remove one first.`;

type PopMode = 'view' | 'tier' | 'confirm';

/** What the editor needs from the app around it. */
export interface CenterEditorHost {
  world: World;
  terrain: Terrain;
  data: CellData;
  params: () => Params;
  result: () => SimResult | undefined;
  /** The settings changed: show them in the controls and rerun the plan. */
  change: () => void;
  /** Feedback for the controls (why a spot was refused). */
  note: (msg: string) => void;
  /** Leave edit mode (the toggle in Step 3 follows). */
  exit: () => void;
  /** Turn edit mode on (from the popover of a center that is only selected). */
  enter: () => void;
}

/**
 * The centers on the map (issue #162), one editor for all three plans. Outside edit mode a click on a center only selects it:
 * the map flies there and a small popover gives its name, tier and density. In edit mode (the "Edit centers on map" toggle in
 * Step 3) a click on open land opens a ghost marker with a tier chooser, a click on a center opens its options (Move, Change
 * tier, Make core, Remove with a confirmation), a drag moves it, and every edit can be undone (a toast, and Ctrl or Cmd+Z).
 *
 * Sprawl repair and the clean slate keep the edits in `excludedCenters`, `addedCenters` and `centerTiers`, the growth plan in
 * `growth.manual` (see `sim/centerEdits.ts`). Every place is snapped to buildable ground; one that cannot be built on is refused.
 */
export class CenterEditor {
  private markers = new THREE.Group();
  private overlay = new THREE.Group();
  private down: { x: number; y: number; t: number; touch: boolean } | null = null;
  private longPress = 0;
  private longFired = false;
  private ground: Uint8Array | null = null;
  private lastMove = 0;
  private undoStack: { label: string; snap: EditSnapshot }[] = [];
  private toast: HTMLElement;
  private toastTimer = 0;
  private banner: HTMLElement;
  private bannerText: HTMLElement;
  private popEl: HTMLElement | null = null;
  private selected: string | null = null;
  private popMode: PopMode = 'view';
  private ghost: { x: number; y: number; tier: CenterTier } | null = null;
  /** A center waiting for its new spot (the Move action): the next click on open land puts it there. */
  private moving: string | null = null;
  active = false;

  constructor(private host: CenterEditorHost) {
    const { world } = host;
    world.scene.add(this.markers, this.overlay);
    const canvas = world.renderer.domElement;
    const stage = canvas.parentElement ?? document.body;
    this.bannerText = el('span', { class: 'cb-text' });
    const addMid = el('button', { type: 'button', class: 'cb-btn' }, 'Add center at map center');
    addMid.addEventListener('click', () => this.openGhostAt(this.mapCenter()));
    const done = el('button', { type: 'button', class: 'cb-btn primary' }, 'Done');
    done.addEventListener('click', () => this.host.exit());
    this.banner = el('div', { class: 'center-banner', role: 'status', hidden: '' }, this.bannerText, addMid, done);
    this.toast = el('div', { class: 'center-toast', role: 'status', hidden: '' });
    stage.append(this.banner, this.toast);

    canvas.addEventListener('pointerdown', (e) => {
      window.clearTimeout(this.longPress);
      this.longFired = false;
      // A second finger turns a tap into a map gesture: no center.
      const ok = e.button === 0 && e.isPrimary;
      this.down = ok ? { x: e.clientX, y: e.clientY, t: performance.now(), touch: e.pointerType === 'touch' } : null;
      if (this.active && this.down?.touch) {
        const { x, y } = this.down;
        this.longPress = window.setTimeout(() => {
          if (!this.down || this.world.touch.active) return;
          this.longFired = true;
          const at = this.pickXY(x, y);
          if (at) this.openGhostAt(at);
        }, LONG_PRESS_MS);
      }
    });
    canvas.addEventListener('pointermove', (e) => {
      if (this.down && Math.hypot(e.clientX - this.down.x, e.clientY - this.down.y) > CLICK_PX) window.clearTimeout(this.longPress);
      if (this.active && e.pointerType === 'mouse' && !e.buttons) this.hoverCursor(e);
    });
    canvas.addEventListener('pointerup', (e) => {
      window.clearTimeout(this.longPress);
      const d = this.down;
      this.down = null;
      if (!d || this.world.touch.active || this.longFired) return;
      if (Math.hypot(e.clientX - d.x, e.clientY - d.y) > CLICK_PX || performance.now() - d.t > 600) return;
      if (!this.active) return this.closePopover(); // a click on the map clears the selection
      if (d.touch && !this.moving) return this.closeAll(); // touch adds with a long press, not a tap
      const at = this.pick(e);
      if (!at) return;
      if (this.moving) return this.finishMove(at);
      this.openGhostAt(at);
    });
    document.addEventListener('keydown', (e) => this.key(e));
  }

  private get world(): World { return this.host.world; }
  private get terrain(): Terrain { return this.host.terrain; }
  private get params(): Params { return this.host.params(); }
  private get plan() { return this.params.plan; }
  private get growth(): boolean { return this.plan === 'growth'; }

  // ----------------------------------------------------------------- mode
  /** Turn edit mode on or off. */
  setActive(on: boolean): void {
    this.active = on;
    this.moving = null;
    this.ghost = null;
    this.ground = null;
    this.banner.hidden = !on;
    this.paintBanner();
    if (!on) this.world.renderer.domElement.style.cursor = '';
    this.render();
  }

  /** The plan has a new result (or the settings changed): redraw what depends on it. */
  refresh(): void {
    this.ground = null;
    if (this.selected && !this.center(this.selected)) { this.selected = null; this.popMode = 'view'; }
    this.render();
  }

  private paintBanner(): void {
    if (this.moving) {
      const c = this.center(this.moving);
      this.bannerText.textContent = `Click open land to move ${c?.name ?? 'the center'} there. Esc to cancel.`;
    } else this.bannerText.textContent = 'Editing centers: click open land to add, click a center for options. Esc or Done to finish.';
  }

  private key(e: KeyboardEvent): void {
    const typing = e.target instanceof HTMLElement && (e.target.closest('input, select, textarea') !== null);
    if (e.key === 'Escape') {
      if (this.ghost || this.moving || this.selected) {
        this.moving = null;
        this.closeAll();
        this.paintBanner();
        this.render();
      } else if (this.active) this.host.exit();
    } else if (this.active && !typing && (e.ctrlKey || e.metaKey) && !e.shiftKey && e.key.toLowerCase() === 'z') {
      e.preventDefault();
      this.undo();
    }
  }

  // ----------------------------------------------------------------- centers
  private centers(): ChosenCenter[] { return this.host.result()?.centers ?? []; }
  /** The center with this id in the latest result. */
  center(id: string): ChosenCenter | undefined { return this.centers().find((c) => c.id === id); }

  /** A center's tier, in the plan's words. */
  tierName(c: ChosenCenter): string {
    if (this.growth) return c.tier === 'core' ? 'Core seed' : 'Town seed';
    if (c.tier === 'core') return this.plan === 'clean' ? 'Civic core' : 'Regional core';
    return c.tier === 'town' ? 'Town center' : 'Neighborhood center';
  }

  /** Whether removing this center asks first: a hand-placed one holds nothing computed. */
  needsConfirm(c: ChosenCenter): boolean {
    return !c.added;
  }

  // ----------------------------------------------------------------- snapping
  private getGround(): Uint8Array {
    return (this.ground ??= editGround(this.host.data, this.params));
  }

  /** The center of the buildable cell nearest (x, y), or null. */
  private snap(x: number, y: number): { x: number; y: number } | null {
    const { nx, cellSize } = this.host.data.manifest;
    const i = snapSeed(this.host.data, this.getGround(), x, y);
    return i < 0 ? null : { x: ((i % nx) + 0.5) * cellSize, y: (Math.floor(i / nx) + 0.5) * cellSize };
  }

  private refusal(): string {
    return this.growth
      ? `Seeds need buildable ground: not water, the floodway, hills or land above the Blue Line. Nothing buildable is within {len:${SNAP_RADIUS}} of that spot.`
      : `Centers need buildable ground: not water, the floodway or steep or rough land. Nothing buildable is within {len:${SNAP_RADIUS}} of that spot.`;
  }

  private mapCenter(): { x: number; y: number } | null {
    return this.world.toLocal(this.world.controls.target);
  }

  // ----------------------------------------------------------------- undo and toast
  private pushUndo(label: string): void {
    this.undoStack.push({ label, snap: snapshot(this.params) });
    if (this.undoStack.length > MAX_UNDO) this.undoStack.shift();
  }

  /** Undo the last edit. */
  undo(): void {
    const u = this.undoStack.pop();
    if (!u) return;
    restore(this.params, u.snap);
    this.closeAll();
    this.ground = null;
    this.host.change();
    this.say(`Undid: ${u.label}.`, false);
  }

  get canUndo(): boolean { return this.undoStack.length > 0; }

  /** A message with, when an edit was just made, an Undo button. */
  private say(text: string, withUndo: boolean): void {
    window.clearTimeout(this.toastTimer);
    this.toast.replaceChildren(el('span', {}, text));
    if (withUndo && this.canUndo) {
      const b = el('button', { type: 'button', class: 'ct-undo' }, 'Undo');
      b.addEventListener('click', () => this.undo());
      this.toast.append(b);
    }
    this.toast.hidden = false;
    this.toastTimer = window.setTimeout(() => { this.toast.hidden = true; }, TOAST_MS);
  }

  private edited(label: string): void {
    this.ground = null;
    this.host.note('');
    this.host.change();
    this.say(label, true);
  }

  // ----------------------------------------------------------------- the edits
  /** Add a center. `at` is where the user pointed; it is snapped to buildable ground. */
  add(at: { x: number; y: number }, tier: CenterTier): boolean {
    const s = this.snap(at.x, at.y);
    if (!s) { this.host.note(this.refusal()); return false; }
    this.pushUndo('added a center');
    if (this.growth) {
      const list = this.seeds().map((m) => ({ ...m, core: tier === 'core' ? false : m.core }));
      list.push({ x: s.x, y: s.y, core: tier === 'core' || list.length === 0 });
      if (!this.commitSeeds(list, list.length - 1)) { this.undoStack.pop(); return false; }
      this.selected = null;
      this.edited('Seed added.');
      return true;
    }
    const id = addCenter(this.params, s.x, s.y, tier);
    if (!id) {
      this.undoStack.pop();
      this.host.note(FULL);
      return false;
    }
    this.selected = id;
    this.popMode = 'view';
    this.edited('Center added.');
    return true;
  }

  /** Remove a center the caller has confirmed (a computed center is dropped and can be restored). */
  remove(id: string): void {
    const c = this.center(id);
    if (!c || locked(this.plan, c)) return;
    if (this.growth) {
      const list = this.seeds().map((m) => ({ ...m }));
      const k = this.seedIndex(c);
      if (list.length <= 1 || k < 0) return this.host.note('Keep at least one seed.');
      this.pushUndo(`removed ${c.name}`);
      const wasCore = list[k].core;
      list.splice(k, 1);
      if (wasCore) list[0].core = true;
      this.commitSeeds(list, -1);
    } else {
      this.pushUndo(`removed ${c.name}`);
      removeCenter(this.params, c);
    }
    this.closeAll();
    this.edited(`Removed ${c.name}.`);
  }

  /** Bring one dropped center back, or all of them (`id` null). */
  restore(id: string | null): void {
    if (!this.params.excludedCenters.length) return;
    this.pushUndo(id === null ? 'restored the dropped centers' : 'restored a center');
    restoreCenter(this.params, id);
    this.edited(id === null ? 'Dropped centers restored.' : 'Center restored.');
  }

  private moveTo(c: ChosenCenter, at: { x: number; y: number }): boolean {
    const s = this.snap(at.x, at.y);
    if (!s) { this.host.note(`${this.refusal()} ${c.name} went back.`); this.render(); return false; }
    this.pushUndo(`moved ${c.name}`);
    if (this.growth) {
      const k = this.seedIndex(c);
      const list = this.seeds().map((m, i) => (i === k ? { ...m, x: s.x, y: s.y } : { ...m }));
      if (k < 0 || !this.commitSeeds(list, k)) { this.undoStack.pop(); return false; }
      this.selected = null;
    } else {
      const id = moveCenter(this.params, c, s.x, s.y);
      if (!id) {
        this.undoStack.pop();
        this.host.note(FULL);
        this.render();
        return false;
      }
      this.selected = id;
    }
    this.edited(`Moved ${c.name}.`);
    return true;
  }

  private retier(c: ChosenCenter, tier: CenterTier): void {
    if (c.tier === tier) return;
    this.pushUndo(`changed ${c.name}`);
    if (this.growth) {
      const k = this.seedIndex(c);
      this.commitSeeds(this.seeds().map((m, i) => ({ ...m, core: i === k })), -1);
      this.selected = null;
    } else setTier(this.params, c, tier);
    this.popMode = 'view';
    this.edited(`${c.name} is now a ${this.growth ? 'core seed' : tier === 'core' ? 'core' : `${tier} center`}.`);
  }

  private finishMove(at: { x: number; y: number }): void {
    const c = this.moving ? this.center(this.moving) : undefined;
    this.moving = null;
    this.paintBanner();
    if (c) this.moveTo(c, at);
    this.render();
  }

  // ----------------------------------------------------------------- growth seeds
  private seeds(): ManualSeed[] { return this.params.growth.manual ?? []; }

  /** The seed a growth center stands for (centers are the seeds, in order). */
  private seedIndex(c: ChosenCenter): number {
    const list = this.seeds();
    const k = this.centers().indexOf(c);
    return k >= 0 && k < list.length ? k : -1;
  }

  /** Apply a new list of seeds, each snapped to buildable ground. `changed` is the seed just added or moved (-1: none):
   *  if it cannot be built on, or repeats another, nothing changes. */
  private commitSeeds(list: ManualSeed[], changed: number): boolean {
    if (list.length > MAX_SEEDS) { this.host.note('Growth takes at most 16 seeds.'); return false; }
    const data = this.host.data;
    const ground = seedGround(data, this.params);
    const { cells, dropped } = resolveSeeds(data, ground, list);
    if (dropped) {
      const c = list[changed];
      const free = c && snapSeed(data, ground, c.x, c.y) >= 0;
      this.host.note(free ? 'There is already a seed there.' : this.refusal());
      this.render();
      return false;
    }
    const { nx, cellSize } = data.manifest;
    this.params.growth.manual = cells.map((i, k) => ({
      x: ((i % nx) + 0.5) * cellSize, y: (Math.floor(i / nx) + 0.5) * cellSize, core: k === 0,
    }));
    return true;
  }

  // ----------------------------------------------------------------- picking
  private pickXY(clientX: number, clientY: number): { x: number; y: number } | null {
    const canvas = this.world.renderer.domElement;
    const rect = canvas.getBoundingClientRect();
    const ndc = new THREE.Vector2(((clientX - rect.left) / rect.width) * 2 - 1, -((clientY - rect.top) / rect.height) * 2 + 1);
    const ray = new THREE.Raycaster();
    ray.setFromCamera(ndc, this.world.camera);
    const hit = ray.intersectObject(this.terrain.mesh, false)[0];
    return hit ? this.world.toLocal(hit.point) : null;
  }

  /** Where the pointer meets the terrain, in local meters. */
  private pick(e: PointerEvent): { x: number; y: number } | null {
    return this.pickXY(e.clientX, e.clientY);
  }

  /** Crosshair over ground a center can sit on, a not-allowed cursor over the rest. */
  private hoverCursor(e: PointerEvent): void {
    const now = performance.now();
    if (now - this.lastMove < 60) return;
    this.lastMove = now;
    const at = this.pick(e);
    this.world.renderer.domElement.style.cursor = !at ? '' : this.snap(at.x, at.y) ? 'crosshair' : 'not-allowed';
  }

  // ----------------------------------------------------------------- selecting
  /** Select a center: the map flies to it and its popover opens. Nothing is changed. */
  select(id: string, focus = false): void {
    const c = this.center(id);
    if (!c) return;
    this.ghost = null;
    this.selected = id;
    this.popMode = 'view';
    this.world.flyTo(this.world.toScene(c.x, c.y, this.terrain.groundY(c.x, c.y)));
    this.render();
    if (focus) this.popEl?.querySelector('button')?.focus();
  }

  private closePopover(): void {
    if (!this.selected) return;
    this.selected = null;
    this.popMode = 'view';
    this.render();
  }

  private closeAll(): void {
    this.selected = null;
    this.ghost = null;
    this.popMode = 'view';
    this.render();
  }

  private openGhostAt(at: { x: number; y: number } | null): void {
    if (!at) return;
    const s = this.snap(at.x, at.y);
    if (!s) { this.host.note(this.refusal()); this.say('Nothing buildable there.', false); return; }
    this.selected = null;
    this.host.note('');
    this.ghost = { x: s.x, y: s.y, tier: this.ghost?.tier ?? (this.growth ? 'town' : 'neighborhood') };
    this.render();
  }

  // ----------------------------------------------------------------- drawing
  /** Redraw the markers, the popover and the ghost. */
  render(): void {
    for (const g of [this.markers, this.overlay]) {
      for (const o of [...g.children]) {
        g.remove(o);
        (o as CSS2DObject).element.remove();
      }
    }
    if (this.active) this.centers().forEach((c) => this.marker(c));
    const sel = this.selected ? this.center(this.selected) : undefined;
    if (sel) this.popover(sel);
    if (this.ghost && this.active) this.ghostMarker();
    this.world.invalidate();
  }

  private place(div: HTMLElement, x: number, y: number, lift: number, group: THREE.Group, anchorBottom = false): CSS2DObject {
    const obj = new CSS2DObject(div);
    if (anchorBottom) obj.center.set(0.5, 1);
    obj.position.copy(this.world.toScene(x, y, this.terrain.groundY(x, y) + lift));
    group.add(obj);
    return obj;
  }

  private marker(c: ChosenCenter): void {
    const title = `${c.name}: ${this.tierName(c)}. Click for options, drag to move.`;
    const div = el('div', {
      class: `seed-marker ${c.tier}${c.id === this.selected ? ' selected' : ''}`, title, role: 'button', tabindex: '0', 'aria-label': title,
    }, el('span', { class: 'sm-dot' }));
    const obj = this.place(div, c.x, c.y, 30, this.markers);
    div.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); e.stopPropagation(); this.select(c.id, true); }
    });
    this.drag(div, obj, c);
  }

  private drag(div: HTMLElement, obj: CSS2DObject, c: ChosenCenter): void {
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
      if (moved) {
        if (!locked(this.plan, c)) this.moveTo(c, moved);
        else { this.host.note('The civic core anchors the plan: it stays where it is.'); this.render(); }
      } else if (e.shiftKey && c.tier !== 'core' && !locked(this.plan, c)) this.retier(c, 'core');
      else this.select(c.id);
    };
    div.addEventListener('pointerup', (e) => end(e, false));
    div.addEventListener('pointercancel', (e) => end(e, true));
  }

  private button(label: string, aria: string, onClick: () => void, cls = ''): HTMLButtonElement {
    const b = el('button', { type: 'button', class: `cp-btn ${cls}`.trim(), 'aria-label': aria }, label);
    b.addEventListener('click', (e) => { e.stopPropagation(); onClick(); });
    return b;
  }

  private popover(c: ChosenCenter): void {
    const clean = this.plan !== 'repair';
    const homes = c.duPerAcre.toFixed(0);
    const dens = clean || !c.duPerAcreBefore ? `${homes} homes/acre within a quarter mile` : `${c.duPerAcreBefore.toFixed(0)} \u2192 ${homes} homes/acre within a quarter mile`;
    const close = this.button('\u00d7', `Close ${c.name}`, () => this.closeAll(), 'cp-close');
    const div = el('div', { class: 'center-pop', role: 'dialog', 'aria-label': `${c.name}, ${this.tierName(c)}` },
      el('div', { class: 'cp-head' }, el('span', { class: `cp-dot tier-${c.tier}` }), el('strong', {}, c.name), close),
      el('div', { class: 'cp-meta' }, this.tierName(c)),
      el('div', { class: 'cp-meta' }, dens));
    div.addEventListener('pointerdown', (e) => e.stopPropagation());
    div.addEventListener('wheel', (e) => e.stopPropagation());
    const row = el('div', { class: 'cp-actions' });
    const isLocked = locked(this.plan, c);
    if (!this.active) {
      row.append(this.button('Edit centers\u2026', `Edit centers, starting with ${c.name}`, () => { this.host.enter(); this.select(c.id); }));
    } else if (isLocked) {
      row.append(el('span', { class: 'cp-note' }, 'The civic core anchors the plan: it cannot be moved or removed.'));
    } else if (this.popMode === 'confirm') {
      div.append(el('div', { class: 'cp-ask' }, this.growth
        ? `Remove ${c.name}? Growth starts from the remaining seeds.`
        : `Remove ${c.name}? The other centers stay as they are and take in its growth.`));
      row.append(
        this.button('Remove', `Remove ${c.name}`, () => this.remove(c.id), 'danger'),
        this.button('Keep', `Keep ${c.name}`, () => { this.popMode = 'view'; this.render(); }));
    } else if (this.popMode === 'tier') {
      const tiers: CenterTier[] = ['neighborhood', 'town', 'core'];
      for (const t of tiers) {
        const label = t === 'neighborhood' ? 'Neighborhood' : t === 'town' ? 'Town' : 'Core';
        const b = this.button(label, `Make ${c.name} a ${label.toLowerCase()} center`, () => this.retier(c, t), c.tier === t ? 'on' : '');
        b.disabled = c.tier === t;
        row.append(b);
      }
      row.append(this.button('Back', 'Back to the options', () => { this.popMode = 'view'; this.render(); }));
    } else {
      row.append(this.button('Move', `Move ${c.name}`, () => { this.moving = c.id; this.paintBanner(); this.closePopoverKeepMoving(); }));
      if (!this.growth) row.append(this.button('Change tier', `Change the tier of ${c.name}`, () => { this.popMode = 'tier'; this.render(); }));
      if (c.tier !== 'core') row.append(this.button('Make core', `Make ${c.name} a core`, () => this.retier(c, 'core')));
      row.append(this.button('Remove\u2026', `Remove ${c.name}`, () => {
        if (this.needsConfirm(c)) { this.popMode = 'confirm'; this.render(); } else this.remove(c.id);
      }, 'danger'));
    }
    div.append(row);
    if (!this.active && c.added) div.append(el('div', { class: 'cp-note' }, 'Placed by hand.'));
    this.popEl = div;
    this.place(div, c.x, c.y, 60, this.overlay, true);
  }

  private closePopoverKeepMoving(): void {
    this.selected = null;
    this.popMode = 'view';
    this.render();
  }

  private ghostMarker(): void {
    const g = this.ghost!;
    const tiers: CenterTier[] = this.growth ? ['town', 'core'] : ['neighborhood', 'town', 'core'];
    const names: Record<CenterTier, string> = { neighborhood: 'Neighborhood', town: 'Town', core: 'Core' };
    const note = el('div', { class: 'cp-note' });
    const paintNote = () => {
      const limit = this.plan === 'clean' ? 400 : SPACING[g.tier];
      const near = this.growth ? undefined : this.centers().find((c) => !c.added && Math.hypot(c.x - g.x, c.y - g.y) < limit);
      note.textContent = near ? `Replaces ${near.name}, which is too close.` : '';
    };
    const seg = el('div', { class: 'cp-tiers', role: 'radiogroup', 'aria-label': 'Tier of the new center' });
    for (const t of tiers) {
      const b = el('button', { type: 'button', role: 'radio', class: `cp-btn${g.tier === t ? ' on' : ''}`, 'aria-checked': String(g.tier === t) }, names[t]);
      b.addEventListener('click', (e) => {
        e.stopPropagation();
        g.tier = t;
        for (const o of seg.querySelectorAll('button')) { o.classList.toggle('on', o === b); o.setAttribute('aria-checked', String(o === b)); }
        paintNote();
      });
      seg.append(b);
    }
    paintNote();
    const add = this.button('Add', 'Add the center here', () => { if (this.add(g, g.tier)) { this.ghost = null; this.render(); } }, 'primary');
    const cancel = this.button('Cancel', 'Cancel adding a center', () => { this.ghost = null; this.render(); });
    const div = el('div', { class: 'center-pop ghost', role: 'dialog', 'aria-label': 'New center' },
      el('div', { class: 'cp-head' }, el('span', { class: 'cp-dot ghost-dot' }), el('strong', {}, 'New center here')),
      seg, note, el('div', { class: 'cp-actions' }, add, cancel));
    div.addEventListener('pointerdown', (e) => e.stopPropagation());
    div.addEventListener('wheel', (e) => e.stopPropagation());
    this.place(div, g.x, g.y, 60, this.overlay, true);
    const dot = el('div', { class: 'seed-marker ghost-marker', 'aria-hidden': 'true' }, el('span', { class: 'sm-dot' }));
    this.place(dot, g.x, g.y, 30, this.overlay);
  }
}
