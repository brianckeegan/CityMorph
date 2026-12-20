import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { assemble } from '../src/data/load';
import type { CellData, Manifest } from '../src/types';

const cache = new Map<string, CellData>();

/** One of the shipped cities (public/data/<slug>) as the model reads it: fields, walk graph, vehicle layer. */
export function realCity(slug: string): CellData {
  const hit = cache.get(slug);
  if (hit) return hit;
  const dir = resolve(process.cwd(), 'public/data', slug);
  const buf = (name: string) => {
    const b = readFileSync(resolve(dir, name));
    return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer;
  };
  const manifest = JSON.parse(readFileSync(resolve(dir, 'manifest.json'), 'utf8')) as Manifest;
  const bundle = assemble(`${slug}/`, manifest, {
    cellsBuf: buf('cells.bin'), distBuf: buf('center_dist.bin'), hmBuf: buf('heightmap.bin'),
    walkBuf: manifest.walkGraph ? buf('walkgraph.bin') : null,
    roadBuf: manifest.roadGraph ? buf('roadgraph.bin') : null,
    layers: {} as never, basemap: null as never,
  }, Promise.resolve({ coords: [], starts: [], heights: [], kind: [] }), Promise.resolve([]));
  // Today's frequent lines, as the loader attaches them (#159, #163).
  if (manifest.transit?.file) bundle.cells.frequent = JSON.parse(readFileSync(resolve(dir, manifest.transit.file), 'utf8'));
  cache.set(slug, bundle.cells);
  return bundle.cells;
}
