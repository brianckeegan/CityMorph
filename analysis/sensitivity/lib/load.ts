/**
 * Node loader for the real city bundles in web/public/data/<slug>/. Mirrors `assemble` in
 * web/src/data/load.ts (which needs a browser), reading the same files:
 * manifest.json, cells.bin, center_dist.bin, walkgraph.bin and roadgraph.bin.
 */
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseRoad } from '../../../web/src/data/load';
import type { CellData, FieldName, Manifest, WalkGraph } from '../../../web/src/types';

const HERE = dirname(fileURLToPath(import.meta.url));
export const DATA_DIR = join(HERE, '..', '..', '..', 'web', 'public', 'data');

/** A fresh, 4-byte-aligned ArrayBuffer holding a file's bytes. */
function bytes(path: string): ArrayBuffer {
  const b = readFileSync(path);
  return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer;
}

function parseWalk(buf: ArrayBuffer, m: Manifest, n: number): WalkGraph {
  const { nodes, arcs } = m.walkGraph!;
  let o = 0;
  const take = <T>(make: (b: ArrayBuffer, off: number, len: number) => T, len: number, size: number): T => {
    const v = make(buf, o, len);
    o += len * size;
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

export function loadCity(slug: string): CellData {
  const base = join(DATA_DIR, slug);
  const manifest = JSON.parse(readFileSync(join(base, 'manifest.json'), 'utf8')) as Manifest;
  const n = manifest.nx * manifest.ny;
  const cells = bytes(join(base, 'cells.bin'));
  const fields = {} as Record<FieldName, Float32Array>;
  manifest.fields.forEach((name, k) => {
    fields[name as FieldName] = new Float32Array(cells, k * n * 4, n);
  });
  // Terrain-estimated floodplain acts as 100-year land (as the browser loader does).
  if (fields.flood_est) {
    const merged = new Float32Array(n);
    for (let i = 0; i < n; i++) merged[i] = Math.min(1, fields.flood_100[i] + fields.flood_est[i]);
    fields.flood_100 = merged;
  }
  const walk = manifest.walkGraph ? parseWalk(bytes(join(base, 'walkgraph.bin')), manifest, n) : undefined;
  // Transit lines run on the vehicle layer, as in the app.
  const road = manifest.roadGraph ? parseRoad(bytes(join(base, 'roadgraph.bin')), manifest.roadGraph) : undefined;
  return { manifest, n, fields, centerDist: new Uint16Array(bytes(join(base, 'center_dist.bin'))), walk, road };
}
