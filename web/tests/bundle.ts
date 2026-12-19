import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { CellData, FieldName, Manifest, WalkGraph } from '../src/types';

/** A fresh, 4-byte-aligned ArrayBuffer holding a file's bytes. */
function bytes(path: string): ArrayBuffer {
  const b = readFileSync(path);
  return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength);
}

/**
 * A real city bundle from public/data/<slug>/, read as the app's loader does (src/data/load.ts `assemble`, which needs a
 * browser): the manifest, cells.bin, center_dist.bin and walkgraph.bin.
 */
export function loadBundle(slug: string): CellData {
  const dir = resolve(process.cwd(), 'public/data', slug);
  const manifest = JSON.parse(readFileSync(resolve(dir, 'manifest.json'), 'utf8')) as Manifest;
  const n = manifest.nx * manifest.ny;
  const cells = bytes(resolve(dir, 'cells.bin'));
  const fields = {} as Record<FieldName, Float32Array>;
  manifest.fields.forEach((name, k) => { fields[name as FieldName] = new Float32Array(cells, k * n * 4, n); });
  if (fields.flood_est) {
    const merged = new Float32Array(n);
    for (let i = 0; i < n; i++) merged[i] = Math.min(1, fields.flood_100[i] + fields.flood_est[i]);
    fields.flood_100 = merged;
  }
  let walk: WalkGraph | undefined;
  if (manifest.walkGraph) {
    const buf = bytes(resolve(dir, 'walkgraph.bin'));
    const { nodes, arcs } = manifest.walkGraph;
    let o = 0;
    const take = <T>(make: (b: ArrayBuffer, off: number, len: number) => T, len: number, size: number): T => { const v = make(buf, o, len); o += len * size; return v; };
    walk = {
      xy: take((b, off, len) => new Float32Array(b, off, len), nodes * 2, 4),
      offsets: take((b, off, len) => new Uint32Array(b, off, len), nodes + 1, 4),
      targets: take((b, off, len) => new Uint32Array(b, off, len), arcs, 4),
      lengths: take((b, off, len) => new Float32Array(b, off, len), arcs, 4),
      cellNode: take((b, off, len) => new Int32Array(b, off, len), n, 4),
      cls: manifest.walkGraph.cls ? take((b, off, len) => new Uint8Array(b, off, len), arcs, 1) : undefined,
    };
  }
  return { manifest, n, fields, centerDist: new Uint16Array(bytes(resolve(dir, 'center_dist.bin'))), walk };
}
