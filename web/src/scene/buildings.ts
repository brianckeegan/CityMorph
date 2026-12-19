import * as THREE from 'three';
import type { Buildings, CityBundle } from '../data/load';
import { Domain, type CellData, type SimResult } from '../types';
import { ZONE_COLORS, CHANGE_RAMP, LOSS_RAMP, lossColor } from './palette';
import { FLAG_PARTLY, FLAG_REMOVED, buildingShares, classifyBuildings } from './buildingFlags';
import type { Terrain } from './terrain';
import type { World } from './world';
import { classifyUse, nativeForm, USES, USE_INDEX, USE_SHADE, type Use } from './landUse';
import { civicShare, isCivic } from '../sim/civic';
import { DISTRICT_CELLS, planSites, siteScore, type Site } from './redevelop';
import { edgeInsets, gridBlockRings, HALF_ROW, placeMassings, pointInRing, rectFrame, RoadIndex, type BlockInput } from './placement';

const srgb = (c: [number, number, number]) => new THREE.Color().setRGB(c[0] / 255, c[1] / 255, c[2] / 255, THREE.SRGBColorSpace);

/**
 * Adds the zoom-in change flags to a standard material, driven by one uniform (`uBlend`, 0-1)
 * so zooming never rebuilds geometry. `flagged`: a per-vertex `flag` attribute marks partly
 * vacated buildings (a solid red tint; the removed ghost carries the stripes); otherwise the whole mesh tints toward `tint`.
 */
