import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  ATTACHED, DEFAULT_LEVELS, FLOOR_HEIGHT, M2_PER_JOB, M2_PER_JOB_BY_TYPE, M2_PER_RESIDENT, NON_FLOOR, RESIDENTIAL, civicCategory, classifyBuildings, classifyCivic,
  classifyNuisances, classifyQuasi, classifySchools, detectCenters, gaussianBlur, outerRings, siteKind, siteRadius,
} from '../src/live/classify';
import { deriveCity } from '../src/live/derive';
import { fromUtm, lonLatBox, makeFrame, pointInRing, ringArea, ringCentroid, simplifyLine, toUtm, utmZone } from '../src/live/geo';
import { floodEstimate } from '../src/live/hydro';
import { buildNetwork, busDistances, centerDistances, driveNodes, nearestStreets, snapCells } from '../src/live/graph';
import {
  type Feature, type MirrorState, OVERPASS_ENDPOINTS, type OverpassElement, AMENITY_KINDS, AMENITY_TAGS, CIVIC_AMENITY, CIVIC_BUILDING, CIVIC_MILITARY, TILE_LAYERS, TileFormatError, type TileLayer, fetchOsm, overpass,
  amenityKind, parseElements, queries, retryAfterMs, splitTile, stitchRings, tileBox,
} from '../src/live/osm';
import { Grid, agg, boxMean, distance, fillPolygons, hillshade, slopeDegrees, strokeLines, topographicPosition, touchLines } from '../src/live/raster';
import {
  COVERAGE_WHERE, HAZARD_WHERE, boundaryOf, chooseZoom, demOnGrid, fetchFlood, fetchMosaic, floodClass, floodFromFeatures, parsePlaces, sampleMosaic,
  terrariumElevation, tileCoords,
} from '../src/live/sources';
import { maskBlocks, maskPolygons, traceLoops } from '../src/live/trace';
import { runSimulation } from '../src/sim/model';
import type { CellData, FieldName } from '../src/types';
import { params } from './fixtures';

const feat = (over: Partial<Feature>): Feature => ({ id: 'w1', tags: {}, rings: [], line: null, nodes: null, point: null, ...over });
const square = (x: number, y: number, s: number): number[] => [x, y, x + s, y, x + s, y + s, x, y + s, x, y];

describe('projection', () => {
  it('matches known UTM coordinates (Boulder, southern Florida, Sydney)', () => {
    const [e, n] = toUtm(-105.2705, 40.015, utmZone(-105.2705, 40.015));
    expect(e).toBeCloseTo(476915.24, 1);
    expect(n).toBeCloseTo(4429457.11, 1);
    const fl = toUtm(-80, 26, utmZone(-80, 26));
    expect(fl[0]).toBeCloseTo(600080.82, 1);
    expect(fl[1]).toBeCloseTo(2876066.72, 1);
    const sy = toUtm(151.2, -33.9, utmZone(151.2, -33.9));
    expect(sy[1]).toBeCloseTo(6247473.34, 1);
  });

  it('round-trips', () => {
    const u = utmZone(-105.2705, 40.015);
    const [lon, lat] = fromUtm(...toUtm(-105.2705, 40.015, u), u);
    expect(lon).toBeCloseTo(-105.2705, 8);
    expect(lat).toBeCloseTo(40.015, 8);
  });

  it('snaps the extent to the cell size', () => {
    const f = makeFrame([[[[-105.3, 40], [-105.2, 40], [-105.2, 40.05], [-105.3, 40.05], [-105.3, 40]]]], 100, 1500);
    for (const v of f.extent) expect(v % 100).toBe(0);
  });
});

describe('plane geometry', () => {
  it('area, centroid, containment, simplification', () => {
    const r = square(0, 0, 10);
    expect(ringArea(r)).toBe(100);
    expect(ringCentroid(r)).toEqual([5, 5]);
    expect(pointInRing(5, 5, r)).toBe(true);
    expect(pointInRing(15, 5, r)).toBe(false);
    expect(simplifyLine([0, 0, 5, 0.1, 10, 0], 1)).toEqual([0, 0, 10, 0]);
  });
});

describe('rasterization', () => {
  const g = new Grid([0, 0, 1000, 1000], 20, 100);
  const count = (m: Uint8Array) => m.reduce((s, v) => s + v, 0);

  it('fills polygons with holes (even-odd) and strokes lines', () => {
    const solid = fillPolygons(g, [[square(100, 100, 200)]]);
    expect(count(solid)).toBe(100); // 10 x 10 pixels
    const holed = fillPolygons(g, [[square(100, 100, 200), square(160, 160, 80)]]);
    expect(count(holed)).toBe(100 - 16);
    const line = strokeLines(g, [[0, 500, 1000, 500]], 10);
    expect(count(line)).toBe(50 * 2); // the two pixel rows centered at 490 m and 510 m
  });

  it('aggregates to coarse cells (south first)', () => {
    const a = new Float32Array(g.size);
    a[0] = 25; // fine pixel (0, 0): the south-west corner
    const mean = agg(g, a, 'mean');
    expect(mean[0]).toBeCloseTo(1); // 25 / (5 x 5)
    expect(agg(g, a, 'max')[0]).toBe(25);
    expect(agg(g, a, 'sum')[0]).toBe(25);
    expect(mean[1]).toBe(0);
    const ramp = new Float32Array(g.size).map((_, i) => i % g.w);
    expect(agg(g, ramp, { q: 50, lower: true })[0]).toBe(2);
  });

  it('measures distance in meters, and 1e5 when nothing is set', () => {
    const m = new Uint8Array(g.size);
    m[25 * g.w + 25] = 1;
    const d = distance(g, m);
    expect(d[25 * g.w + 25]).toBe(0);
    expect(d[25 * g.w + 30]).toBeCloseTo(100);
    expect(d[28 * g.w + 29]).toBeCloseTo(20 * 5, 4); // 3-4-5 triangle: 4 px across, 3 up
    expect(distance(g, new Uint8Array(g.size))[0]).toBe(1e5);
  });

  it('derives slope, topographic position and shaded relief', () => {
    const w = 40, h = 40;
    const plane = new Float32Array(w * h).map((_, i) => 0.5 * (i % w) * 10); // rises 0.5 m per meter eastward
    expect(slopeDegrees(plane, w, h, 10)[20 * w + 20]).toBeCloseTo((Math.atan(0.5) * 180) / Math.PI, 4);
    const bump = new Float32Array(w * h);
    bump[20 * w + 20] = 30;
    expect(topographicPosition(bump, w, h, 10, 100)[20 * w + 20]).toBeGreaterThan(25);
    expect(boxMean(new Float32Array(w * h).fill(3), w, h, 2)[5]).toBeCloseTo(3);
    // A slope that faces the north-west sun is brighter than one that faces away.
    const facesNW = new Float32Array(w * h).map((_, i) => 5 * ((i % w) - Math.floor(i / w))); // z falls toward +y (north) and -x (west)
    const facesSE = facesNW.map((v) => -v);
    expect(hillshade(facesNW, w, h, 10)[20 * w + 20]).toBeGreaterThan(hillshade(facesSE, w, h, 10)[20 * w + 20]);
  });
});

describe('outlines', () => {
  it('traces a block with a hole and keeps corner-touching pieces apart', () => {
    const w = 12, h = 12;
    const m = new Uint8Array(w * h);
    for (let r = 2; r < 10; r++) for (let c = 2; c < 10; c++) m[r * w + c] = 1;
    for (let r = 5; r < 7; r++) for (let c = 5; c < 7; c++) m[r * w + c] = 0;
    const polys = maskPolygons(m, w, h, 10, 100, 1);
    expect(polys).toHaveLength(1);
    expect(polys[0]).toHaveLength(2); // outer + hole
    expect(Math.abs(ringArea(polys[0][0]))).toBeCloseTo(8 * 8 * 100);
    const pinch = new Uint8Array(w * h);
    pinch[3 * w + 3] = 1;
    pinch[4 * w + 4] = 1;
    expect(traceLoops(pinch, w, h, 10)).toHaveLength(2);
  });

  it('cuts blocks out of a street grid', () => {
    const g = new Grid([0, 0, 600, 600], 10, 100);
    const barrier = strokeLines(g, [[0, 200, 600, 200], [0, 400, 600, 400], [200, 0, 200, 600], [400, 0, 400, 600]], 5.2);
    const inside = new Uint8Array(g.size).map((_, i) => (barrier[i] ? 0 : 1));
    const blocks = maskBlocks(inside, g.w, g.h, 10, 1500, 400_000, 2);
    expect(blocks).toHaveLength(9);
    for (const b of blocks) expect(b[0]).toBe(b[b.length - 2]); // closed rings
  });
});

