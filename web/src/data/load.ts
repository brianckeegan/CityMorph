import { isLiveSlug, loadLive } from '../live/store';
import type { RoadName } from '../scene/streetLabels';
import type { CellData, FieldName, Manifest, Nuisance, WalkGraph } from '../types';

export interface Layers {
  boundary: number[][][];
  roads: Record<'arterial' | 'collector' | 'local' | 'path', number[][]>;
  /** Merged named road polylines (absent in bundles built before they were added). */
  roadNames?: RoadName[];
  streams: number[][];
  ditches: number[][];
  lakes: number[][][];
  flood: Record<string, number[][][]>;
  open: number[][][];
  /** Footprints of nuisance land uses by kind (absent in bundles built before they were added). */
  nuisances?: Partial<Record<Nuisance, number[][][]>>;
  busStops: number[];
  viewpoints: [number, number][];
  viewTargets: [number, number, number][];
  sightlines: [number, number][];
}

export interface Buildings {
  coords: number[];
  starts: number[];
  heights: number[];
  kind: number[];
}

export interface CityBundle {
  base: string;
  manifest: Manifest;
  cells: CellData;
  heights: Float32Array; // meters, row 0 = south
  layers: Layers;
  basemap: HTMLImageElement;
  buildings: Promise<Buildings>;
  blocks: Promise<number[][]>;
}

async function bin(url: string): Promise<ArrayBuffer> {
  const r = await fetch(url);
  if (!r.ok) throw new Error(`${url}: ${r.status}`);
  return r.arrayBuffer();
}

async function json<T>(url: string): Promise<T> {
  const r = await fetch(url);
  if (!r.ok) throw new Error(`${url}: ${r.status}`);
  return r.json() as Promise<T>;
}

function image(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const im = new Image();
    im.onload = () => resolve(im);
    im.onerror = () => reject(new Error(`image ${url}`));
    im.src = url;
  });
}

export async function loadCity(slug: string, onProgress: (msg: string) => void): Promise<CityBundle> {
  if (isLiveSlug(slug)) return loadLiveCity(slug, onProgress);
  const base = `${import.meta.env.BASE_URL}data/${slug}/`;
  onProgress('Reading manifest');
  const manifest = await json<Manifest>(`${base}manifest.json`);
  onProgress('Loading terrain, grid and network costs');
  const [cellsBuf, distBuf, hmBuf, layers, basemap, walkBuf] = await Promise.all([
    bin(`${base}cells.bin`),
    bin(`${base}center_dist.bin`),
    bin(`${base}heightmap.bin`),
    json<Layers>(`${base}layers.json`),
    image(`${base}basemap.jpg`),
    manifest.walkGraph ? bin(`${base}walkgraph.bin`) : Promise.resolve(null),
  ]);
  return assemble(base, manifest, { cellsBuf, distBuf, hmBuf, walkBuf, layers, basemap },
    json<Buildings>(`${base}buildings.json`), json<number[][]>(`${base}blocks.json`));
}

/** A city built in this browser and kept in IndexedDB (see src/live/). */
async function loadLiveCity(slug: string, onProgress: (msg: string) => void): Promise<CityBundle> {
  onProgress('Reading the cached city');
  const rec = await loadLive(slug);
  if (!rec) throw new Error(`No cached city "${slug}" in this browser.`);
  const url = URL.createObjectURL(rec.basemap);
  const basemap = await image(url);
  URL.revokeObjectURL(url);
  return assemble(`live:${slug}/`, rec.manifest, {
    cellsBuf: rec.cells, distBuf: rec.centerDist, hmBuf: rec.heightmap, walkBuf: rec.walk, layers: rec.layers, basemap,
  }, Promise.resolve(rec.buildings), Promise.resolve(rec.blocks));
}

interface Parts {
  cellsBuf: ArrayBuffer;
  distBuf: ArrayBuffer;
  hmBuf: ArrayBuffer;
  walkBuf: ArrayBuffer | null;
  layers: Layers;
  basemap: HTMLImageElement;
}

function assemble(base: string, manifest: Manifest, p: Parts, buildings: Promise<Buildings>, blocks: Promise<number[][]>): CityBundle {
  const n = manifest.nx * manifest.ny;
  const fields = {} as Record<FieldName, Float32Array>;
  manifest.fields.forEach((name, k) => {
    fields[name as FieldName] = new Float32Array(p.cellsBuf, k * n * 4, n);
  });
  // Terrain-estimated floodplain (where FEMA is unmapped) acts as 100-year land in the model; `flood_est`
  // stays as its own field so the inspector and legend can say it is an estimate.
  if (fields.flood_est) {
    const merged = new Float32Array(n);
    for (let i = 0; i < n; i++) merged[i] = Math.min(1, fields.flood_100[i] + fields.flood_est[i]);
    fields.flood_100 = merged;
  }
  const raw = new Uint16Array(p.hmBuf);
  const heights = new Float32Array(raw.length);
  for (let i = 0; i < raw.length; i++) heights[i] = manifest.heightmap.min + raw[i] * manifest.heightmap.scale;
  return {
    base,
    manifest,
    cells: { manifest, n, fields, centerDist: new Uint16Array(p.distBuf), walk: p.walkBuf ? parseWalk(p.walkBuf, manifest, n) : undefined },
    heights,
    layers: p.layers,
    basemap: p.basemap,
    buildings,
    blocks,
  };
}

function parseWalk(buf: ArrayBuffer, m: Manifest, n: number): WalkGraph {
  const { nodes, arcs } = m.walkGraph!;
  let o = 0;
  const take = <T>(make: (b: ArrayBuffer, off: number, len: number) => T, len: number, bytes: number): T => {
    const v = make(buf, o, len);
    o += len * bytes;
    return v;
  };
  return {
    xy: take((b, off, len) => new Float32Array(b, off, len), nodes * 2, 4),
    offsets: take((b, off, len) => new Uint32Array(b, off, len), nodes + 1, 4),
    targets: take((b, off, len) => new Uint32Array(b, off, len), arcs, 4),
    lengths: take((b, off, len) => new Float32Array(b, off, len), arcs, 4),
    cellNode: take((b, off, len) => new Int32Array(b, off, len), n, 4),
    cls: m.walkGraph!.cls ? take((b, off, len) => new Uint8Array(b, off, len), arcs, 1) : undefined,
  };
}
