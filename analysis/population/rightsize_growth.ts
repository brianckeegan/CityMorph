// Right-sizing in a grown city: does the threshold behave? (#167). Not part of the test suite.
//
// Runs the growth plan with the overlay on, for today's bundles and the pre-#157 ones, over a grid of thresholds
// and targets, and records how much room the stabilize tier has against the residents of the transform tier
// (`rightSizeGrown` moves whole cells only, and only into room that is left). Run it from `web/`:
//
//   cp ../analysis/population/rightsize_growth.ts tests/zz_rs.test.ts
//   OLD_DATA=<dir holding old bundles as <dir>/<slug>/> OUT=<csv path> npx vitest run tests/zz_rs.test.ts
//   rm tests/zz_rs.test.ts
//
// The old bundles come from `git archive 3262a71^ web/public/data/{boulder,tempe,madison}`.
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, it, vi } from 'vitest';

// Wrap the overlay so each call also records the arrays it received, before it mutates them.
vi.mock('../src/sim/overlays/rightsize', async (orig) => {
  const m = await orig<typeof import('../src/sim/overlays/rightsize')>();
  return {
    ...m,
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    rightSizeGrown: (d: any, p: any, domain: any, city: any) => {
      const before = { residents: city.residents.slice(), newFloor: city.newFloor.slice() };
      const rs = m.rightSizeGrown(d, p, domain, city);
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      (globalThis as any).__rs = { rs, before, city };
      return rs;
    },
  };
});

import { runSimulation } from '../src/sim/model';
import { clampParams, defaultParams } from '../src/sim/presets';
import { RS_TIER, type CellData, type FieldName, type Manifest } from '../src/types';

const NEW_DIR = join(__dirname, '..', 'public', 'data');
const OLD_DIR = process.env.OLD_DATA!;
const OUT = process.env.OUT!;

function bytes(path: string): ArrayBuffer {
  const b = readFileSync(path);
  return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer;
}

/** The loader of analysis/sensitivity/lib/load.ts, with the data folder as an argument. */
function loadFrom(dir: string, slug: string): CellData {
  const base = join(dir, slug);
  const manifest = JSON.parse(readFileSync(join(base, 'manifest.json'), 'utf8')) as Manifest;
  const n = manifest.nx * manifest.ny;
  const cells = bytes(join(base, 'cells.bin'));
  const fields = {} as Record<FieldName, Float32Array>;
  manifest.fields.forEach((name, k) => { fields[name as FieldName] = new Float32Array(cells, k * n * 4, n); });
  if (fields.flood_est) {
    const merged = new Float32Array(n);
    for (let i = 0; i < n; i++) merged[i] = Math.min(1, fields.flood_100[i] + fields.flood_est[i]);
    fields.flood_100 = merged;
  }
  const { nodes, arcs } = manifest.walkGraph!;
  const buf = bytes(join(base, 'walkgraph.bin'));
  let o = 0;
  const take = <T,>(make: (b: ArrayBuffer, off: number, len: number) => T, len: number, size: number): T => {
    const v = make(buf, o, len);
    o += len * size;
    return v;
  };
  const walk = {
    xy: take((b, off, len) => new Float32Array(b, off, len), nodes * 2, 4),
    offsets: take((b, off, len) => new Uint32Array(b, off, len), nodes + 1, 4),
    targets: take((b, off, len) => new Uint32Array(b, off, len), arcs, 4),
    lengths: take((b, off, len) => new Float32Array(b, off, len), arcs, 4),
    cellNode: take((b, off, len) => new Int32Array(b, off, len), n, 4),
    cls: manifest.walkGraph!.cls ? take((b, off, len) => new Uint8Array(b, off, len), arcs, 1) : undefined,
  };
  return { manifest, n, fields, centerDist: new Uint16Array(bytes(join(base, 'center_dist.bin'))), walk } as CellData;
}

describe('right-sizing in a grown city', () => {
  it('sweeps the threshold', () => {
    const rows = ['data,city,baseline,target,threshold,builtCells,transformCells,transformResidents,minTransformResidents,'
      + 'stabilizeCells,stabilizeCellsWithRoom,freeRoom,moved'];
    for (const [label, dir] of [['today', NEW_DIR], ['pre157', OLD_DIR]] as const) {
      for (const slug of ['boulder', 'tempe', 'madison']) {
        const d = loadFrom(dir, slug);
        for (const target of [1000, 4000, 16000]) {
          for (const th of [0.05, 0.1, 0.15, 0.2, 0.25, 0.3, 0.4, 0.5]) {
            const p = defaultParams(d.manifest.blueLine ?? null, d.manifest.baseline.population);
            p.plan = 'growth'; p.targetResidents = target; p.rightsize.on = true; p.rightsize.threshold = th;
            clampParams(p);
            const r = runSimulation(d, p);
            // eslint-disable-next-line @typescript-eslint/no-explicit-any
            const { rs, before, city } = (globalThis as any).__rs;
            let built = 0, tres = 0, minT = Infinity, ts = 0, room = 0, free = 0;
            for (let i = 0; i < d.n; i++) {
              if (!(before.residents[i] > 0)) continue;
              built++;
              if (rs.tier[i] === RS_TIER.transform) {
                tres += before.residents[i]; ts++; minT = Math.min(minT, before.residents[i]);
              } else if (rs.tier[i] === RS_TIER.stabilize) {
                // The room `rightSizeGrown` computes for a destination cell.
                const f = city.form[i] as number, pr = city.perResident as number;
                const cap = Math.max(0, Math.min((f - before.newFloor[i]) / pr, (f * city.resShare(city.zone[i])) / pr - before.residents[i]));
                if (cap > 1e-3) { room++; free += cap; }
              }
            }
            rows.push([label, slug, d.manifest.baseline.population, target, th, built, ts, tres.toFixed(0),
              minT === Infinity ? '' : minT.toFixed(1), rs.cells.stabilize, room, free.toFixed(0), r.rightsize!.moved.toFixed(0)].join(','));
          }
        }
      }
    }
    writeFileSync(OUT, rows.join('\n') + '\n');
  }, 600_000);
});