describe('OSM parsing', () => {
  const frame = makeFrame([[[[-105.3, 40], [-105.2, 40], [-105.2, 40.05], [-105.3, 40.05], [-105.3, 40]]]], 100, 0);
  const pt = (lon: number, lat: number) => ({ lon, lat });

  it('reads ways, areas, points and multipolygons assembled from pieces', () => {
    const closed = [pt(-105.29, 40.01), pt(-105.28, 40.01), pt(-105.28, 40.02), pt(-105.29, 40.02), pt(-105.29, 40.01)];
    const out = parseElements([
      { type: 'way', id: 1, tags: { building: 'yes' }, geometry: closed },
      { type: 'way', id: 2, tags: { highway: 'residential' }, nodes: [1, 2], geometry: closed.slice(0, 2) },
      { type: 'way', id: 3, tags: { highway: 'residential' }, nodes: [1, 2, 3, 4, 1], geometry: closed }, // a looped street stays a line
      { type: 'node', id: 4, lat: 40.01, lon: -105.25, tags: { highway: 'bus_stop' } },
      { type: 'way', id: 5, tags: { shop: 'yes' }, center: pt(-105.2, 40.04) },
      {
        type: 'relation', id: 6, tags: { landuse: 'forest' }, members: [
          { type: 'way', ref: 1, role: 'outer', geometry: [pt(-105.29, 40.03), pt(-105.27, 40.03), pt(-105.27, 40.04)] },
          { type: 'way', ref: 2, role: 'outer', geometry: [pt(-105.27, 40.04), pt(-105.29, 40.04), pt(-105.29, 40.03)] },
        ],
      },
    ], frame);
    expect(out.map((f) => f.id)).toEqual(['w1', 'w2', 'w3', 'n4', 'w5', 'r6']);
    expect(out[0].rings).toHaveLength(1);
    expect(out[1].line).not.toBeNull();
    expect(out[2].line).not.toBeNull();
    expect(out[2].rings).toHaveLength(0);
    expect(out[3].point![0]).toBeGreaterThan(0);
    expect(out[4].point).not.toBeNull();
    expect(out[5].rings).toHaveLength(1); // two pieces joined into one ring
    expect(Math.abs(ringArea(out[5].rings[0]))).toBeGreaterThan(1e6);
  });

  it('drops pieces that do not close', () => {
    expect(stitchRings([[0, 0, 10, 0, 10, 10]])).toEqual([]);
    expect(stitchRings([[0, 0, 10, 0, 10, 10], [10, 10, 0, 10, 0, 0]])).toHaveLength(1);
  });

  it('splits a box into tiles and writes queries with the box', () => {
    expect(tileBox([0, 0, 0.2, 0.1], 0.07)).toHaveLength(3 * 2);
    expect(queries.buildings([-105.3, 40, -105.2, 40.05])).toContain('(40.00000,-105.30000,40.05000,-105.20000)');
  });
});

describe('Overpass requests', () => {
  const ok = (body: unknown) => Promise.resolve(new Response(JSON.stringify(body), { status: 200 }));

  const [A, B, C] = ['https://a.test/i', 'https://b.test/i', 'https://c.test/i'];
  const mirrors = [A, B, C];
  const state = (): MirrorState => new Map();
  const reply = (status: number, headers: Record<string, string> = {}) => Promise.resolve(new Response('', { status, headers }));
  const good = { elements: [{ type: 'node', id: 1 }] };

  afterEach(() => vi.useRealTimers());

  it('lists no dead mirrors', () => {
    expect(OVERPASS_ENDPOINTS.join(' ')).not.toMatch(/kumi|mail\.ru/);
  });

  it('lists the OSM France mirror, early', () => {
    expect(OVERPASS_ENDPOINTS.slice(0, 2)).toContain('https://overpass.openstreetmap.fr/api/interpreter');
  });

  it("names the same hosts as the pipeline's OVERPASS_ENDPOINTS", () => {
    const src = readFileSync(fileURLToPath(new URL('../../pipeline/citymorph_pipeline/fetch.py', import.meta.url)), 'utf8');
    const block = /^OVERPASS_ENDPOINTS = \[([\s\S]*?)^\]/m.exec(src)?.[1] ?? '';
    const hosts = (urls: string[]) => urls.map((u) => new URL(u).host).sort();
    const pipeline = [...block.matchAll(/"(https:[^"]+)"/g)].map((m) => m[1]);
    expect(pipeline.length).toBeGreaterThan(0);
    expect(hosts(OVERPASS_ENDPOINTS)).toEqual(hosts(pipeline));
  });

  it('tries the next mirror when one fails, and reports the one that answered', async () => {
    const calls: string[] = [];
    const f = ((url: string) => {
      calls.push(url);
      return url === A ? Promise.reject(new Error('down')) : ok(good);
    }) as unknown as typeof fetch;
    const won: string[] = [];
    const els = await overpass('q', { endpoints: mirrors, fetchImpl: f, preferred: null, state: state(), onSuccess: (u) => won.push(u) });
    expect(els).toHaveLength(1);
    expect(calls).toEqual([A, B]);
    expect(won).toEqual([B]);
  });

  it('starts with the remembered mirror, then the rest in list order', async () => {
    const calls: string[] = [];
    const f = ((url: string) => {
      calls.push(url);
      return url === C ? reply(503) : ok(good);
    }) as unknown as typeof fetch;
    await overpass('q', { endpoints: mirrors, fetchImpl: f, preferred: C, state: state() });
    expect(calls).toEqual([C, A]);
    // An unknown remembered mirror is ignored.
    calls.length = 0;
    await overpass('q', { endpoints: mirrors, fetchImpl: f, preferred: 'https://gone.test/i', state: state() });
    expect(calls).toEqual([A]);
  });

  it('backs off per mirror: exponential, with jitter, and a failing mirror waits while others work', async () => {
    vi.useFakeTimers();
    const at: Record<string, number[]> = { [A]: [], [B]: [] };
    const f = ((url: string) => {
      at[url].push(Date.now());
      return reply(503);
    }) as unknown as typeof fetch;
    const t0 = Date.now();
    const p = overpass('q', { endpoints: [A, B], fetchImpl: f, preferred: null, state: state(), random: () => 1, budgetMs: 40_000 });
    const settled = expect(p).rejects.toThrow(/gave up/);
    await vi.advanceTimersByTimeAsync(60_000);
    await settled;
    // A fails at 0 (wait 2 s), B takes over at 0 (wait 2 s); both are ready again at 2 s, fail again (wait 4 s), and so on.
    expect(at[A].map((t) => t - t0)).toEqual([0, 2000, 6000, 14000, 30000]);
    expect(at[B].map((t) => t - t0)).toEqual([0, 2000, 6000, 14000, 30000]);
  });

  it('jitter stays between half and all of the backoff', async () => {
    vi.useFakeTimers();
    const times: number[] = [];
    const f = (() => { times.push(Date.now()); return times.length < 2 ? reply(503) : ok(good); }) as unknown as typeof fetch;
    const t0 = Date.now();
    const p = overpass('q', { endpoints: [A], fetchImpl: f, preferred: null, state: state(), random: () => 0 });
    await vi.advanceTimersByTimeAsync(5000);
    await p;
    expect(times[1] - t0).toBe(1000);
  });

  it('honors Retry-After in seconds, and in HTTP-date form', async () => {
    vi.useFakeTimers();
    const times: number[] = [];
    const f = (() => {
      times.push(Date.now());
      if (times.length === 1) return reply(429, { 'Retry-After': '30' });
      if (times.length === 2) return reply(503, { 'Retry-After': new Date(Date.now() + 45_000).toUTCString() });
      return ok(good);
    }) as unknown as typeof fetch;
    const t0 = Date.now();
    const p = overpass('q', { endpoints: [A], fetchImpl: f, preferred: null, state: state(), random: () => 1 });
    await vi.advanceTimersByTimeAsync(29_999);
    expect(times).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(times).toHaveLength(2);
    await vi.advanceTimersByTimeAsync(44_000);
    expect(times).toHaveLength(2);
    await vi.advanceTimersByTimeAsync(2000);
    await p;
    expect(times[1] - t0).toBe(30_000);
    expect(times[2] - times[1]).toBeGreaterThanOrEqual(44_000);
    expect(retryAfterMs('7', 0)).toBe(7000);
    expect(retryAfterMs(null, 0)).toBeNull();
    expect(retryAfterMs('soon', 0)).toBeNull();
  });

  it('treats a "server too busy" answer as a wait, and reads the error out of the HTML', async () => {
    vi.useFakeTimers();
    const html = '<html><body><p><strong style="color:#FF0000">Error</strong>: runtime error: Dispatcher_Client::request_read_and_idx::timeout, server too busy.</p></body></html>';
    let n = 0;
    const f = (() => (++n === 1 ? Promise.resolve(new Response(html, { status: 200 })) : ok(good))) as unknown as typeof fetch;
    const reasons: string[] = [];
    const p = overpass('q', {
      endpoints: [A], fetchImpl: f, preferred: null, state: state(), random: () => 0,
      onRetry: (_u, r, info) => reasons.push(`${r} @${info.retries}/${info.waitMs}`),
    });
    await vi.advanceTimersByTimeAsync(10_000);
    await p;
    expect(reasons).toEqual(['runtime error: Dispatcher_Client::request_read_and_idx::timeout, server too busy. @1/5000']);
  });

  it('gives up cleanly after the total budget, with the last reason', async () => {
    vi.useFakeTimers();
    const f = (() => ok({ elements: [], remark: 'runtime error: Query timed out' })) as unknown as typeof fetch;
    const p = overpass('q', { endpoints: mirrors, fetchImpl: f, preferred: null, state: state(), budgetMs: 20_000 });
    const settled = expect(p).rejects.toThrow(/Overpass: gave up after \d+ s and \d+ failed attempts \(runtime error: Query timed out\)/);
    await vi.advanceTimersByTimeAsync(120_000);
    await settled;
  });

  it('does not retry a rejected query', async () => {
    let n = 0;
    const f = (() => { n++; return reply(400); }) as unknown as typeof fetch;
    await expect(overpass('q', { endpoints: mirrors, fetchImpl: f, state: state() })).rejects.toThrow(/HTTP 400/);
    expect(n).toBe(1);
  });
});

