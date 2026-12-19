import * as THREE from 'three';
import type { World } from '../scene/world';
import {
  MAX_EXAGGERATION, MAX_TILT, MIN_EXAGGERATION, bearingDelta, bearingFromUp, bearingLabel, clampExaggeration, clampTilt,
  ease, offsetForView, tiltFromOffset, wrapBearing,
} from '../scene/viewmath';
import { attachTip, el, slider } from './dom';
import { HELP } from './help';
import { lv, tour } from './levels';

const STORE = 'citymorph.view';
const ANIM_MS = 250;
const THROTTLE_MS = 90;

interface Saved { bearing: number; tilt: number; exaggeration: number }

/**
 * The map-view cluster: compass, rotate, tilt, plan view, reset and terrain relief. Rotating and tilting
 * orbit the camera around its current target at a constant distance, so pan and zoom keep working; the
 * moves animate briefly unless the user prefers reduced motion. Bearing, tilt and relief persist.
 */
export class ViewCluster {
  readonly root: HTMLElement;
  private compassNeedle: SVGElement;
  private compassText: HTMLElement;
  private tiltSlider;
  private exagSlider;
  private anim = 0;
  private lastExag = 0;
  private exagTimer = 0;
  private home: { target: THREE.Vector3; offset: THREE.Vector3 };
  private readonly reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)');
  private saveTimer = 0;

  constructor(private world: World, exaggeration: number, private onExaggeration: (v: number) => void) {
    const { camera, controls } = world;
    this.home = { target: controls.target.clone(), offset: camera.position.clone().sub(controls.target) };

    const startExaggeration = exaggeration;
    const saved = this.load();
    if (saved) exaggeration = saved.exaggeration;

    this.compassNeedle = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    this.compassNeedle.setAttribute('viewBox', '-16 -16 32 32');
    this.compassNeedle.setAttribute('aria-hidden', 'true');
    this.compassNeedle.innerHTML =
      '<circle r="14" fill="#fff" stroke="currentColor" stroke-opacity="0.25"/>' +
      '<path d="M0 -11 L4 1 L0 -1.5 L-4 1 Z" fill="#c0392f"/><path d="M0 11 L4 -1 L0 1.5 L-4 -1 Z" fill="#8a8a94"/>';
    this.compassText = el('span', { class: 'view-bearing' }, '0\u00b0 N');
    const compass = el('button', { type: 'button', class: 'view-compass' });
    compass.append(this.compassNeedle, this.compassText);
    compass.addEventListener('click', () => this.animateTo({ bearing: 0 }));

    const btn = (label: string, text: string, help: keyof typeof HELP, fn: (e: MouseEvent) => void) => {
      const b = el('button', { type: 'button', class: 'view-btn', 'aria-label': label }, text);
      b.addEventListener('click', fn);
      attachTip(b, HELP[help]);
      return b;
    };
    const step = (e: MouseEvent) => (e.shiftKey ? 45 : 15);
    const left = btn('Rotate left', '\u21b6', 'view.rotateLeft', (e) => this.rotate(-step(e)));
    const right = btn('Rotate right', '\u21b7', 'view.rotateRight', (e) => this.rotate(step(e)));
    const plan = btn('Plan view', 'Plan view', 'view.plan', () => this.animateTo({ bearing: 0, tilt: 0 }));
    const reset = btn('Reset view', 'Reset', 'view.reset', () => this.reset());
    plan.classList.add('wide');
    reset.classList.add('wide');
    attachTip(compass, HELP['view.compass']);

    this.tiltSlider = slider({
      label: 'Tilt', min: 0, max: MAX_TILT, step: 1, value: Math.round(this.tilt()), format: (v) => `${Math.round(v)}\u00b0`,
      help: HELP['view.tilt'], onInput: (v) => { cancelAnimationFrame(this.anim); this.goal = null; this.setView(this.bearing(), v); },
    });
    this.exagSlider = slider({
      label: 'Terrain relief', min: MIN_EXAGGERATION, max: MAX_EXAGGERATION, step: 0.1, value: exaggeration,
      format: (v) => `${v.toFixed(1)}\u00d7`, help: HELP.relief, onInput: (v) => this.throttleExaggeration(v),
    });
    this.exagSlider.root.querySelector('input')!.addEventListener('change', (e) => {
      window.clearTimeout(this.exagTimer);
      this.applyExaggeration(Number((e.target as HTMLInputElement).value));
    });

    this.root = el('div', { class: 'view-cluster panel', role: 'group', 'aria-label': 'Map view controls' },
      el('div', { class: 'view-row' }, left, compass, right),
      el('div', { class: 'view-row' }, plan, reset),
      lv('view.tilt', this.tiltSlider.root), tour('view-relief', lv('view.relief', this.exagSlider.root)));
    lv('view', tour('view-panel', this.root));

    this.lastExag = exaggeration;
    this.startExaggeration = startExaggeration;
    this.applied = true;

    if (saved) this.setView(saved.bearing, saved.tilt);
    controls.addEventListener('change', () => this.sync());
    document.addEventListener('keydown', (e) => this.onKey(e));
    this.sync();
  }

  // ------------------------------------------------------------------ camera
  private offset(): THREE.Vector3 {
    return this.world.camera.position.clone().sub(this.world.controls.target);
  }

  private bearing(): number {
    this.world.camera.updateMatrixWorld();
    const up = new THREE.Vector3().setFromMatrixColumn(this.world.camera.matrixWorld, 1);
    return bearingFromUp(up);
  }

  private tilt(): number {
    return tiltFromOffset(this.offset());
  }

  /** Put the camera at a bearing and tilt around its target, keeping its distance. */
  private setView(bearing: number, tilt: number, noAnim = true): void {
    const { camera, controls } = this.world;
    const distance = Math.max(this.offset().length(), 1);
    const o = offsetForView({ bearing, tilt, distance });
    camera.position.set(controls.target.x + o.x, controls.target.y + o.y, controls.target.z + o.z);
    camera.lookAt(controls.target);
    camera.updateMatrixWorld();
    controls.update();
    this.world.invalidate();
    if (noAnim) this.sync();
  }

  private rotate(delta: number): void {
    this.animateTo({ bearing: this.targetBearing() + delta });
  }

  private tiltBy(delta: number): void {
    this.animateTo({ tilt: clampTilt(this.targetTilt() + delta) });
  }

  private goal: { bearing: number; tilt: number } | null = null;
  private targetBearing(): number {
    return this.goal ? this.goal.bearing : this.bearing();
  }
  private targetTilt(): number {
    return this.goal ? this.goal.tilt : this.tilt();
  }

  private animateTo(to: { bearing?: number; tilt?: number }): void {
    const from = { bearing: this.bearing(), tilt: this.tilt() };
    const goal = {
      bearing: to.bearing ?? this.targetBearing(),
      tilt: clampTilt(to.tilt ?? this.targetTilt()),
    };
    this.goal = goal;
    this.run((t) => this.setView(from.bearing + bearingDelta(from.bearing, goal.bearing) * t, from.tilt + (goal.tilt - from.tilt) * t, false));
  }

  private reset(): void {
    const { camera, controls } = this.world;
    const from = { target: controls.target.clone(), dist: this.offset().length(), b: this.bearing(), tilt: this.tilt() };
    const homeBearing = Math.atan2(-this.home.offset.x, this.home.offset.z) * 180 / Math.PI;
    const homeTilt = tiltFromOffset(this.home.offset);
    const homeDist = this.home.offset.length();
    this.goal = { bearing: wrapBearing(homeBearing), tilt: homeTilt };
    this.run((t) => {
      controls.target.lerpVectors(from.target, this.home.target, t);
      const o = offsetForView({
        bearing: from.b + bearingDelta(from.b, homeBearing) * t, tilt: from.tilt + (homeTilt - from.tilt) * t,
        distance: from.dist + (homeDist - from.dist) * t,
      });
      camera.position.set(controls.target.x + o.x, controls.target.y + o.y, controls.target.z + o.z);
      camera.lookAt(controls.target);
      camera.updateMatrixWorld();
      controls.update();
      this.world.invalidate();
      this.sync();
    });
  }

  /** Run `step(t)` for t from 0 to 1 over ~250 ms (a single jump under reduced motion). */
  private run(step: (t: number) => void): void {
    cancelAnimationFrame(this.anim);
    if (this.reduced?.matches) {
      step(1);
      this.goal = null;
      return;
    }
    const t0 = performance.now();
    const tick = (now: number) => {
      const t = Math.min(1, (now - t0) / ANIM_MS);
      step(ease(t));
      if (t < 1) this.anim = requestAnimationFrame(tick);
      else this.goal = null;
    };
    this.anim = requestAnimationFrame(tick);
  }

  // ------------------------------------------------------------------ readout and persistence
  private sync(): void {
    const b = this.bearing();
    const tilt = this.tilt();
    this.compassNeedle.style.transform = `rotate(${(-b).toFixed(1)}deg)`;
    this.compassText.textContent = bearingLabel(b);
    this.root.dataset.bearing = b.toFixed(1);
    this.root.dataset.tilt = tilt.toFixed(1);
    this.tiltSlider.set(Math.round(tilt));
    window.clearTimeout(this.saveTimer);
    if (!this.held) this.saveTimer = window.setTimeout(() => this.save(), 300);
  }

  private save(): void {
    const s: Saved = { bearing: Math.round(this.bearing() * 10) / 10, tilt: Math.round(this.tilt() * 10) / 10, exaggeration: this.lastExag };
    try {
      localStorage.setItem(STORE, JSON.stringify(s));
    } catch {
      // No storage: the view just won't persist.
    }
  }

  private load(): Saved | null {
    try {
      const s = JSON.parse(localStorage.getItem(STORE) ?? 'null');
      if (s && [s.bearing, s.tilt, s.exaggeration].every((v) => typeof v === 'number' && Number.isFinite(v))) {
        return { bearing: wrapBearing(s.bearing), tilt: clampTilt(s.tilt), exaggeration: clampExaggeration(s.exaggeration) };
      }
    } catch {
      // Corrupt entry: ignore it.
    }
    return null;
  }

  private held = false;

  /**
   * Stop saving the view until the person next uses the map or the keyboard. A shared link sets the camera
   * and must not overwrite the view this browser remembers (issue #92); the first thing they do releases it.
   */
  holdSaves(): void {
    this.held = true;
    const release = () => {
      this.held = false;
      for (const t of ['pointerdown', 'wheel', 'keydown'] as const) window.removeEventListener(t, release, true);
    };
    for (const t of ['pointerdown', 'wheel', 'keydown'] as const) window.addEventListener(t, release, true);
  }

  // ------------------------------------------------------------------ terrain relief
  /** Redraw while dragging, at most every ~90 ms; the last value always lands. */
  private throttleExaggeration(v: number): void {
    const now = performance.now();
    window.clearTimeout(this.exagTimer);
    if (now - this.exagStamp >= THROTTLE_MS) this.applyExaggeration(v);
    else this.exagTimer = window.setTimeout(() => this.applyExaggeration(v), THROTTLE_MS);
  }
  private exagStamp = 0;

  private applyExaggeration(v: number): void {
    this.exagStamp = performance.now();
    if (v === this.lastExag && this.applied) return;
    this.applied = true;
    this.lastExag = v;
    this.onExaggeration(v);
    this.save();
  }
  private applied = false;
  private startExaggeration = 0;

  /** Apply a saved terrain relief that differs from the terrain's default. Call once the scene is built. */
  restore(): void {
    if (this.lastExag !== this.startExaggeration) this.onExaggeration(this.lastExag);
  }

  /** Set relief from outside (e.g. restoring state). */
  setExaggeration(v: number): void {
    this.exagSlider.set(v);
    this.applyExaggeration(v);
  }

  // ------------------------------------------------------------------ keyboard
  private onKey(e: KeyboardEvent): void {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const t = e.target as HTMLElement | null;
    if (t?.closest('select, textarea, [contenteditable], input:not([type=range]):not([type=checkbox]):not([type=radio])')) return;
    const big = e.shiftKey ? 45 : 15;
    switch (e.key.toLowerCase()) {
      case 'q': this.rotate(-big); break;
      case 'e': this.rotate(big); break;
      case 'r': this.tiltBy(10); break;
      case 'f': this.tiltBy(-10); break;
      default: return;
    }
    e.preventDefault();
  }
}
