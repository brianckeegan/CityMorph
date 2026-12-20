import * as THREE from 'three';
import type { World } from './world';
import { TwoFingerGesture, type GestureDelta, type Pair, type Pt } from './gestures';
import { bearingFromUp, clampTilt, offsetForView, tiltFromOffset } from './viewmath';

const UP = new THREE.Vector3(0, 1, 0);

/**
 * Two-finger touch gestures for the map: pinch zooms toward the midpoint of the fingers, a twist turns the
 * heading around the vertical line through the midpoint, and a parallel vertical drag tilts. One finger
 * still pans through `MapControls`, which ignores two-finger input here. The gesture rules live in
 * `gestures.ts`; this class applies them to the camera.
 */
export class TouchControls {
  private tracks = new Map<number, Pt>();
  private gesture: TwoFingerGesture | null = null;
  private ray = new THREE.Raycaster();

  constructor(private world: World, host: HTMLElement) {
    const { controls } = world;
    // Two fingers belong to this class, not to MapControls (-1 matches no touch action).
    (controls.touches as { TWO: number }).TWO = -1;

    // Capture phase: seed markers stop their own pointer events, and a pinch must still see both fingers.
    host.addEventListener('pointerdown', (e) => this.down(e), true);
    host.addEventListener('pointermove', (e) => this.move(e), true);
    host.addEventListener('pointerup', (e) => this.up(e), true);
    host.addEventListener('pointercancel', (e) => this.up(e), true);
    // iOS Safari's own pinch and rotate over the map: the panels are outside the host and keep theirs.
    for (const t of ['gesturestart', 'gesturechange', 'gestureend']) {
      host.addEventListener(t, (e) => e.preventDefault(), { passive: false });
    }
  }

  /** True while two fingers are driving the camera. */
  get active(): boolean {
    return this.gesture !== null;
  }

  private down(e: PointerEvent): void {
    if (e.pointerType !== 'touch') return;
    if ((e.target as HTMLElement | null)?.closest?.('.seed-marker, .center-pop')) return;
    this.tracks.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (this.tracks.size === 2) this.gesture = new TwoFingerGesture(this.pair());
    else if (this.tracks.size > 2) this.gesture = null;
    // Once a second finger is down, MapControls must not pan with the one it may have seen (a finger on a
    // label never reaches it). It stays off until every finger is up, so the last finger does not jump the map.
    if (this.tracks.size >= 2) this.world.controls.enabled = false;
  }

  private move(e: PointerEvent): void {
    if (!this.tracks.has(e.pointerId)) return;
    this.tracks.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (this.gesture && this.tracks.size === 2) {
      // The two fingers' moves arrive as separate events: read both once per frame, so a half-updated
      // pair never looks like a twist.
      if (!this.frame) this.frame = requestAnimationFrame(() => this.flush());
      e.preventDefault();
    }
  }

  private frame = 0;

  private flush(): void {
    this.frame = 0;
    if (this.gesture && this.tracks.size === 2) this.apply(this.gesture.update(this.pair()));
  }

  private up(e: PointerEvent): void {
    this.tracks.delete(e.pointerId);
    if (this.tracks.size < 2) {
      this.gesture = null;
      cancelAnimationFrame(this.frame);
      this.frame = 0;
    }
    if (this.tracks.size === 0) this.world.controls.enabled = true;
  }

  private pair(): Pair {
    const [a, b] = [...this.tracks.values()];
    return [a, b];
  }

  /** Where the screen point meets the horizontal plane through the camera's target. */
  private ground(p: Pt): THREE.Vector3 | null {
    const { camera, controls, renderer } = this.world;
    const rect = renderer.domElement.getBoundingClientRect();
    const ndc = new THREE.Vector2(((p.x - rect.left) / rect.width) * 2 - 1, -((p.y - rect.top) / rect.height) * 2 + 1);
    this.ray.setFromCamera(ndc, camera);
    const plane = new THREE.Plane(UP, -controls.target.y);
    return this.ray.ray.intersectPlane(plane, new THREE.Vector3());
  }

  private apply(d: GestureDelta): void {
    const { camera, controls } = this.world;
    camera.updateMatrixWorld();
    const anchor = this.ground(d.prevMid) ?? controls.target.clone();

    if (d.zoom !== 1) {
      const dist = camera.position.distanceTo(controls.target);
      const next = Math.min(controls.maxDistance, Math.max(controls.minDistance, dist / d.zoom));
      const k = dist / next;
      // Scaling about the anchor keeps the ground under the fingers where it is on screen.
      camera.position.sub(anchor).multiplyScalar(1 / k).add(anchor);
      controls.target.sub(anchor).multiplyScalar(1 / k).add(anchor);
    }
    if (d.heading !== 0) {
      const a = -d.heading * Math.PI / 180;
      camera.position.sub(anchor).applyAxisAngle(UP, a).add(anchor);
      controls.target.sub(anchor).applyAxisAngle(UP, a).add(anchor);
    }
    camera.lookAt(controls.target);
    camera.updateMatrixWorld();

    if (d.tilt !== 0) {
      const offset = camera.position.clone().sub(controls.target);
      const up = new THREE.Vector3().setFromMatrixColumn(camera.matrixWorld, 1);
      const o = offsetForView({
        bearing: bearingFromUp(up), tilt: clampTilt(tiltFromOffset(offset) + d.tilt), distance: Math.max(offset.length(), 1),
      });
      camera.position.set(controls.target.x + o.x, controls.target.y + o.y, controls.target.z + o.z);
      camera.lookAt(controls.target);
      camera.updateMatrixWorld();
    }
    if (d.pan.x !== 0 || d.pan.y !== 0) {
      // Slide the map so the anchor ends up under the fingers' new midpoint.
      const now = this.ground(d.mid);
      if (now) {
        const shift = anchor.clone().sub(now);
        shift.y = 0;
        camera.position.add(shift);
        controls.target.add(shift);
      }
    }
    controls.update();
    this.world.invalidate();
  }
}