describe('amenity tags', () => {
  const py = readFileSync(fileURLToPath(new URL('../../pipeline/citymorph_pipeline/amenities.py', import.meta.url)), 'utf8');
  // KINDS in amenities.py: each "am_*" kind, and under it each OSM key with its frozenset of values.
  const kinds = (() => {
    const block = /^KINDS[^=]*= \{([\s\S]*?)^\}/m.exec(py)?.[1] ?? '';
    const out: Record<string, Record<string, string[]>> = {};
    for (const part of block.split(/(?="am_\w+": \{)/).filter((x) => x.trim())) {
      const name = /"(am_\w+)"/.exec(part)![1];
      out[name] = {};
      for (const m of part.matchAll(/"(\w+)":\s*frozenset\(\{([^}]*)\}\)/g)) out[name][m[1]] = [...m[2].matchAll(/"([^"]+)"/g)].map((v) => v[1]);
    }
    return out;
  })();
  const sorted = (o: Record<string, string[]>) => Object.fromEntries(Object.entries(o).sort().map(([k, v]) => [k, [...v].sort()]));

  it("lists the pipeline's kinds, keys and values, in the same order", () => {
    expect(Object.keys(kinds)).toHaveLength(6);
    expect(Object.keys(AMENITY_KINDS)).toEqual(Object.keys(kinds));
    for (const name of Object.keys(kinds)) expect(sorted(AMENITY_KINDS[name]), name).toEqual(sorted(kinds[name]));
  });

  it("asks for the union of each key's values, as the pipeline's TAGS", () => {
    const union: Record<string, Set<string>> = {};
    for (const tags of Object.values(kinds)) for (const [k, vs] of Object.entries(tags)) for (const v of vs) (union[k] ??= new Set()).add(v);
    expect(AMENITY_TAGS).toEqual(Object.fromEntries(Object.keys(union).sort().map((k) => [k, [...union[k]].sort()])));
    const q = queries.amenities([-105.3, 40, -105.2, 40.05]);
    for (const [k, vs] of Object.entries(AMENITY_TAGS)) expect(q).toContain(`nwr["${k}"~"^(${vs.join('|')})$"]`);
  });

  it('counts a feature once, in the first kind it matches, ignoring case', () => {
    expect(amenityKind({ shop: 'chemist', amenity: 'cafe' })).toBe('am_pharmacy');
    expect(amenityKind({ amenity: 'Cafe' })).toBe('am_food');
    expect(amenityKind({ healthcare: 'centre' })).toBe('am_clinic');
    expect(amenityKind({ shop: 'clothes' })).toBeNull();
    expect(amenityKind({})).toBeNull();
  });
});

