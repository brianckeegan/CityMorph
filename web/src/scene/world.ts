import * as THREE from 'three';
import { MapControls } from 'three/addons/controls/MapControls.js';
import { CSS2DRenderer } from 'three/addons/renderers/CSS2DRenderer.js';
import { TouchControls } from './touchcontrols';

/**
 * Renderer, camera, controls and lighting. Coordinates: local meters (x east, y north)
 * map to three.js as X = x - cx, Z = -(y - cy), Y = up.
 */
export class World {
  readonly renderer: THREE.WebGLRenderer;
  readonly labels: CSS2DRenderer;
  readonly scene = new THREE.Scene();
  readonly camera: THREE.PerspectiveCamera;
  readonly controls: MapControls;
  readonly touch: TouchControls;
  readonly sun: THREE.DirectionalLight;
  private listeners: Array<() => void> = [];
  private needsRender = true;
  /** Horizontal shift (px) of the view's center, so the scene centers in the map area the panels leave. */
  private shift = 0;

  constructor(private host: HTMLElement, readonly cx: number, readonly cy: number, span: number) {
    this.renderer = new THREE.WebGLRenderer({ antialias: true, logarithmicDepthBuffer: true });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.05;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    // Sun and shadow camera are fixed, so shadows only need redrawing when geometry changes.
    this.renderer.shadowMap.autoUpdate = false;
    host.appendChild(this.renderer.domElement);

    this.labels = new CSS2DRenderer();
    this.labels.domElement.className = 'label-layer';
    host.appendChild(this.labels.domElement);

    const sky = new THREE.Color('#dfe6ea');
    this.scene.background = sky;
    this.scene.fog = new THREE.Fog(sky, span * 1.2, span * 3.2);

    this.camera = new THREE.PerspectiveCamera(40, 1, 5, span * 6);
    this.camera.position.set(span * 0.25, span * 0.55, span * 0.62);

    this.controls = new MapControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.08;
    this.controls.maxPolarAngle = Math.PI * 0.46;
    this.controls.minDistance = 150;
    this.controls.maxDistance = span * 2.2;
    this.controls.zoomToCursor = true;
    this.controls.addEventListener('change', () => this.invalidate());
    this.touch = new TouchControls(this, host);

    this.scene.add(new THREE.HemisphereLight('#f4f1e8', '#6b6a5d', 1.4));
    this.sun = new THREE.DirectionalLight('#fff6e6', 2.4);
    // Late-afternoon sun from the south-west, so mountain fronts and massings cast long shadows.
    this.sun.position.set(-span * 0.5, span * 0.45, span * 0.35);
    this.sun.castShadow = true;
    this.sun.shadow.mapSize.set(3072, 3072);
    const s = span * 0.7;
    Object.assign(this.sun.shadow.camera, { left: -s, right: s, top: s, bottom: -s, near: 10, far: span * 3 });
    this.sun.shadow.bias = -0.0004;
    this.sun.shadow.normalBias = 2;
    this.scene.add(this.sun, this.sun.target);

    new ResizeObserver(() => this.resize()).observe(host);
    this.resize();
    this.renderer.setAnimationLoop(() => this.frame());
  }

  toScene(x: number, y: number, z = 0): THREE.Vector3 {
    return new THREE.Vector3(x - this.cx, z, -(y - this.cy));
  }

  toLocal(v: THREE.Vector3): { x: number; y: number } {
    return { x: v.x + this.cx, y: -v.z + this.cy };
  }

  onFrame(fn: () => void): void {
    this.listeners.push(fn);
  }

  invalidate(geometryChanged = false): void {
    this.needsRender = true;
    if (geometryChanged) this.renderer.shadowMap.needsUpdate = true;
  }

  private resize(): void {
    const { clientWidth: w, clientHeight: h } = this.host;
    this.renderer.setSize(w, h);
    this.labels.setSize(w, h);
    this.camera.aspect = w / Math.max(h, 1);
    if (this.shift) this.camera.setViewOffset(w, h, -this.shift, 0, w, h);
    else this.camera.clearViewOffset();
    this.camera.updateProjectionMatrix();
    this.invalidate();
  }

  /** Glide the view to a point on the ground (scene coordinates), keeping the angle and, up to `maxDistance`, the distance. */
  flyTo(to: THREE.Vector3, maxDistance = 5000, ms = 550): void {
    const { camera, controls } = this;
    const offset = camera.position.clone().sub(controls.target);
    if (offset.length() > maxDistance) offset.setLength(maxDistance);
    const t0 = controls.target.clone(), c0 = camera.position.clone();
    const t1 = to.clone(), c1 = to.clone().add(offset);
    const still = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    const start = performance.now();
    const token = (this.flight = {});
    const step = () => {
      if (this.flight !== token) return; // another flight, or the user took the camera
      const k = still ? 1 : Math.min(1, (performance.now() - start) / ms);
      const e = k * k * (3 - 2 * k);
      controls.target.lerpVectors(t0, t1, e);
      camera.position.lerpVectors(c0, c1, e);
      this.invalidate();
      if (k < 1) requestAnimationFrame(step);
    };
    step();
  }
  private flight: object | null = null;

  /** Center the view `px` to the right of the canvas center (negative: left), e.g. between open panels. */
  setFocusShift(px: number): void {
    const shift = Math.round(px);
    if (shift === this.shift) return;
    this.shift = shift;
    this.resize();
  }

  private frame(): void {
    const moved = this.controls.update();
    if (!moved && !this.needsRender) return;
    this.needsRender = false;
    for (const fn of this.listeners) fn();
    this.renderer.render(this.scene, this.camera);
    this.labels.render(this.scene, this.camera);
  }
}
