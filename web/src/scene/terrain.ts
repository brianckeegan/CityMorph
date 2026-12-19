import * as THREE from 'three';
import type { CityBundle } from '../data/load';
import type { World } from './world';

/**
 * Terrain mesh from the DEM heightmap. Its material blends three draped layers in the
 * shader so each can update at its own pace: a static basemap, a one-texel-per-cell
 * model layer (recolored every model run, ~130 KB), and a vector overlay that redraws
 * only when its own settings change.
 */
/** Texels per model cell along each axis in the per-cell layer. */
export const CELL_PX = 5;

export class Terrain {
  readonly mesh: THREE.Mesh;
  readonly baseCanvas: HTMLCanvasElement;
  readonly baseCtx: CanvasRenderingContext2D;
  readonly baseTexture: THREE.CanvasTexture;
  readonly cellPixels: Uint8Array;
  readonly cellTexture: THREE.DataTexture;
  /** Vector overlay canvas (transparent). */
  readonly canvas: HTMLCanvasElement;
  readonly ctx: CanvasRenderingContext2D;
  readonly texture: THREE.CanvasTexture;
  readonly width: number; // extent width (m)
  readonly height: number; // extent height (m)
  exaggeration = 1.4;
  private geometry: THREE.PlaneGeometry;

  constructor(private world: World, private city: CityBundle) {
    const { extent, heightmap } = city.manifest;
    this.width = extent[2] - extent[0];
    this.height = extent[3] - extent[1];
    const { w, h } = heightmap;
    this.geometry = new THREE.PlaneGeometry(this.width, this.height, w - 1, h - 1);
    this.geometry.rotateX(-Math.PI / 2);

    // Layer 1: static basemap (hillshade + open space), modest resolution.
    this.baseCanvas = document.createElement('canvas');
    this.baseCanvas.width = 2048;
    this.baseCanvas.height = Math.round((2048 * this.height) / this.width);
    this.baseCtx = this.baseCanvas.getContext('2d')!;
    this.baseTexture = new THREE.CanvasTexture(this.baseCanvas);
    // Layer 2: CELL_PX x CELL_PX texels per model cell (room for a clean-slate street
    // grid and transit lines), recolored on every model result.
    const { nx, ny } = city.manifest;
    this.cellPixels = new Uint8Array(nx * CELL_PX * ny * CELL_PX * 4);
    this.cellTexture = new THREE.DataTexture(this.cellPixels, nx * CELL_PX, ny * CELL_PX, THREE.RGBAFormat);
    this.cellTexture.magFilter = THREE.NearestFilter;
    this.cellTexture.minFilter = THREE.NearestFilter;
    // Layer 3: crisp vector overlay (flood, buffers, water, streets), transparent.
    this.canvas = document.createElement('canvas');
    this.canvas.width = 4096;
    this.canvas.height = Math.round((4096 * this.height) / this.width);
    this.ctx = this.canvas.getContext('2d')!;
    this.texture = new THREE.CanvasTexture(this.canvas);
    const aniso = world.renderer.capabilities.getMaxAnisotropy();
    for (const tex of [this.baseTexture, this.cellTexture, this.texture]) {
      tex.colorSpace = THREE.SRGBColorSpace;
      tex.anisotropy = aniso;
    }

    const material = new THREE.MeshStandardMaterial({ map: this.baseTexture, roughness: 0.95, metalness: 0 });
    material.onBeforeCompile = (shader) => {
      shader.uniforms.cellMap = { value: this.cellTexture };
      shader.uniforms.overlayMap = { value: this.texture };
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <map_pars_fragment>', '#include <map_pars_fragment>\nuniform sampler2D cellMap;\nuniform sampler2D overlayMap;')
        .replace('#include <map_fragment>', `#include <map_fragment>
          vec4 cellC = texture2D(cellMap, vMapUv);
          diffuseColor.rgb = mix(diffuseColor.rgb, cellC.rgb, cellC.a);
          vec4 overC = texture2D(overlayMap, vMapUv);
          diffuseColor.rgb = mix(diffuseColor.rgb, overC.rgb, overC.a);`);
    };
    this.mesh = new THREE.Mesh(this.geometry, material);
    this.mesh.receiveShadow = true;
    this.mesh.castShadow = true;
    this.mesh.position.set(this.width / 2 - world.cx, 0, -(this.height / 2 - world.cy));
    world.scene.add(this.mesh);
    this.applyHeights();
  }

  /** Terrain elevation (m, true scale) at local coordinates. */
  elevation(x: number, y: number): number {
    const { w, h, res } = this.city.manifest.heightmap;
    const fx = Math.min(Math.max(x / res - 0.5, 0), w - 1.001);
    const fy = Math.min(Math.max(y / res - 0.5, 0), h - 1.001);
    const x0 = Math.floor(fx), y0 = Math.floor(fy);
    const tx = fx - x0, ty = fy - y0;
    const H = this.city.heights;
    const a = H[y0 * w + x0], b = H[y0 * w + x0 + 1];
    const c = H[(y0 + 1) * w + x0], d = H[(y0 + 1) * w + x0 + 1];
    return (a * (1 - tx) + b * tx) * (1 - ty) + (c * (1 - tx) + d * tx) * ty;
  }

  /** Scene-space Y of the ground at local coordinates (exaggerated, relative to datum). */
  groundY(x: number, y: number): number {
    return (this.elevation(x, y) - this.city.manifest.heightmap.min) * this.exaggeration;
  }

  setExaggeration(v: number): void {
    this.exaggeration = v;
    this.applyHeights();
  }

  private applyHeights(): void {
    const { w, h, min } = this.city.manifest.heightmap;
    const pos = this.geometry.attributes.position as THREE.BufferAttribute;
    // PlaneGeometry rows run north -> south after rotation; heightmap row 0 is south.
    for (let r = 0; r < h; r++)
      for (let c = 0; c < w; c++) {
        const v = r * w + c;
        pos.setY(v, (this.city.heights[(h - 1 - r) * w + c] - min) * this.exaggeration);
      }
    pos.needsUpdate = true;
    this.geometry.computeVertexNormals();
    this.geometry.computeBoundingSphere();
    this.world.invalidate(true);
  }

  /** Canvas pixel for local meters. */
  px(x: number, y: number): [number, number] {
    return [(x / this.width) * this.canvas.width, (1 - y / this.height) * this.canvas.height];
  }

  get pxPerMeter(): number {
    return this.canvas.width / this.width;
  }

  commitBase(): void {
    this.baseTexture.needsUpdate = true;
    this.world.invalidate();
  }

  commitCells(): void {
    this.cellTexture.needsUpdate = true;
    this.world.invalidate();
  }

  commitOverlay(): void {
    this.texture.needsUpdate = true;
    this.world.invalidate();
  }
}