describe('merged tile query', () => {
  const A_URL = 'https://a.test/i';
  const ok = (body: unknown) => Promise.resolve(new Response(JSON.stringify(body), { status: 200 }));
  const frame = makeFrame([[[[-105.3, 40], [-105.28, 40], [-105.28, 40.01], [-105.3, 40.01], [-105.3, 40]]]], 100, 0);
  const box = lonLatBox(frame);
  const g = (pts: [number, number][]) => pts.map(([lon, lat]) => ({ lat, lon }));
  const ring = g([[-105.295, 40.002], [-105.294, 40.002], [-105.294, 40.003], [-105.295, 40.003], [-105.295, 40.002]]);
  const els: Record<TileLayer, OverpassElement[]> = {
    buildings: [{ type: 'way', id: 1, tags: { building: 'yes' }, geometry: ring }],
    land: [
      { type: 'way', id: 2, tags: { leisure: 'park' }, geometry: ring },
      { type: 'relation', id: 3, tags: { landuse: 'forest' }, members: [{ type: 'way', ref: 9, role: 'outer', geometry: ring }] },
    ],
    pois: [{ type: 'node', id: 4, lat: 40.004, lon: -105.29, tags: { shop: 'bakery' } }, { type: 'way', id: 5, tags: { office: 'yes' }, center: { lat: 40.005, lon: -105.29 } }],
    // A school is both land and a service: it shows up in two sections of the merged answer, as in two queries.
    services: [{ type: 'way', id: 6, tags: { amenity: 'school' }, geometry: ring }, { type: 'way', id: 2, tags: { leisure: 'park' }, geometry: ring }],
    bus: [{ type: 'node', id: 7, lat: 40.006, lon: -105.29 }],
    amenities: [{ type: 'node', id: 10, lat: 40.007, lon: -105.29, tags: { shop: 'bakery' } }, { type: 'way', id: 11, tags: { amenity: 'library' }, center: { lat: 40.008, lon: -105.29 } }],
  };
  const count = (n: number): OverpassElement => ({ type: 'count' as 'node', id: 0, tags: { total: String(n) } });
  const merged = (): OverpassElement[] => TILE_LAYERS.flatMap((l) => [...els[l], count(els[l].length)]);

  it('asks for every layer once, each with the same selectors and output as its own query', () => {
    const q = queries.tile(box);
    for (const l of TILE_LAYERS) {
      const own = queries[l](box);
      const at = own.indexOf(`)->.${l};`) + `)->.${l};`.length;
      expect(q).toContain(own.slice(own.indexOf('('), at));
      expect(q).toContain(`${own.slice(at)}.${l} out count;`);
      // "out tags geom" prints no members, so a multipolygon would arrive without an outline.
      if (own.includes('relation[') || own.includes('nwr[') && own.includes('geom')) expect(own).toContain(`relation.${l};out geom;`);
    }
  });

  it('splits the merged answer into the same elements the separate queries return', () => {
    const parts = splitTile(merged());
    for (const l of TILE_LAYERS) expect(parts[l]).toEqual(els[l]);
  });

  it('parses to the same features as the separate answers, including empty layers', () => {
    const parts = splitTile(merged());
    for (const l of TILE_LAYERS) expect(parseElements(parts[l], frame)).toEqual(parseElements(els[l], frame));
    const empty = splitTile(TILE_LAYERS.map(() => count(0)));
    for (const l of TILE_LAYERS) expect(empty[l]).toEqual([]);
  });

  it('rejects a merged answer that was cut short', () => {
    expect(() => splitTile(merged().slice(0, -3))).toThrow(/incomplete/);
    expect(() => splitTile([...merged(), count(0)])).toThrow(/too many/);
  });

  it('builds the same OSM data from one merged request per tile as from the separate answers', async () => {
    const calls: string[] = [];
    const f = ((_url: string, init: { body: string }) => {
      const q = decodeURIComponent(init.body.slice(5));
      calls.push(q.includes('->.buildings') ? 'tile' : 'roads');
      return ok({ elements: q.includes('->.buildings') ? merged() : [{ type: 'way', id: 8, tags: { highway: 'residential' }, nodes: [1, 2], geometry: g([[-105.29, 40.001], [-105.289, 40.001]]) }] });
    }) as unknown as typeof fetch;
    const messages: string[] = [];
    const data = await fetchOsm(frame, (m) => messages.push(m), { endpoints: [A_URL], fetchImpl: f, preferred: null, state: new Map() }, 1);
    expect(calls).toEqual(['tile', 'roads']);
    expect(data.buildings).toEqual(parseElements(els.buildings, frame));
    expect(data.land).toEqual(parseElements(els.land, frame));
    expect(data.pois).toEqual(parseElements(els.pois, frame));
    expect(data.services).toEqual(parseElements(els.services, frame));
    expect(data.bus).toEqual(parseElements(els.bus, frame));
    expect(data.amenities).toEqual(parseElements(els.amenities, frame));
    expect(data.roads).toHaveLength(1);
    // Progress names the mirror.
    expect(messages.some((m) => m.includes('via a.test'))).toBe(true);
  });

  // Which layer a separate per-layer query asks for (its selectors are distinctive).
  const layerOf = (q: string): TileLayer | 'roads' =>
    q.includes('bus_stop') ? 'bus' : q.includes('["healthcare"~') ? 'amenities' : q.includes('fire_station') ? 'services' : q.includes('"shop"') ? 'pois'
      : q.includes('"landuse"') ? 'land' : q.includes('"building"') ? 'buildings' : 'roads';
  const road: OverpassElement = { type: 'way', id: 8, tags: { highway: 'residential' }, nodes: [1, 2], geometry: g([[-105.29, 40.001], [-105.289, 40.001]]) };

  it('switches to the separate per-layer queries when a complete merged answer has the wrong format', async () => {
    vi.useFakeTimers();
    const calls: string[] = [];
    const f = ((_url: string, init: { body: string }) => {
      const q = decodeURIComponent(init.body.slice(5));
      if (q.includes('->.buildings;(')) {
        calls.push('tile');
        // A mirror that ignored the named sets and `out count`: elements, but no section markers.
        return ok({ elements: TILE_LAYERS.flatMap((l) => els[l]) });
      }
      const l = layerOf(q);
      calls.push(l);
      return ok({ elements: l === 'roads' ? [road] : els[l] });
    }) as unknown as typeof fetch;
    const messages: string[] = [];
    const retries: string[] = [];
    // Two tiles: the merged query is tried once, then never again.
    const p = fetchOsm(frame, (m) => messages.push(m), { endpoints: [A_URL], fetchImpl: f, preferred: null, state: new Map(), onRetry: (_e, r) => retries.push(r) }, 0.01);
    await vi.advanceTimersByTimeAsync(60_000);
    const data = await p;
    vi.useRealTimers();
    expect(retries).toEqual([]);
    expect(calls.filter((c) => c === 'tile')).toHaveLength(1);
    for (const l of [...TILE_LAYERS, 'roads'] as const) expect(calls.filter((c) => c === l).length).toBeGreaterThanOrEqual(1);
    expect(messages.some((m) => /separate queries/.test(m))).toBe(true);
    expect(data.buildings).toEqual(parseElements(els.buildings, frame));
    expect(data.land.length).toBe(2);
    expect(data.pois.length).toBe(2);
    expect(data.services.length).toBe(2);
    expect(data.bus.length).toBe(1);
    expect(data.amenities.length).toBe(2);
    expect(data.roads.length).toBe(1);
  });

  it('classifies answers: a wrong shape is a format error, a short one is only incomplete', () => {
    const flat = TILE_LAYERS.flatMap((l) => els[l]);
    expect(() => splitTile(flat)).toThrow(TileFormatError);
    expect(() => splitTile([...merged(), els.bus[0]])).toThrow(TileFormatError);
    expect(() => splitTile([...merged(), count(0)])).toThrow(TileFormatError);
    for (const cut of [merged().slice(0, -3), merged().slice(0, 4), []]) {
      let err: unknown;
      try { splitTile(cut); } catch (e) { err = e; }
      expect(err).toBeInstanceOf(Error);
      expect(err).not.toBeInstanceOf(TileFormatError);
    }
  });

  it('still retries a truncated merged answer, without switching to separate queries', async () => {
    vi.useFakeTimers();
    const calls: string[] = [];
    let tileCalls = 0;
    const f = ((_url: string, init: { body: string }) => {
      const q = decodeURIComponent(init.body.slice(5));
      if (q.includes('->.buildings;(')) {
        calls.push('tile');
        // First answer is cut short; the second is whole.
        return ok({ elements: ++tileCalls === 1 ? merged().slice(0, -3) : merged() });
      }
      calls.push(layerOf(q));
      return ok({ elements: [road] });
    }) as unknown as typeof fetch;
    const retries: string[] = [];
    const p = fetchOsm(frame, () => {}, { endpoints: [A_URL], fetchImpl: f, preferred: null, state: new Map(), random: () => 1, onRetry: (_e, r) => retries.push(r) }, 1);
    await vi.advanceTimersByTimeAsync(10_000);
    const data = await p;
    vi.useRealTimers();
    expect(retries).toEqual(['the merged answer is incomplete']);
    expect(calls).toEqual(['tile', 'tile', 'roads']);
    expect(data.buildings).toEqual(parseElements(els.buildings, frame));
    expect(data.bus.length).toBe(1);
  });

  it('shows the mirror and the retry count while a mirror is busy', async () => {
    vi.useFakeTimers();
    let n = 0;
    const f = ((_url: string, init: { body: string }) => {
      const q = decodeURIComponent(init.body.slice(5));
      if (++n === 1) return Promise.resolve(new Response('', { status: 503 }));
      return ok({ elements: q.includes('->.buildings') ? merged() : [] });
    }) as unknown as typeof fetch;
    const messages: string[] = [];
    const p = fetchOsm(frame, (m) => messages.push(m), { endpoints: [A_URL], fetchImpl: f, preferred: null, state: new Map(), random: () => 1 }, 1);
    await vi.advanceTimersByTimeAsync(10_000);
    await p;
    expect(messages).toContain('a.test: HTTP 503; retry 1 after 2 s');
    expect(messages.some((m) => /via a\.test, retry 1$/.test(m))).toBe(true);
    vi.useRealTimers();
  });
});

