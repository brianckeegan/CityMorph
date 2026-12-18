import type { CellData, FieldName, Manifest } from '../types';

export interface Layers {
  boundary: number[][][];
  roads: Record<'arterial' | 'collector' | 'local' | 'path', number[][]>;
  streams: number[][];
  ditches: number[][];
  lakes: number[][][];
  flood: Record<string, number[][][]>;
  open: number[][][];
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
  const base = `${import.meta.env.BASE_URL}data/${slug}/`;
  onProgress('Reading manifest');
  const manifest = await json<Manifest>(`${base}manifest.json`);
  onProgress('Loading terrain, grid and network costs');
  const [cellsBuf, distBuf, hmBuf, layers, basemap] = await Promise.all([
    bin(`${base}cells.bin`),
    bin(`${base}center_dist.bin`),
    bin(`${base}heightmap.bin`),
    json<Layers>(`${base}layers.json`),
    image(`${base}basemap.jpg`),
  ]);
  const n = manifest.nx * manifest.ny;
  const fields = {} as Record<FieldName, Float32Array>;
  manifest.fields.forEach((name, k) => {
    fields[name as FieldName] = new Float32Array(cellsBuf, k * n * 4, n);
  });
  const raw = new Uint16Array(hmBuf);
  const heights = new Float32Array(raw.length);
  for (let i = 0; i < raw.length; i++) heights[i] = manifest.heightmap.min + raw[i] * manifest.heightmap.scale;
  return {
    base,
    manifest,
    cells: { manifest, n, fields, centerDist: new Uint16Array(distBuf) },
    heights,
    layers,
    basemap,
    buildings: json<Buildings>(`${base}buildings.json`),
    blocks: json<number[][]>(`${base}blocks.json`),
  };
}
