/** What a browser-built city looks like at rest (IndexedDB), and how it becomes the app's CityBundle. */
import type { Buildings, Layers } from '../data/load';
import type { Manifest } from '../types';
import type { Built } from './derive';

export interface StoredCity {
  slug: string;
  manifest: Manifest;
  /** float32 fields, one array of nx * ny per name in manifest.fields. */
  cells: ArrayBuffer;
  centerDist: ArrayBuffer;
  heightmap: ArrayBuffer;
  walk: ArrayBuffer;
  /** The vehicle layer (`roadgraph.bin`); absent in cities cached before bundle format 2. */
  road?: ArrayBuffer;
  layers: Layers;
  buildings: Buildings;
  blocks: number[][];
  basemap: Blob;
}

/** The small record behind a picker entry. */
export interface CityMeta {
  slug: string;
  name: string;
  state: string;
  population: number;
  jobs: number;
  built: string;
  /** Approximate size in bytes. */
  bytes: number;
}

export function packCells(built: Built): ArrayBuffer {
  const n = built.manifest.nx * built.manifest.ny;
  const out = new Float32Array(built.fieldNames.length * n);
  built.fieldNames.forEach((name, k) => out.set(built.fields[name], k * n));
  return out.buffer;
}

export function toStored(built: Built, basemap: Blob): StoredCity {
  return {
    slug: built.manifest.slug, manifest: built.manifest, cells: packCells(built), centerDist: built.centerDist.buffer as ArrayBuffer,
    heightmap: built.heightmap.buffer as ArrayBuffer, walk: built.walk, road: built.road, layers: built.layers, buildings: built.buildings,
    blocks: built.blocks, basemap,
  };
}

export function metaOf(c: StoredCity): CityMeta {
  return {
    slug: c.slug, name: c.manifest.name, state: c.manifest.state ?? '', population: c.manifest.baseline.population,
    jobs: c.manifest.baseline.jobs, built: c.manifest.built,
    bytes: c.cells.byteLength + c.centerDist.byteLength + c.heightmap.byteLength + c.walk.byteLength + (c.road?.byteLength ?? 0) + c.basemap.size
      + 8 * (c.buildings.coords.length + c.layers.busStops.length) + 8 * c.blocks.reduce((s, b) => s + b.length, 0),
  };
}