describe('sources', () => {
  it('decodes terrarium elevations and tile coordinates', () => {
    expect(terrariumElevation(128, 0, 0)).toBe(0);
    expect(terrariumElevation(134, 200, 128)).toBeCloseTo(6 * 256 + 200 + 0.5 - 0 , 5);
    const [x, y] = tileCoords(0, 0, 1);
    expect([x, y]).toEqual([1, 1]);
  });

  it('chooses a zoom that keeps the tile count in check', () => {
    expect(chooseZoom([-105.3, 39.95, -105.15, 40.1])).toBe(13);
    expect(chooseZoom([-120, 30, -100, 45], 100)).toBeLessThan(10);
  });

  it('assembles tiles into a mosaic and samples it bilinearly', async () => {
    const box: [number, number, number, number] = [-105.3, 40.0, -105.28, 40.01];
    const z = 13;
    // Elevation = 1000 + 2 m per pixel eastward, in the tile's own pixel coordinates.
    const decode = async () => {
      const px = new Uint8ClampedArray(256 * 256 * 4);
      for (let r = 0; r < 256; r++)
        for (let c = 0; c < 256; c++) {
          const e = 1000 + 2 * c + 32768;
          const p = (r * 256 + c) * 4;
          px[p] = Math.floor(e / 256); px[p + 1] = Math.floor(e % 256); px[p + 2] = 0; px[p + 3] = 255;
        }
      return px;
    };
    const m = await fetchMosaic(box, z, decode, () => {});
    expect(m.w % 256).toBe(0);
    const a = sampleMosaic(m, -105.29, 40.005);
    const b = sampleMosaic(m, -105.289, 40.005);
    expect(b).toBeGreaterThan(a);
    const frame = makeFrame([[[[-105.3, 40.0], [-105.28, 40.0], [-105.28, 40.01], [-105.3, 40.01], [-105.3, 40.0]]]], 100, 0);
    const dem = demOnGrid(frame, m, 20, 10, 10);
    expect(dem).toHaveLength(100);
    expect(dem.every((v) => v > 900 && v < 1600)).toBe(true);
  });

  it('reads Nominatim hits with polygon boundaries only', () => {
    const rows = [
      { osm_type: 'relation', osm_id: 1, display_name: 'Golden, Jefferson County, Colorado, United States', lat: '39.75', lon: '-105.22', address: { state: 'Colorado' },
        geojson: { type: 'Polygon', coordinates: [[[0, 0], [1, 0], [1, 1], [0, 0]]] } },
      { osm_type: 'node', osm_id: 2, display_name: 'Golden, Somewhere', lat: '1', lon: '2', geojson: { type: 'Point', coordinates: [0, 0] } },
    ];
    const hits = parsePlaces(rows);
    expect(hits).toHaveLength(1);
    expect(hits[0].name).toBe('Golden');
    expect(hits[0].state).toBe('Colorado');
    expect(boundaryOf({ type: 'MultiPolygon', coordinates: [[[[0, 0]]], [[[1, 1]]]] })).toHaveLength(2);
  });

  it('classifies FEMA zones and rasterizes them on the grid', () => {
    expect(floodClass({ ZONE_SUBTY: 'FLOODWAY', SFHA_TF: 'T' })).toBe(3);
    expect(floodClass({ ZONE_SUBTY: null, SFHA_TF: 'T' })).toBe(2);
    expect(floodClass({ ZONE_SUBTY: '0.2 PCT ANNUAL CHANCE FLOOD HAZARD', SFHA_TF: 'F' })).toBe(1);
    expect(floodClass({ ZONE_SUBTY: null, SFHA_TF: 'F' })).toBe(0);
    expect(floodClass({ ZONE_SUBTY: '1 PCT DEPTH LESS THAN 1 FOOT', SFHA_TF: 'F' })).toBe(2);
    expect(floodClass({ ZONE_SUBTY: 'AREA WITH REDUCED FLOOD RISK DUE TO LEVEE', SFHA_TF: 'F' })).toBe(1);
    const frame = makeFrame([[[[-105.3, 40.0], [-105.28, 40.0], [-105.28, 40.01], [-105.3, 40.01], [-105.3, 40.0]]]], 100, 0);
    const f = floodFromFeatures(frame, [{
      properties: { SFHA_TF: 'T', ZONE_SUBTY: null },
      geometry: { type: 'Polygon', coordinates: [[[-105.29, 40.002], [-105.285, 40.002], [-105.285, 40.006], [-105.29, 40.006], [-105.29, 40.002]]] },
    }]);
    expect(f.byClass[2]).toHaveLength(1);
    expect(f.features).toBe(1);
    const zoneX = { properties: { SFHA_TF: 'F', ZONE_SUBTY: 'AREA OF MINIMAL FLOOD HAZARD' },
      geometry: { type: 'Polygon', coordinates: [[[-105.29, 40.007], [-105.285, 40.007], [-105.285, 40.009], [-105.29, 40.009], [-105.29, 40.007]]] } };
    const withX = floodFromFeatures(frame, [], [zoneX]);
    expect(withX.mapped).toHaveLength(1); // mapped without a hazard: coverage only
    expect(withX.features).toBe(0);
  });

  it('reports the flood layer as unavailable when the service fails', async () => {
    const frame = makeFrame([[[[-105.3, 40.0], [-105.28, 40.0], [-105.28, 40.01], [-105.3, 40.01], [-105.3, 40.0]]]], 100, 0);
    const bad = (() => Promise.resolve(new Response('nope', { status: 500 }))) as unknown as typeof fetch;
    expect(await fetchFlood([-105.3, 40, -105.28, 40.01], frame, () => {}, bad)).toBeNull();
    const good = (() => Promise.resolve(new Response(JSON.stringify({ features: [] }), { status: 200 }))) as unknown as typeof fetch;
    const none = await fetchFlood([-105.3, 40, -105.28, 40.01], frame, () => {}, good);
    expect(none?.features).toBe(0);
  });

  it('asks FEMA for hazard zones and for the non-hazard coverage, and counts Zone D as unmapped', async () => {
    const frame = makeFrame([[[[-105.3, 40.0], [-105.28, 40.0], [-105.28, 40.01], [-105.3, 40.01], [-105.3, 40.0]]]], 100, 0);
    const wheres: string[] = [];
    const poly = { type: 'Polygon', coordinates: [[[-105.29, 40.002], [-105.285, 40.002], [-105.285, 40.006], [-105.29, 40.006], [-105.29, 40.002]]] };
    const svc = ((url: string) => {
      const where = new URL(url).searchParams.get('where') ?? '';
      wheres.push(where);
      const features = where.includes('<>') ? [{ properties: { SFHA_TF: 'F', ZONE_SUBTY: null }, geometry: poly }] : [];
      return Promise.resolve(new Response(JSON.stringify({ features }), { status: 200 }));
    }) as unknown as typeof fetch;
    const got = await fetchFlood([-105.3, 40, -105.28, 40.01], frame, () => {}, svc);
    expect(wheres).toHaveLength(2); // one tile: a hazard query and a coverage query
    expect(wheres.some((w) => w.includes("FLD_ZONE <> 'D'") && w.includes("<> 'AREA NOT INCLUDED'"))).toBe(true);
    expect(got?.mapped).toHaveLength(1);
    expect(got?.features).toBe(0);
  });
});

describe('hospitals, stations and schools', () => {
  it('sizes school sites from tags and leaves universities out', () => {
    expect(siteKind('kindergarten', undefined, undefined)).toBe('kindergarten');
    expect(siteKind('school', 'Foo', '1;2')).toBe('middle');
    expect(siteKind('school', 'Boulder High School', undefined)).toBe('high');
    expect(siteKind('school', 'Mystery', undefined)).toBe('other');
    expect(siteRadius('high')).toBeCloseTo(Math.sqrt(100_000 / Math.PI));
    const svc = [
      feat({ id: 's1', tags: { amenity: 'school', name: 'Aspen Elementary' }, point: [500, 500] }),
      feat({ id: 's2', tags: { amenity: 'college', name: 'Campus College' }, point: [5200, 5200] }),
    ];
    const land = [
      feat({ id: 'u', tags: { amenity: 'university' }, rings: [square(5000, 5000, 500)] }),
      feat({ id: 'e1', tags: { landuse: 'education' }, rings: [square(400, 400, 300)] }),
      feat({ id: 'e2', tags: { landuse: 'education' }, rings: [square(2000, 2000, 300)] }), // holds no school
    ];
    const { grounds, schools } = classifySchools(svc, land);
    expect(schools.map((s) => s.name)).toEqual(['Aspen Elementary']);
    expect(grounds).toHaveLength(2); // the school's site and the education land around it
  });

  it('drops clinics, keeps point stations as 30 m footprints, and only helipads on hospital grounds', () => {
    const svc = [
      feat({ id: 'a', tags: { amenity: 'hospital' }, point: [0, 0] }),
      feat({ id: 'b', tags: { amenity: 'clinic', healthcare: 'hospital' }, point: [900, 0] }),
      feat({ id: 'c', tags: { aeroway: 'helipad' }, point: [40, 0] }),
      feat({ id: 'd', tags: { aeroway: 'helipad' }, point: [500, 0] }),
      feat({ id: 'e', tags: { amenity: 'police' }, point: [1500, 0] }),
    ];
    const q = classifyQuasi(svc);
    expect(q.hospital).toHaveLength(1);
    expect(Math.abs(ringArea(q.hospital[0].rings[0]))).toBeGreaterThan(2500);
    expect(q.helipad).toHaveLength(1);
    expect(q.police).toHaveLength(1);
    expect(q.fire_station).toHaveLength(0);
  });
});