function patchFlags(mat: THREE.MeshStandardMaterial, key: string, uBlend: { value: number }, opts: { flagged: boolean; tint: THREE.Color; amount: number; stripes?: boolean; ghost?: boolean; shades?: number[] }): void {
  mat.customProgramCacheKey = () => key;
  mat.onBeforeCompile = (sh) => {
    sh.uniforms.uBlend = uBlend;
    sh.uniforms.uTint = { value: opts.tint };
    sh.uniforms.uDeep = { value: srgb(LOSS_RAMP[3]) };
    if (opts.shades) sh.uniforms.uShade = { value: opts.shades };
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', `#include <common>
        ${opts.flagged ? 'attribute float flag; varying float vFlag;' : ''}
        ${opts.shades ? 'attribute float aUse; varying float vUse;' : ''}
        varying vec3 vFlagPos;`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        ${opts.flagged ? 'vFlag = flag;' : ''}
        ${opts.shades ? 'vUse = aUse;' : ''}
        vFlagPos = (modelMatrix * ${opts.flagged || opts.ghost ? 'vec4(position, 1.0)' : 'instanceMatrix * vec4(position, 1.0)'}).xyz;`);
    // Diagonal stripes in world space: a pattern cue that does not rest on hue.
    const stripe = 'float band = step(0.5, fract((vFlagPos.x + vFlagPos.z) / 9.0));';
    let body: string;
    if (opts.ghost) body = `${stripe} diffuseColor.rgb = mix(uTint, uDeep, band * 0.7); diffuseColor.a *= uBlend * mix(0.6, 0.38, band);`;
    else if (opts.flagged) body = `${stripe} float on = step(0.5, vFlag) * uBlend; diffuseColor.rgb = mix(diffuseColor.rgb, uTint, on * ${opts.amount.toFixed(2)});`;
    else if (opts.shades) body = `diffuseColor.rgb = mix(diffuseColor.rgb, min(uTint * uShade[int(vUse + 0.5)], vec3(1.0)), uBlend * ${opts.amount.toFixed(2)});`;
    else body = `diffuseColor.rgb = mix(diffuseColor.rgb, uTint, uBlend * ${opts.amount.toFixed(2)});`;
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>
        uniform float uBlend; uniform vec3 uTint; uniform vec3 uDeep;
        ${opts.flagged ? 'varying float vFlag;' : ''}
        ${opts.shades ? 'varying float vUse; uniform float uShade[4];' : ''}
        varying vec3 vFlagPos;`)
      .replace('#include <color_fragment>', `#include <color_fragment>
        ${body}`);
  };
}

/** Existing OSM building footprints, extruded and merged into one mesh. */
export class ExistingBuildings {
  mesh: THREE.Mesh | null = null;
  /** Bounding boxes on a 50 m hash, so new massings can avoid existing structures. */
  readonly hash = new Map<number, number[]>();
  private boxes: Float32Array = new Float32Array(0);
  /** Per building: its cell, and its vertex range in the merged mesh (for retreat fading). */
  private bCx = new Float32Array(0);
  private bCy = new Float32Array(0);
  private bFrom = new Int32Array(0);
  private bCount = new Int32Array(0);
  private basePos = new Float32Array(0);
  private baseCol = new Float32Array(0);
  /** Zoom blend of the change flags (0 city scale, 1 zoomed in); shared by the body and ghost materials. */
  private readonly blend = { value: 0 };
  /** Translucent red copies of the removed buildings at their old height; rebuilt only when the plan changes. */
  private ghost: THREE.Mesh | null = null;
  /** Flag per building (kept, partly vacated, removed), and how many of each. */
  private flags: Uint8Array = new Uint8Array(0);
  private counts = { partly: 0, removed: 0 };
  private cellCount = new Map<number, number>();
  private loss: { r: SimResult; fields: CellData['fields']; nx: number; cellSize: number } | null = null;
  /** Buildings the new block-scale redevelopment replaces (issue #119); flagged removed like retreat's. */
  private replaced = new Set<number>();
  private grid = { nx: 1, cellSize: 100 };
  /** A clean slate or grown city draws only today's buildings on civic land (#135): the rest is flattened out of sight. */
  private keepOnly: CellData['fields'] | null = null;

  constructor(private world: World, private terrain: Terrain, private data: Buildings) {
    this.indexBoxes();
  }

  private key(cx: number, cy: number) {
    return cx * 100003 + cy;
  }

  private indexBoxes(): void {
    const { coords, starts } = this.data;
    const nb = starts.length;
    this.boxes = new Float32Array(nb * 4);
    for (let b = 0; b < nb; b++) {
      const s = starts[b], e = b + 1 < nb ? starts[b + 1] : coords.length / 2;
      let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
      for (let v = s; v < e; v++) {
        const x = coords[v * 2], y = coords[v * 2 + 1];
        x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y);
      }
      this.boxes.set([x0, y0, x1, y1], b * 4);
      for (let cx = Math.floor(x0 / 50); cx <= Math.floor(x1 / 50); cx++)
        for (let cy = Math.floor(y0 / 50); cy <= Math.floor(y1 / 50); cy++) {
          const k = this.key(cx, cy);
          const list = this.hash.get(k);
          if (list) list.push(b);
          else this.hash.set(k, [b]);
        }
    }
  }

  /**
   * Visits every nearby existing footprint (bounding box first, then the polygon's vertex
   * range in `coords`); true as soon as `hit` is.
   */
  anyFootprint(x0: number, y0: number, x1: number, y1: number, hit: (coords: ArrayLike<number>, from: number, to: number) => boolean): boolean {
    const { coords, starts } = this.data;
    const nb = starts.length;
    for (let cx = Math.floor(x0 / 50); cx <= Math.floor(x1 / 50); cx++)
      for (let cy = Math.floor(y0 / 50); cy <= Math.floor(y1 / 50); cy++) {
        const list = this.hash.get(this.key(cx, cy));
        if (!list) continue;
        for (const b of list) {
          const o = b * 4;
          if (x0 >= this.boxes[o + 2] || x1 <= this.boxes[o] || y0 >= this.boxes[o + 3] || y1 <= this.boxes[o + 1]) continue;
          if (hit(coords, starts[b], b + 1 < nb ? starts[b + 1] : coords.length / 2)) return true;
        }
      }
    return false;
  }

  build(): void {
    if (this.mesh) {
      this.world.scene.remove(this.mesh);
      this.mesh.geometry.dispose();
    }
    const { coords, starts, heights } = this.data;
    const pos: number[] = [];
    const col: number[] = [];
    const nb = starts.length;
    const bCx = new Float32Array(nb), bCy = new Float32Array(nb), bFrom = new Int32Array(nb), bCount = new Int32Array(nb);
    const wall = new THREE.Color('#e9e4d8');
    const roof = new THREE.Color('#bdb6a7');
    for (let b = 0; b < nb; b++) {
      const s = starts[b], e = b + 1 < nb ? starts[b + 1] : coords.length / 2;
      const pts: THREE.Vector2[] = [];
      let cx = 0, cy = 0;
      for (let v = s; v < e; v++) {
        pts.push(new THREE.Vector2(coords[v * 2], coords[v * 2 + 1]));
        cx += coords[v * 2];
        cy += coords[v * 2 + 1];
      }
      if (pts.length < 3) continue;
      cx /= pts.length;
      cy /= pts.length;
      bFrom[b] = pos.length / 3;
      bCx[b] = cx; bCy[b] = cy;
      const g = this.terrain.groundY(cx, cy);
      const top = g + heights[b];
      const bottom = g - 3;
      if (THREE.ShapeUtils.isClockWise(pts)) pts.reverse();
      for (let i = 0; i < pts.length; i++) {
        const a = pts[i], c = pts[(i + 1) % pts.length];
        const A = this.world.toScene(a.x, a.y), C = this.world.toScene(c.x, c.y);
        // Two triangles per wall, wound outward.
        pos.push(A.x, bottom, A.z, C.x, bottom, C.z, C.x, top, C.z, A.x, bottom, A.z, C.x, top, C.z, A.x, top, A.z);
        for (let k = 0; k < 6; k++) col.push(wall.r, wall.g, wall.b);
      }
      const tris = THREE.ShapeUtils.triangulateShape(pts, []);
      for (const t of tris)
        for (const idx of t) {
          const p = this.world.toScene(pts[idx].x, pts[idx].y);
          pos.push(p.x, top, p.z);
          col.push(roof.r, roof.g, roof.b);
        }
      bCount[b] = pos.length / 3 - bFrom[b];
    }
    this.bCx = bCx; this.bCy = bCy; this.bFrom = bFrom; this.bCount = bCount;
    this.basePos = new Float32Array(pos);
    this.baseCol = new Float32Array(col);
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
    geo.computeVertexNormals();
    geo.setAttribute('flag', new THREE.Float32BufferAttribute(new Float32Array(pos.length / 3), 1));
    const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.85, side: THREE.DoubleSide });
    patchFlags(mat, 'existing-flags', this.blend, { flagged: true, tint: srgb(LOSS_RAMP[1]), amount: 0.6 });
    this.mesh = new THREE.Mesh(geo, mat);
    this.mesh.castShadow = true;
    this.mesh.receiveShadow = true;
    this.world.scene.add(this.mesh);
    this.applyLoss();
    this.world.invalidate(true);
  }

  /**
   * Retreat at block scale: buildings in a cell that loses residents fade toward the loss color
   * in proportion to the share lost, and drop out where nearly everyone leaves. Pass null (or a
   * result with no retreat) to show every building as built.
   */
  setLoss(r: SimResult | null, fields: CellData['fields'], nx: number, cellSize: number): void {
    const had = this.loss !== null;
    this.grid = { nx, cellSize };
    this.loss = r && r.retreatedResidents + (r.consolidatedResidents ?? 0) + (r.declinedResidents ?? 0) + (r.dispersedResidents ?? 0) > 0 ? { r, fields, nx, cellSize } : null;
    if (this.loss || had) this.applyLoss();
  }

  /**
   * Existing buildings (indices) whose centroid lies inside `ring`, and what they add up to: their
   * count, the share of the ring's area they cover, and their mean height (m). Used to rank sites
   * for block-scale redevelopment.
   */
  inRing(ring: number[], area: number): { ids: number[]; coverage: number; height: number } {
    const ids: number[] = [];
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (let v = 0; v < ring.length; v += 2) {
      x0 = Math.min(x0, ring[v]); x1 = Math.max(x1, ring[v]); y0 = Math.min(y0, ring[v + 1]); y1 = Math.max(y1, ring[v + 1]);
    }
    const seen = new Set<number>();
    const { coords, starts, heights } = this.data;
    const nb = starts.length;
    let foot = 0, hs = 0;
    for (let cx = Math.floor(x0 / 50); cx <= Math.floor(x1 / 50); cx++)
      for (let cy = Math.floor(y0 / 50); cy <= Math.floor(y1 / 50); cy++) {
        const list = this.hash.get(this.key(cx, cy));
        if (!list) continue;
        for (const b of list) {
          if (seen.has(b)) continue;
          seen.add(b);
          if (this.bCount[b] === 0 || !pointInRing(this.bCx[b], this.bCy[b], ring)) continue;
          ids.push(b);
          hs += heights[b];
          const s = starts[b], e = b + 1 < nb ? starts[b + 1] : coords.length / 2;
          let a2 = 0;
          for (let v = s; v < e; v++) {
            const w = v + 1 < e ? v + 1 : s;
            a2 += coords[v * 2] * coords[w * 2 + 1] - coords[w * 2] * coords[v * 2 + 1];
          }
          foot += Math.abs(a2) / 2;
        }
      }
    return { ids, coverage: area > 0 ? foot / area : 0, height: ids.length ? hs / ids.length : 0 };
  }

  /** Show only the existing buildings on civic and institutional land, by `fields.civic` (null shows all). */
  setKeepOnly(fields: CellData['fields'] | null, nx: number, cellSize: number): void {
    if (fields === this.keepOnly) return;
    this.keepOnly = fields;
    this.grid = { nx, cellSize };
    this.applyLoss();
  }

  /** Mark the buildings that block-scale redevelopment replaces (none clears them); rebuilds the flags only on a change. */
  setReplaced(ids: Iterable<number>): void {
    const next = new Set(ids);
    if (next.size === this.replaced.size && [...next].every((b) => this.replaced.has(b))) return;
    this.replaced = next;
    this.applyLoss();
  }

  /** How many existing buildings the shown plan clears or partly vacates (0 when retreat is off or Today shows). */
  get flagCounts(): { partly: number; removed: number } {
    return this.counts;
  }

  /** Buildings the plan removes in grid cell `i` (for the inspector). */
  removedInCell(i: number): number {
    return this.cellCount.get(i) ?? 0;
  }

  /** Zoom blend of the removal flags, 0 (city scale) to 1 (zoomed in). */
  setFlagBlend(v: number): void {
    if (v === this.blend.value) return;
    this.blend.value = v;
    if (this.ghost) this.ghost.visible = v > 0.01 && (this.mesh?.visible ?? false);
    this.world.invalidate();
  }

  private applyLoss(): void {
    const geo = this.mesh?.geometry;
    if (!geo || this.basePos.length === 0) return;
    const pos = geo.getAttribute('position') as THREE.BufferAttribute;
    const col = geo.getAttribute('color') as THREE.BufferAttribute;
    const flag = geo.getAttribute('flag') as THREE.BufferAttribute;
    pos.array.set(this.basePos);
    col.array.set(this.baseCol);
    (flag.array as Float32Array).fill(0);
    this.counts = { partly: 0, removed: 0 };
    this.cellCount.clear();
    const L = this.loss;
    const ghostPos: number[] = [];
    if (L || this.replaced.size > 0) {
      const t = lossColor(0.6);
      const tint = new THREE.Color().setRGB(t[0] / 255, t[1] / 255, t[2] / 255, THREE.SRGBColorSpace);
      const { nx, cellSize } = this.grid;
      const shares = L
        ? buildingShares(this.bCx, this.bCy, L.fields, L.r, nx, Math.floor(L.fields.floor_res.length / nx), cellSize)
        : new Float32Array(this.bFrom.length);
      this.flags = classifyBuildings(shares);
      for (const b of this.replaced) if (b < this.flags.length) this.flags[b] = FLAG_REMOVED;
      for (let b = 0; b < this.bFrom.length; b++) {
        const cnt = this.bCount[b];
        if (cnt === 0 || this.flags[b] === 0) continue;
        const share = shares[b];
        const from = this.bFrom[b];
        if (this.flags[b] === FLAG_REMOVED) {
          // Vacated: flatten the building into the ground, and keep a ghost of it at its old height.
          this.counts.removed++;
          const cell = Math.floor(this.bCy[b] / cellSize) * nx + Math.floor(this.bCx[b] / cellSize);
          this.cellCount.set(cell, (this.cellCount.get(cell) ?? 0) + 1);
          for (let v = from; v < from + cnt; v++) ghostPos.push(this.basePos[v * 3], this.basePos[v * 3 + 1], this.basePos[v * 3 + 2]);
          let low = Infinity;
          for (let v = from; v < from + cnt; v++) low = Math.min(low, this.basePos[v * 3 + 1]);
          for (let v = from; v < from + cnt; v++) (pos.array as Float32Array)[v * 3 + 1] = low;
        } else {
          if (this.flags[b] === FLAG_PARTLY) this.counts.partly++;
          const k = Math.min(0.75, share * 0.9);
          for (let v = from; v < from + cnt; v++) {
            const a = col.array as Float32Array;
            a[v * 3] += (tint.r - a[v * 3]) * k;
            a[v * 3 + 1] += (tint.g - a[v * 3 + 1]) * k;
            a[v * 3 + 2] += (tint.b - a[v * 3 + 2]) * k;
            (flag.array as Float32Array)[v] = 1;
          }
        }
      }
    } else this.flags = new Uint8Array(0);
    const only = this.keepOnly;
    if (only) {
      const { nx, cellSize } = this.grid;
      for (let b = 0; b < this.bFrom.length; b++) {
        const cnt = this.bCount[b];
        if (cnt === 0 || isCivic(only, Math.floor(this.bCy[b] / cellSize) * nx + Math.floor(this.bCx[b] / cellSize))) continue;
        const from = this.bFrom[b];
        let low = Infinity;
        for (let v = from; v < from + cnt; v++) low = Math.min(low, this.basePos[v * 3 + 1]);
        for (let v = from; v < from + cnt; v++) (pos.array as Float32Array)[v * 3 + 1] = low;
      }
    }
    pos.needsUpdate = true;
    col.needsUpdate = true;
    flag.needsUpdate = true;
    this.buildGhost(ghostPos);
    this.world.invalidate(true);
  }

  private buildGhost(p: number[]): void {
    if (this.ghost) {
      this.world.scene.remove(this.ghost);
      this.ghost.geometry.dispose();
      this.ghost = null;
    }
    if (p.length === 0) return;
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(p, 3));
    geo.computeVertexNormals();
    const mat = new THREE.MeshStandardMaterial({ roughness: 0.9, transparent: true, depthWrite: false, side: THREE.DoubleSide });
    patchFlags(mat, 'ghost-flags', this.blend, { flagged: false, tint: srgb(LOSS_RAMP[2]), amount: 1, ghost: true });
    this.ghost = new THREE.Mesh(geo, mat);
    this.ghost.renderOrder = 2;
    this.ghost.visible = this.blend.value > 0.01 && (this.mesh?.visible ?? false);
    this.world.scene.add(this.ghost);
  }

  set visible(v: boolean) {
    if (this.mesh) this.mesh.visible = v;
    if (this.ghost) this.ghost.visible = v && this.blend.value > 0.01;
    this.world.invalidate(true);
  }
}

/** What the zoomed-in new buildings amount to in one grid cell, for the inspector. */
export interface CellBuild { use: Use; liner: number; tower: number; block: number; replaced: number; stories: number; floor: number }

/**
 * Illustrative block-scale massings for repaired cells (issues #119, #120). Each block gets the
 * form its land use calls for: courtyard-compatible liners along the edges (residential, and
 * mixed use with a taller ground floor), with towers at urban-core blocks; low, large buildings
 * for commercial and office land; low wide sheds for industrial land. With "concentrate new
 * building" above zero, fewer blocks take the floor area and the best of them are redeveloped as
 * one large building that replaces what stands there (the existing buildings turn into red ghosts).
 * Everything here is a drawing: the model's floor area, homes and jobs do not read it.
 */
export class Massings {
  readonly mesh: THREE.InstancedMesh;
  private dummy = new THREE.Object3D();
  private color = new THREE.Color();
  private roadIndex: RoadIndex;
  private insets: (Float32Array | undefined)[] = [];
  private site: ({ ids: number[]; coverage: number; height: number; area: number } | undefined)[] = [];
  private useAttr: THREE.InstancedBufferAttribute;
  /** Zoom blend of the green "new building" tint, 0 (city scale) to 1 (zoomed in). */
  private readonly blend = { value: 0 };
  /** Per grid cell: the use and forms drawn there; and the count and floor area (m2) of the whole drawing, by use. */
  readonly cells = new Map<number, CellBuild>();
  readonly counts: Record<Use, number> = { residential: 0, mixed: 0, commercial: 0, industrial: 0 };
  /** How many blocks were redeveloped over existing buildings, and how many existing buildings that replaced. */
  redeveloped = { blocks: 0, buildings: 0 };
  /** The existing buildings the drawn redevelopment replaces (indices). */
  gone = new Set<number>();
  /** False when the shown view is not the repaired plan (Today, or a clean slate): nothing is replaced then. */
  active = true;

  constructor(
    private world: World, private terrain: Terrain, private city: CityBundle,
    private blocks: number[][], private existing: ExistingBuildings,
  ) {
    this.roadIndex = new RoadIndex(city.layers.roads);
    const geo = new THREE.BoxGeometry(1, 1, 1);
    geo.translate(0, 0.5, 0);
    const cap = 120_000;
    this.useAttr = new THREE.InstancedBufferAttribute(new Float32Array(cap), 1);
    geo.setAttribute('aUse', this.useAttr);
    const mat = new THREE.MeshStandardMaterial({ roughness: 0.7 });
    patchFlags(mat, 'massing-flags', this.blend, { flagged: false, tint: srgb(CHANGE_RAMP[2]), amount: 0.85, shades: USES.map((u) => USE_SHADE[u]) });
    this.mesh = new THREE.InstancedMesh(geo, mat, cap);
    this.mesh.castShadow = true;
    this.mesh.receiveShadow = true;
    this.mesh.count = 0;
    world.scene.add(this.mesh);
  }

  /**
   * Repair mode lines today's blocks and keeps existing structures, except where a block is
   * redeveloped. A clean slate has no blocks or buildings yet, so its blocks are cut from the
   * new street grid. `concentration` (0-1) is the "concentrate new building" setting.
   */
  update(r: SimResult, concentration = 0): void {
    const { nx, ny, cellSize } = this.city.manifest;
    const f = this.city.cells.fields;
    const clean = r.plan !== 'repair'; // a clean slate or a grown city: blocks from the new grid
    interface Cand { ring: number[]; inset: ArrayLike<number>; id: number; cell: number; col: number; row: number; area: number; use: Use; zone: number; stories: number }
    const cands: Cand[] = [];
    const zeros = new Float32Array(8);
    const consider = (ring: number[], inset: ArrayLike<number>, id: number) => {
      const m = ring.length / 2 - 1;
      if (m < 3) return;
      let cx = 0, cy = 0, a2 = 0;
      for (let v = 0; v < m; v++) {
        cx += ring[v * 2]; cy += ring[v * 2 + 1];
        a2 += ring[v * 2] * ring[v * 2 + 3] - ring[v * 2 + 2] * ring[v * 2 + 1];
      }
      const col = Math.floor(cx / m / cellSize), row = Math.floor(cy / m / cellSize);
      if (col < 0 || row < 0 || col >= nx || row >= ny) return;
      const i = row * nx + col;
      if (r.newFloor[i] <= 0) return;
      const use = classifyUse(clean ? Domain.Outside : r.domain[i], r.zone[i], r.sector[i], r.flags[i]);
      cands.push({ ring, inset, id, cell: i, col, row, area: Math.abs(a2) / 2, use, zone: Math.max(3, Math.min(6, r.zone[i])), stories: Math.max(2, r.stories[i]) });
    };
    if (clean) {
      // The grid already sits half a street back, so its edges are the curb.
      if (r.network) {
        // Blocks are faces of the street graph, so their edges are street centerlines.
        const insets = new Map<number, Float32Array>();
        r.network.blocks.forEach((b, bi) => {
          const m = b.ring.length / 2 - 1;
          let ins = insets.get(m);
          if (!ins) { ins = new Float32Array(m).fill(HALF_ROW.local); insets.set(m, ins); }
          consider(b.ring, ins, bi);
        });
      } else for (const g of gridBlockRings(r.newFloor, r.streets, nx, cellSize)) consider(g.ring, zeros, g.index);
    } else {
      this.blocks.forEach((ring, bi) => consider(ring, this.insetOf(bi), bi));
    }

    // Each cell's new floor area goes to the blocks centered in it, in proportion to their area.
    const cellArea = new Map<number, number>();
    for (const c of cands) cellArea.set(c.cell, (cellArea.get(c.cell) ?? 0) + c.area);
    const corridor = r.water?.corridor;
    const sites: Site[] = cands.map((c) => {
      let score = 0.5;
      if (!clean) {
        const info = this.siteInfo(c.id, c.area);
        const d = r.domain[c.cell];
        score = siteScore(f.parking[c.cell], info.coverage, info.height, d === Domain.Commercial || d === Domain.Campus || d === Domain.Industrial ? 1 : 0, r.parkingReform ?? 0);
      }
      if (corridor && corridor[c.cell] > 0) score = 0; // water overlay (#127): block redevelopment keeps off the corridors
      return {
        id: c.id, district: Math.floor(c.row / DISTRICT_CELLS) * 4096 + Math.floor(c.col / DISTRICT_CELLS), area: c.area, use: c.use, score,
        floor: (r.newFloor[c.cell] * c.area) / (cellArea.get(c.cell) || 1),
        civic: civicShare(f, c.cell),
      };
    });
    const plans = new Map(planSites(sites, concentration).map((p) => [p.id, p]));
    const inputs: BlockInput[] = [];
    for (const c of cands) {
      let p = plans.get(c.id)!;
      if (!p.kept) continue;
      // Water overlay (#127): a block redevelopment never replaces what stands on a corridor cell.
      if (p.replace && corridor && corridor[c.cell] > 0) { p = { ...p, replace: false, form: nativeForm(c.use) }; plans.set(c.id, p); }
      inputs.push({
        ring: c.ring, inset: c.inset, zone: c.zone, stories: c.stories, id: c.id, use: c.use, form: p.form,
        replace: p.replace && !clean, storiesScale: p.scale, targetFloor: p.target,
      });
    }
    const rects = placeMassings(inputs, clean ? null : this.existing, this.mesh.instanceMatrix.count);

    // The existing buildings a redeveloped block replaces: red ghosts, like retreat's removals.
    const gone = new Set<number>();
    const blocksDone = new Set<number>();
    if (!clean) {
      for (const q of rects) {
        const p = plans.get(q.block);
        if (!p?.replace || q.form !== 'block' || blocksDone.has(q.block)) continue;
        blocksDone.add(q.block);
        for (const b of this.siteInfo(q.block, 0).ids) gone.add(b);
      }
    }
    this.gone = gone;
    this.existing.setReplaced(this.active ? gone : []);
    this.redeveloped = { blocks: blocksDone.size, buildings: gone.size };

    this.cells.clear();
    for (const u of USES) this.counts[u] = 0;
    const c = new THREE.Color('#f3efe6');
    const use = this.useAttr.array as Float32Array;
    let k = 0;
    for (const q of rects) {
      const fr = rectFrame(q);
      let gLow = Infinity;
      for (const [sx, sy] of [[-1, -1], [1, -1], [1, 1], [-1, 1]])
        gLow = Math.min(gLow, this.terrain.groundY(
          q.cx + fr.ux * fr.hw * sx - fr.uy * fr.hd * sy, q.cy + fr.uy * fr.hw * sx + fr.ux * fr.hd * sy));
      this.dummy.position.copy(this.world.toScene(q.cx, q.cy, gLow - 1.5));
      this.dummy.rotation.set(0, q.angle, 0);
      this.dummy.scale.set(q.w, q.h + 1.5, q.d);
      this.dummy.updateMatrix();
      this.mesh.setMatrixAt(k, this.dummy.matrix);
      const i = Math.floor(q.cy / cellSize) * nx + Math.floor(q.cx / cellSize);
      this.color.set(ZONE_COLORS[Math.max(3, Math.min(6, r.zone[i] ?? 3))]).lerp(c, 0.08).multiplyScalar(0.55 + 0.45 * USE_SHADE[q.use]);
      this.mesh.setColorAt(k, this.color);
      use[k] = USE_INDEX[q.use];
      this.counts[q.use]++;
      let cb = this.cells.get(i);
      if (!cb) this.cells.set(i, cb = { use: q.use, liner: 0, tower: 0, block: 0, replaced: 0, stories: 0, floor: 0 });
      cb[q.form]++;
      cb.floor += q.floor;
      cb.stories = Math.max(cb.stories, q.stories);
      if (q.form === 'block' && plans.get(q.block)?.replace) cb.replaced++;
      k++;
    }
    this.mesh.count = k;
    this.useAttr.needsUpdate = true;
    this.mesh.instanceMatrix.needsUpdate = true;
    if (this.mesh.instanceColor) this.mesh.instanceColor.needsUpdate = true;
    this.mesh.computeBoundingSphere();
    this.world.invalidate(true);
  }

  /** Existing buildings on a repair block (cached; blocks do not change). `area` is only read the first time. */
  private siteInfo(bi: number, area: number): { ids: number[]; coverage: number; height: number; area: number } {
    let s = this.site[bi];
    if (!s) {
      const ring = this.blocks[bi];
      if (area <= 0) {
        const m = ring.length / 2 - 1;
        for (let v = 0; v < m; v++) area += ring[v * 2] * ring[v * 2 + 3] - ring[v * 2 + 2] * ring[v * 2 + 1];
        area = Math.abs(area) / 2;
      }
      s = this.site[bi] = { ...this.existing.inRing(ring, area), area };
    }
    return s;
  }

  /** Curb insets for a repair block, computed once from the road classes along each edge. */
  private insetOf(bi: number): Float32Array {
    let e = this.insets[bi];
    if (!e) e = this.insets[bi] = edgeInsets(this.blocks[bi], this.roadIndex);
    return e;
  }

  setFlagBlend(v: number): void {
    if (v === this.blend.value) return;
    this.blend.value = v;
    this.world.invalidate();
  }

  set visible(v: boolean) {
    this.mesh.visible = v;
    this.world.invalidate(true);
  }
}
