/**
 * Step 1: run the model for each city at defaults in sprawl repair and export the three generators' transit networks
 * as raw JSON (lon/lat), to out/raw/<city>-<generator>.json. convert.mjs turns those into transitive.js data.
 *
 *   cd <repo> && npx --yes tsx@4 analysis/transit-schematic/export.ts [boulder cambridge tempe]
 *
 * Local meters (x east, y north of the extent's south-west corner) become UTM by adding extent[0], extent[1]
 * from the manifest, then lon/lat with the inverse of the bundle's UTM zone (web/src/live/geo.ts).
 */
import { readFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadCity } from '../sensitivity/lib/load';
import { baseParams } from '../sensitivity/lib/common';
import { parseRoad } from '../../web/src/data/load';
import { fromUtm } from '../../web/src/live/geo';
import { runSimulation } from '../../web/src/sim/model';
import { GENERATORS, planNetwork, regionGrid, snapshot } from '../../web/src/sim/transport';
import { DATA_DIR } from '../sensitivity/lib/load';

const HERE = dirname(fileURLToPath(import.meta.url));
const OUT = join(HERE, 'out', 'raw');
mkdirSync(OUT, { recursive: true });
const cities = process.argv.slice(2).length ? process.argv.slice(2) : ['boulder', 'cambridge', 'tempe'];

for (const slug of cities) {
  const d = loadCity(slug);
  // The shared loader leaves out the vehicle layer, which repaired cities route their lines on.
  const m = d.manifest;
  if (m.roadGraph) {
    const b = readFileSync(join(DATA_DIR, slug, 'roadgraph.bin'));
    d.road = parseRoad(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer, m.roadGraph);
  }
  const utm = { zone: Number(m.crs.slice(-2)), north: m.crs.startsWith('EPSG:326') };
  const ll = (x: number, y: number): [number, number] => {
    const [lon, lat] = fromUtm(m.extent[0] + x, m.extent[1] + y, utm);
    return [+lon.toFixed(6), +lat.toFixed(6)];
  };
  const p = baseParams(d, 'repair', 'optimistic_courtyard_city');
  const r = runSimulation(d, p);
  const s = snapshot(r);
  const grid = regionGrid(d, s);
  for (const g of GENERATORS) {
    const net = planNetwork(d, s, p, g, grid);
    const segs: { a: [number, number]; b: [number, number]; load: number; ring: number }[] = [];
    for (let e = 0; e < net.load.length; e++)
      segs.push({ a: ll(net.segs[4 * e], net.segs[4 * e + 1]), b: ll(net.segs[4 * e + 2], net.segs[4 * e + 3]), load: +net.load[e].toFixed(4), ring: net.ring[e] ?? 0 });
    const stops = Array.from({ length: net.stops.length / 2 }, (_, j) => ll(net.stops[2 * j], net.stops[2 * j + 1]));
    const out = {
      city: slug, generator: g, crs: m.crs, extent: m.extent,
      settings: net.settings,
      km: +net.metrics.km.toFixed(2),
      segs, stops,
      core: net.core ? ll(net.core.x, net.core.y) : null,
      centers: r.centers.map((c) => ({ id: c.id, name: c.name, tier: c.tier, at: ll(c.x, c.y) })),
      inputs: net.inputs.map((i) => ({ at: ll(i.x, i.y), kind: i.kind, weight: i.weight })),
      fallbacks: net.fallbacks ?? null,
    };
    writeFileSync(join(OUT, `${slug}-${g}.json`), JSON.stringify(out));
    process.stderr.write(`${slug} ${g}: ${segs.length} segments, ${stops.length} stops, ${net.metrics.km.toFixed(1)} km, ${Math.round(net.ms)} ms\n`);
  }
}