describe('the same rules as the pipeline (#188)', () => {
  const py = (f: string) => readFileSync(fileURLToPath(new URL(`../../pipeline/citymorph_pipeline/${f}.py`, import.meta.url)), 'utf8');
  const words = (t: string) => [...t.matchAll(/"([^"]+)"/g)].map((m) => m[1]).sort();
  const block = (src: string, name: string, close: string) => new RegExp(`^${name}[^=\\n]*= [{(]([\\s\\S]*?)\\${close}\\n`, 'm').exec(src)![1];
  const table = (t: string) => Object.fromEntries([...t.matchAll(/"(\w+)": ([\d.]+)/g)].map((m) => [m[1], +m[2]]));

  it('classifies buildings with the tables of build.py', () => {
    const b = py('build');
    expect([...RESIDENTIAL].sort()).toEqual(words(block(b, 'RESIDENTIAL', '}')));
    expect([...NON_FLOOR].sort()).toEqual(words(block(b, 'NON_FLOOR', '}')));
    expect([...ATTACHED].sort()).toEqual(words(block(b, 'ATTACHED', '}')));
    expect(DEFAULT_LEVELS).toEqual(table(block(b, 'DEFAULT_LEVELS', '}')));
    expect(M2_PER_RESIDENT).toEqual(table(block(b, 'M2_PER_RESIDENT', '}')));
    expect(M2_PER_JOB_BY_TYPE).toEqual(table(block(b, 'M2_PER_JOB_BY_TYPE', '}')));
    expect(M2_PER_JOB).toBe(+/^M2_PER_JOB = ([\d.]+)/m.exec(b)![1]);
  });

  it('asks FEMA for the same zones as fetch.py', () => {
    const f = py('fetch'), hazard = /NFHL_HAZARD_WHERE = \(([\s\S]*?)\)\n/.exec(f)![1];
    expect(HAZARD_WHERE).toBe([...hazard.matchAll(/"([^"]*)"/g)].map((m) => m[1]).join(''));
    expect(COVERAGE_WHERE).toBe(/NFHL_COVERAGE_WHERE = "([^"]*)"/.exec(f)![1]);
  });

  it('counts the same tags as civic land as civic.py, and asks for each', () => {
    const c = py('civic'), amenity = block(c, 'AMENITY', '}');
    for (const k of ['education', 'health', 'civic'] as const) expect([...CIVIC_AMENITY[k]].sort(), k).toEqual(words(new RegExp(`"${k}": \\(([^)]*)\\)`).exec(amenity)![1]));
    expect([...CIVIC_MILITARY].sort()).toEqual(words(block(c, 'MILITARY', ')')));
    expect([...CIVIC_BUILDING].sort()).toEqual(words(block(c, 'BUILDING', ')')));
    const q = queries.services([-105.3, 40, -105.2, 40.05]);
    for (const v of [...Object.values(CIVIC_AMENITY).flat(), ...CIVIC_MILITARY, ...CIVIC_BUILDING, 'institutional', 'government']) expect(q).toContain(v);
  });

  it('sorts civic sites into categories, the first match winning, and gives points a typical site', () => {
    expect(civicCategory({ amenity: 'university', landuse: 'military' })).toBe('education');
    expect(civicCategory({ amenity: 'clinic' })).toBe('health');
    expect(civicCategory({ military: 'base', office: 'government' })).toBe('military');
    expect(civicCategory({ building: 'public' })).toBe('civic');
    expect(civicCategory({ amenity: 'place_of_worship' })).toBeNull();
    const sites = classifyCivic([
      feat({ id: 'hall', tags: { amenity: 'townhall', name: 'City Hall' }, rings: [square(0, 0, 80)] }),
      feat({ id: 'inside', tags: { amenity: 'library' }, point: [40, 40] }), // the same site as the hall around it
      feat({ id: 'lib', tags: { amenity: 'library' }, point: [500, 500] }),
      feat({ id: 'lib', tags: { amenity: 'library' }, point: [500, 500] }),
    ]);
    expect(sites.map((s) => s.category)).toEqual(['civic', 'civic']);
    expect(Math.abs(ringArea(sites[1].rings[0]))).toBeGreaterThan(1800);
  });

  it('leaves courtyards out of a building mapped as a multipolygon, and keeps each of its parts', () => {
    const yard = square(20, 20, 20), outer = square(0, 0, 60), wing = square(100, 0, 30);
    expect(outerRings([yard, wing, outer])).toEqual([outer, wing]);
    const [b] = classifyBuildings([feat({ id: 'r1', tags: { building: 'apartments', 'building:levels': '3' }, rings: [yard, wing, outer] })], () => false, () => false);
    expect(b.footprint).toBeCloseTo(3600 + 900 - 400);
    expect(b.residents).toBeCloseTo((4100 * 3) / 48);
  });

  it('measures ditches as the pipeline does: the 10 m squares a line touches', () => {
    const g = new Grid([0, 0, 300, 300], 10, 100);
    const share = agg(g, touchLines(g, [[100, 153, 200, 153]]));
    expect(share[4]).toBeCloseTo(0.1);
    expect(agg(g, touchLines(g, [[105, 105, 135, 105]]))[4]).toBeCloseTo(0.04); // squares 10 to 13
    const steep = touchLines(g, [[101, 101, 199, 122]]); // a slanting line touches a square for every grid line it crosses
    expect(steep.reduce((t, v) => t + v, 0)).toBe(1 + 9 + 2);
  });
});

describe('buildings, nuisances and centers', () => {
  it('estimates residents and jobs from footprint x levels / floor area per person', () => {
    const house = feat({ id: 'w1', tags: { building: 'house' }, rings: [square(0, 0, 10)] }); // 100 m2, 1.3 levels
    const flats = feat({ id: 'w2', tags: { building: 'apartments', 'building:levels': '4' }, rings: [square(50, 0, 20)] }); // 400 m2 x 4
    const shop = feat({ id: 'w3', tags: { building: 'retail', height: '6.6' }, rings: [square(100, 0, 20)] }); // 400 m2 x 2
    const shed = feat({ id: 'w4', tags: { building: 'shed' }, rings: [square(150, 0, 20)] });
    const tiny = feat({ id: 'w5', tags: { building: 'yes' }, rings: [square(200, 0, 3)] });
    const hut = feat({ id: 'w6', tags: { building: 'yes' }, rings: [square(250, 0, 15)] }); // untyped and house-sized: a home
    const b = classifyBuildings([house, flats, shop, shed, tiny, hut], () => false, () => false);
    expect(b).toHaveLength(4);
    expect(b[0].residents).toBeCloseTo((100 * 1.3) / 110);
    expect(b[1].residents).toBeCloseTo((400 * 4) / 48);
    expect(b[2].kind).toBe('nonres');
    expect(b[2].jobs).toBeCloseTo((400 * 2) / 55);
    expect(b[2].levels).toBeCloseTo(6.6 / FLOOR_HEIGHT);
    expect(b[3].kind).toBe('res');
    // The same untyped building inside employment land is a workplace.
    expect(classifyBuildings([hut], () => false, () => true)[0].kind).toBe('nonres');
  });

  it('keeps only real airports, large wastewater plants and dirty power plants', () => {
    const land: Feature[] = [
      feat({ id: 'a1', tags: { aeroway: 'aerodrome', name: 'Municipal' }, rings: [square(0, 0, 2000)] }),
      feat({ id: 'a2', tags: { aeroway: 'aerodrome' }, rings: [square(5000, 0, 200)] }), // a heliport: no runway
      feat({ id: 'rw', tags: { aeroway: 'runway' }, line: [100, 100, 1500, 100] }),
      feat({ id: 'ww1', tags: { man_made: 'wastewater_plant' }, rings: [square(0, 3000, 100)] }), // 10,000 m2
      feat({ id: 'ww2', tags: { man_made: 'wastewater_plant' }, rings: [square(500, 3000, 40)] }), // a lift station
      feat({ id: 'p1', tags: { power: 'plant', 'plant:source': 'coal' }, rings: [square(0, 4000, 50)] }),
      feat({ id: 'p2', tags: { power: 'plant', 'plant:source': 'solar' }, rings: [square(0, 4500, 300)] }),
      feat({ id: 'p3', tags: { power: 'plant' }, rings: [square(0, 5000, 50)] }), // unknown and small
      feat({ id: 'i1', tags: { landuse: 'industrial' }, rings: [square(3000, 3000, 100)] }),
    ];
    const nz = classifyNuisances(land);
    expect(nz.airport.map((s) => s.name)).toEqual(['Municipal']);
    expect(nz.wastewater).toHaveLength(1);
    expect(nz.power).toHaveLength(1);
    expect(nz.industry).toHaveLength(1);
    expect(nz.landfill).toHaveLength(0);
  });

  it('finds the activity cluster and names it after the street its shops front', () => {
    const g = new Grid([0, 0, 3000, 3000], 20, 100);
    const city = fillPolygons(g, [[square(0, 0, 3000)]]);
    const pois: { x: number; y: number; street?: string }[] = [];
    for (let i = 0; i < 40; i++) pois.push({ x: 1500 + (i % 8) * 12, y: 1500 + Math.floor(i / 8) * 12, street: 'Pearl Street' });
    pois.push({ x: 200, y: 200 });
    const centers = detectCenters(pois, g, city);
    expect(centers).toHaveLength(1);
    expect(centers[0].name).toBe('Pearl St');
    expect(Math.hypot(centers[0].x - 1550, centers[0].y - 1530)).toBeLessThan(150);
    expect(gaussianBlur(new Float32Array(25).fill(1), 5, 5, 1.5)[12]).toBeCloseTo(1, 5);
  });

  it('falls back to a single center in a town with too few shops to cluster', () => {
    const g = new Grid([0, 0, 2000, 2000], 20, 100);
    const city = fillPolygons(g, [[square(0, 0, 2000)]]);
    expect(detectCenters([{ x: 900, y: 900 }, { x: 910, y: 900 }], g, city)).toHaveLength(1);
  });
});

/** Streets every 200 m through a 2 km square, each way listing its intersections as nodes. */
function streetGrid(origin: number, n: number): Feature[] {
  const ways: Feature[] = [];
  for (let k = 0; k < n; k++) {
    const h: number[] = [], v: number[] = [], ids: number[] = [], idv: number[] = [];
    for (let j = 0; j < n; j++) {
      h.push(origin + j * 200, origin + k * 200);
      v.push(origin + k * 200, origin + j * 200);
      ids.push(k * 100 + j);
      idv.push(j * 100 + k);
    }
    ways.push(feat({ id: `h${k}`, tags: { highway: k === 3 ? 'secondary' : 'residential', name: k === 3 ? 'Baseline Road' : `${k} Street` }, line: h, nodes: ids }));
    ways.push(feat({ id: `v${k}`, tags: { highway: 'residential', name: `${k} Avenue` }, line: v, nodes: idv }));
  }
  return ways;
}

describe('street network', () => {
  const g = new Grid([0, 0, 3000, 3000], 20, 100);
  const roads = streetGrid(500, 10);

  it('builds an undirected graph with junction nodes and real lengths', () => {
    const net = buildNetwork(roads);
    expect(net.xy.length / 2).toBe(100 + 0); // 10 x 10 intersections, none in between (the ways have no extra vertices)
    expect(net.offsets[net.offsets.length - 1]).toBe(net.targets.length);
    expect(net.targets.length).toBe(2 * 2 * 10 * 9); // 180 undirected edges, stored both ways
    expect(Math.min(...net.lengths)).toBeCloseTo(200);
    expect(net.cls).toHaveLength(net.targets.length);
    expect(new Set(net.cls)).toEqual(new Set([1, 2])); // residential streets are local; the secondary road is a collector
  });

  it('counts intersections and dead ends of drivable streets', () => {
    const { inter, dead } = driveNodes(roads, g);
    expect(inter.reduce((s, v) => s + v, 0)).toBe(96); // 8 x 8 crossings plus 32 T junctions along the edges; the 4 corners are bends
    expect(dead.reduce((s, v) => s + v, 0)).toBe(0);
  });

  it('routes from centers and bus stops along streets, in walking meters', () => {
    const net = buildNetwork(roads);
    const cells = Array.from({ length: g.nx * g.ny }, (_, i) => i);
    const { node, dist } = snapCells(net.xy, g, cells, 250);
    const walk = { xy: net.xy, offsets: net.offsets, targets: net.targets, lengths: net.lengths, cellNode: node };
    const n = g.nx * g.ny;
    const c0 = g.cellOf(1050, 1050);
    const out = centerDistances(walk, [c0], dist, n, 2400);
    expect(out[c0]).toBe(0);
    const east = g.cellOf(1450, 1050); // 400 m east along a street
    expect(out[east]).toBeGreaterThanOrEqual(380);
    expect(out[east]).toBeLessThan(520);
    expect(out[g.cellOf(2950, 2950)]).toBe(65535); // beyond the reach
    const bus = busDistances(walk, [[1050, 1050]], g, dist, 1600);
    expect(bus[c0]).toBeLessThan(200);
    expect(bus[east]).toBeGreaterThan(300);
    expect(bus[g.cellOf(2950, 2950)]).toBe(65535);
  });

  it('names the nearest street, abbreviated', () => {
    const named = [feat({ id: 'x', tags: { highway: 'residential', name: 'Baseline Road' }, line: [0, 1000, 3000, 1000], nodes: [1, 2] })];
    const { names, ids } = nearestStreets(named, g, [g.cellOf(1050, 1150), g.cellOf(1050, 2950)]);
    expect(names).toEqual(['Baseline Rd']);
    expect(ids[g.cellOf(1050, 1150)]).toBe(0);
    expect(ids[g.cellOf(1050, 2950)]).toBe(-1);
  });
});

describe('terrain flood estimate (#68)', () => {
  // A valley: elevation rises 0.02 m per meter from a stream down column 50, with a little relief so the
  // channel-bed window matters. Rows 0-60 hold the stream; FEMA covers columns 56-61; a pond sits
  // beside the stream. The same arrays through pipeline hydro.flood_estimate (numpy/scipy,
  // PYTHONPATH=pipeline) give 864 estimated pixels and a HAND sum of 353012.41; this port matches both.
  const W = 100, H = 80, res = 20;
  const g = new Grid([0, 0, W * res, H * res], res, 100);
  const dem = new Float32Array(W * H);
  const drain = new Uint8Array(W * H), mapped = new Uint8Array(W * H), water = new Uint8Array(W * H);
  for (let r = 0; r < H; r++)
    for (let c = 0; c < W; c++) {
      const i = r * W + c;
      dem[i] = 1600 + 0.02 * Math.abs(c * res - 1000) + 0.3 * Math.sin(c * 0.7) * Math.cos(r * 0.5);
      if (c === 50 && r <= 60) drain[i] = 1;
      if (c >= 56 && c <= 61) mapped[i] = 1;
      if (r >= 20 && r < 26 && c >= 44 && c < 49) water[i] = 1;
    }
  const unmapped = mapped.map((v) => 1 - v) as Uint8Array;
  const { hand, est } = floodEstimate(dem, drain, g, unmapped, water);
  const at = (c: number, r: number) => est[r * W + c];

  it('matches the Python pipeline on the same input', () => {
    expect(est.reduce((s, v) => s + v, 0)).toBe(864);
    let sum = 0;
    for (let i = 0; i < hand.length; i++) sum += hand[i];
    expect(sum).toBeCloseTo(353012.41, -1);
  });

  it('flags low ground along the stream within the thresholds', () => {
    expect(at(46, 5)).toBe(1); // 80 m west of the stream, a meter or so above it
    expect(at(53, 5)).toBe(1);
    expect(at(40, 5)).toBe(0); // 200 m out: above 2.5 m
    expect(at(50, 70)).toBe(1); // 200 m past the stream's end is still within reach
    expect(at(50, 79)).toBe(0); // 380 m past it is not (flat ground would otherwise all flag)
    expect(hand[5 * W + 10]).toBe(60); // ground past the reach is capped
  });

  it('never marks open water or where FEMA has mapped', () => {
    expect(at(46, 22)).toBe(0); // pond
    expect(at(46, 30)).toBe(1); // same distance, dry
    expect(at(58, 5)).toBe(0); // mapped by FEMA (a non-hazard polygon counts)
    expect(at(55, 5)).toBe(1);
  });

  it('flags nothing without a stream', () => {
    const none = floodEstimate(dem, new Uint8Array(W * H), g, unmapped, water);
    expect(none.est.every((v) => v === 0)).toBe(true);
    expect(none.hand.every((v) => v === 60)).toBe(true);
  });
});

describe('a whole city from synthetic sources', () => {
  const boundaryLonLat = [[[[-105.3, 40.0], [-105.285, 40.0], [-105.285, 40.012], [-105.3, 40.012], [-105.3, 40.0]]]];
  const frame = makeFrame(boundaryLonLat, 100, 1500);
  const W = frame.extent[2] - frame.extent[0], H = frame.extent[3] - frame.extent[1];
  const cityRing = [1500, 1500, W - 1500, 1500, W - 1500, H - 1500, 1500, H - 1500, 1500, 1500];
  const fw = Math.round(W / 20), fh = Math.round(H / 20);
  // A hill in the south-west corner, flat elsewhere.
  const dem = new Float32Array(fw * fh).map((_, i) => 1600 + Math.max(0, 40 - Math.hypot(i % fw, Math.floor(i / fw)) * 0.5));
  const streets = streetGrid(1500, Math.floor((Math.min(W, H) - 3000) / 200));
  const buildings: Feature[] = [];
  const pois: Feature[] = [];
  for (let i = 0; i < 12; i++)
    for (let j = 0; j < 12; j++) {
      buildings.push(feat({ id: `b${i}_${j}`, tags: { building: j < 2 ? 'retail' : 'house' }, rings: [square(1600 + i * 60, 1600 + j * 60, 12)] }));
      if (j < 2) pois.push(feat({ id: `p${i}_${j}`, tags: { shop: 'yes', 'addr:street': 'Main Street' }, point: [1606 + i * 60, 1606 + j * 60] }));
    }
  const land = [
    feat({ id: 'park', tags: { leisure: 'park' }, rings: [square(2600, 2600, 400)] }),
    feat({ id: 'lake', tags: { natural: 'water' }, rings: [square(2200, 1600, 150)] }),
    feat({ id: 'creek', tags: { waterway: 'stream' }, line: [1500, 2000, W - 1500, 2300], nodes: null }),
    feat({ id: 'res', tags: { landuse: 'residential' }, rings: [square(1500, 1500, 1500)] }),
  ];
  const services = [
    feat({ id: 'h', tags: { amenity: 'hospital', name: 'General Hospital' }, rings: [square(1800, 2400, 150)] }),
    feat({ id: 'hp', tags: { aeroway: 'helipad' }, point: [1850, 2450] }), // on hospital grounds
    feat({ id: 'hp2', tags: { aeroway: 'helipad' }, point: [3300, 3300] }), // not
    feat({ id: 'fs', tags: { amenity: 'fire_station', name: 'Station 1' }, point: [2800, 1700] }),
    feat({ id: 'cl', tags: { amenity: 'clinic', healthcare: 'hospital' }, point: [3000, 3000] }),
    feat({ id: 'sc', tags: { amenity: 'school', name: 'Lincoln High School' }, point: [2300, 2900] }),
    feat({ id: 'mil', tags: { landuse: 'military', name: 'Fort Test' }, rings: [square(3000, 1500, 200)] }),
  ];
  const amenities = [
    feat({ id: 'a1', tags: { shop: 'bakery' }, point: [1610, 1610] }),
    feat({ id: 'a2', tags: { shop: 'deli' }, point: [1650, 1690] }), // the same 100 m cell as a1
    feat({ id: 'a3', tags: { amenity: 'pharmacy' }, point: [2010, 1610] }),
    feat({ id: 'a4', tags: { amenity: 'cafe' }, point: [2010, 2010] }),
    feat({ id: 'a5', tags: { amenity: 'cafe' }, point: null, rings: [square(1000, 1000, 10)] }), // no point: not placed
    feat({ id: 'a6', tags: { shop: 'clothes' }, point: [1610, 2010] }), // not an everyday kind
    feat({ id: 'a7', tags: { amenity: 'cafe' }, point: [-50, -50] }), // outside the grid
  ];
  const flood = { byClass: { 1: [], 2: [[square(1500, 1900, 1500).map((v, i) => (i % 2 ? v + 0 : v))]], 3: [] }, mapped: [], features: 1 } as never;
  const built = deriveCity({
    frame, name: 'Testburg', place: 'Testburg, Colorado, United States', state: 'Colorado', slug: 'live-r1',
    boundary: [[cityRing]], osm: { buildings, roads: streets, land, pois, bus: [feat({ id: 'bus', point: [1700, 1700] })], services, amenities },
    dem, elevationAt: () => 1600, flood,
  }, () => {});

  it('produces every field the prebuilt cities have, at the grid size', () => {
    const raw = import.meta.glob('../public/data/boulder/manifest.json', { query: '?raw', import: 'default', eager: true }) as Record<string, string>;
    const boulder = JSON.parse(Object.values(raw)[0]) as { fields: string[] };
    const have = new Set(built.fieldNames);
    // The acs_* demographics (#153) come from national Census files too large to fetch in a browser: a live city has none, and the Who retreats table stays hidden.
    // So are d_freq and freq_stops (#159): they come from agency GTFS feeds a browser cannot fetch, so a live city has no frequent-transit layer or meter.
    for (const f of boulder.fields.filter((x) => !x.startsWith('acs_') && !['d_freq', 'freq_stops'].includes(x))) expect(have.has(f as FieldName), f).toBe(true);
    const n = built.manifest.nx * built.manifest.ny;
    for (const f of built.fieldNames) expect(built.fields[f]).toHaveLength(n);
    expect(built.centerDist).toHaveLength(built.manifest.centers.length * n);
    expect(built.heightmap).toHaveLength(built.manifest.heightmap.w * built.manifest.heightmap.h);
  });

  it('rasterizes the am_* counts with the pipeline cell rule: a point in its 100 m cell, once, in the first matching kind', () => {
    const { nx } = built.manifest, cell = built.manifest.cellSize;
    const at = (x: number, y: number) => Math.floor(y / cell) * nx + Math.floor(x / cell);
    const f = built.fields;
    expect(f.am_grocery[at(1610, 1610)]).toBe(2);
    expect(f.am_pharmacy[at(2010, 1610)]).toBe(1);
    expect(f.am_food[at(2010, 2010)]).toBe(1);
    const total = (a: Float32Array) => a.reduce((s, v) => s + v, 0);
    expect([f.am_grocery, f.am_pharmacy, f.am_clinic, f.am_library, f.am_food, f.am_culture].map(total)).toEqual([2, 1, 0, 0, 1, 0]);
    expect(built.manifest.amenities).toEqual({ grocery: 2, pharmacy: 1, clinic: 0, library: 0, food: 1, culture: 0 });
  });

  it('derives residents, jobs, land use, water and flood from the sources', () => {
    const f = built.fields;
    const homes = 12 * 10, shops = 12 * 2;
    expect(built.manifest.baseline.buildings).toBe(homes + shops);
    expect(built.manifest.baseline.population).toBeCloseTo((homes * 144 * 1.3) / 110, 0);
    expect(built.manifest.baseline.jobs).toBeCloseTo((shops * 144 * 1.2) / 55, 0);
    const sum = (a: Float32Array) => a.reduce((s, v) => s + v, 0);
    expect(sum(f.park)).toBeCloseTo((400 * 400) / (100 * 100), 0);
    expect(sum(f.water)).toBeGreaterThan(1.5);
    expect(sum(f.lu_res)).toBeCloseTo(225, 0);
    expect(sum(f.flood_100)).toBeGreaterThan(100);
    expect(sum(f.flood_fw)).toBe(0);
    // The flat synthetic DEM puts the whole creek corridor within 2.5 m of the stream; FEMA covers the
    // zone square only (its hazard class 2 here), so the estimate stays outside it and off the lake.
    expect(sum(f.flood_est)).toBeGreaterThan(0);
    for (let i = 0; i < f.flood_est.length; i++) expect(f.flood_est[i] + f.fema_cov[i]).toBeLessThanOrEqual(1.0001);
    expect(sum(f.fema_cov)).toBeGreaterThan(100);
    expect(sum(f.poi)).toBe(24);
    expect(Math.max(...f.d_stream_min)).toBeGreaterThan(500);
    expect(Math.max(...f.d_airport_min)).toBe(3000); // no airports: distances stay at the cap
    expect(Math.max(...f.slope)).toBeGreaterThan(0);
    expect(sum(f.noise_av)).toBe(0);
    expect(sum(f.facility)).toBeGreaterThan(2); // the hospital grounds and the fire station
    expect(sum(f.school)).toBeCloseTo(10, 0); // a high school's typical 10 ha site, in 1 ha cells
    expect(Math.min(...f.d_hospital_min)).toBe(0);
    expect(Math.max(...f.d_police_min)).toBe(3000);
    expect(Math.min(...f.d_helipad_min)).toBe(0);
    expect(f.view_cap.every((v) => v === 999)).toBe(true);
  });

  it('finds a center, streets, blocks, and says what is missing', () => {
    const m = built.manifest;
    expect(m.centers.length).toBeGreaterThanOrEqual(1);
    expect(m.centers[0].name).toContain('Main St');
    expect(m.streetNames).toContain('Baseline Rd');
    expect(built.blocks.length).toBeGreaterThan(20);
    expect(m.live?.unavailable).toEqual(['fire', 'noise', 'views']);
    expect(m.viewDirection).toBeNull();
    expect(m.walkGraph!.nodes).toBeGreaterThan(40);
    expect(m.walkGraph!.cls).toBe(true);
    expect(m.formatVersion).toBe(2);
    expect(m.roadGraph!.nodes).toBeGreaterThan(2); // the collector road, as the vehicle layer (issue #85)
    expect(built.road.byteLength).toBe(m.roadGraph!.nodes * 16 + 4 + m.roadGraph!.arcs * 5);
    expect(m.hazards!.quasiNuisances!.hospital).toMatchObject({ count: 1, names: ['General Hospital'] });
    expect(m.hazards!.quasiNuisances!.helipad.count).toBe(1);
    expect(m.hazards!.quasiNuisances!.fire_station.count).toBe(1);
    expect(m.schools).toEqual({ count: 1, names: ['Lincoln High School'] });
    expect(m.civic!.categories.military).toEqual({ label: 'Military', count: 1, names: ['Fort Test'] });
    const base = Math.floor(1550 / 100) * m.nx + Math.floor(3050 / 100);
    expect(built.fields.civic[base]).toBe(1);
    expect(built.fields.civic_kind[base]).toBe(4);
    expect(built.buildings.starts).toHaveLength(built.buildings.heights.length);
    expect(built.layers.roads.collector.length).toBeGreaterThan(0);
    expect(built.layers.flood['2'].length).toBeGreaterThan(0);
    expect(built.basemap.rgba).toHaveLength(built.basemap.w * built.basemap.h * 4);
  });

  it('marks flood as unavailable when the zones could not be reached', () => {
    const again = deriveCity({
      frame, name: 'Testburg', place: 'Testburg', state: 'Colorado', slug: 'live-r1', boundary: [[cityRing]],
      osm: { buildings: [], roads: streets, land: [], pois, bus: [], services: [], amenities: [] }, dem, elevationAt: () => 1600, flood: null,
    }, () => {});
    expect(again.manifest.live?.unavailable[0]).toBe('flood');
    expect(again.manifest.baseline.population).toBe(0);
  });

  it('runs the planning model on the derived city', () => {
    const n = built.manifest.nx * built.manifest.ny;
    const cells: CellData = {
      manifest: built.manifest, n, fields: built.fields as Record<FieldName, Float32Array>, centerDist: built.centerDist,
    };
    const r = runSimulation(cells, params((p) => (p.targetResidents = 200)));
    expect(r.baseline.population).toBeGreaterThan(0);
    expect(r.proposed.population).toBeGreaterThan(r.baseline.population);
    expect(r.centers.length).toBeGreaterThan(0);
  });
});
