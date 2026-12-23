/**
 * Turns downloaded sources (OSM features, a DEM, FEMA zones) into a city bundle the model can run on:
 * the same cell fields, walking network, centers and layers the Python pipeline writes, derived in the
 * browser. Fields with no free CORS-friendly source (wildfire, aviation noise, view corridors) are
 * filled with neutral values and listed in `manifest.live.unavailable`.
 */
import type { Buildings, Layers } from '../data/load';
import { CI_THRESHOLD } from '../sim/civic';
import { STREET_WIDTH } from '../sim/standards';
import { type FieldName, type Manifest, NUISANCES } from '../types';
import {
  CIVIC_CATEGORIES, CIVIC_LABELS, FLOOR_HEIGHT, M2_PER_JOB_BY_TYPE, M2_PER_RESIDENT, NUISANCE_LABELS, QUASI_KINDS, QUASI_LABELS, classifyBuildings, classifyNuisances,
  classifyCivic, classifyQuasi, classifySchools, detectCenters, outerRings,
} from './classify';
import { type Frame, type Ring, epsgOf, simplifyLine } from './geo';
import { buildNetwork, buildRoadNetwork, busDistances, centerDistances, driveNodes, nearestStreets, roadClass, snapCells } from './graph';
import { type Feature, type OsmData, AMENITY_KINDS, amenityKind } from './osm';
import { Grid, agg, boxMean, distance, fillPolygons, hillshade, slopeDegrees, strokeLines, topographicPosition, touchLines } from './raster';
import { floodEstimate } from './hydro';
import type { FloodPolys } from './sources';
import { maskBlocks, maskPolygons } from './trace';

export const FINE = 20;
/** Distances to nuisances are capped here, as in the pipeline. */
export const NUISANCE_REACH = 3000;

export type FieldSet = Partial<Record<FieldName, Float32Array>>;

export interface Inputs {
  frame: Frame;
  name: string;
  place: string;
  state: string;
  slug: string;
  /** City limits, local meters: polygons of [outer, ...holes]. */
  boundary: Ring[][];
  osm: OsmData;
  /** Elevation (m) on the fine grid (FINE meters), row 0 = south. */
  dem: Float32Array;
  /** Elevation sampler for the 30 m height map: (x, y) local meters. */
  elevationAt: (x: number, y: number) => number;
  /** null when FEMA could not be reached. */
  flood: FloodPolys | null;
}

export interface Built {
  manifest: Manifest;
  fieldNames: FieldName[];
  fields: Record<string, Float32Array>;
  centerDist: Uint16Array;
  heightmap: Uint16Array;
  walk: ArrayBuffer;
  /** The vehicle layer, packed as `roadgraph.bin`. */
  road: ArrayBuffer;
  layers: Layers;
  buildings: Buildings;
  blocks: number[][];
  basemap: { w: number; h: number; rgba: Uint8ClampedArray };
}

type Progress = (message: string, fraction: number) => void;

const withTag = (fs: Feature[], key: string, values: string[]) => fs.filter((f) => values.includes(f.tags[key]));
const polys = (fs: Feature[]): Ring[][] => fs.filter((f) => f.rings.length).map((f) => f.rings);
const lines = (fs: Feature[]): Ring[] => fs.filter((f) => f.line).map((f) => f.line!);
const num = (a: number) => Math.round(a * 10) / 10;

function clipLine(p: Ring, W: number, H: number): Ring[] {
  const runs: Ring[] = [];
  let cur: Ring = [];
  for (let i = 0; i < p.length; i += 2) {
    if (p[i] >= 0 && p[i] <= W && p[i + 1] >= 0 && p[i + 1] <= H) cur.push(p[i], p[i + 1]);
    else if (cur.length) { runs.push(cur); cur = []; }
  }
  if (cur.length) runs.push(cur);
  return runs.filter((r) => r.length >= 4);
}

const layerPolys = (fs: Ring[][], tol: number): number[][][] =>
  fs.map((rings) => rings.map((r) => {
    const s = simplifyLine(r, tol);
    return s.map(num);
  }).filter((r) => r.length >= 6)).filter((p) => p.length);

export function deriveCity(inp: Inputs, progress: Progress): Built {
  const { frame, osm } = inp;
  const [x0, y0, x1, y1] = frame.extent;
  const W = x1 - x0, H = y1 - y0;
  const g = new Grid(frame.extent, FINE, frame.cell);
  const { nx, ny } = g;
  const n = nx * ny;
  const fields: Record<string, Float32Array> = {};
  const step = (msg: string, f: number) => progress(msg, f);

  step('Rasterizing the city limits and terrain', 0.0);
  const cityMask = fillPolygons(g, inp.boundary);
  fields.city = agg(g, cityMask);
  const { dem } = inp;
  fields.elev = agg(g, dem);
  const slope = slopeDegrees(dem, g.w, g.h, FINE);
  fields.slope = agg(g, slope);
  fields.slope_p90 = agg(g, slope, { q: 90 });
  fields.tpi = agg(g, topographicPosition(dem, g.w, g.h, FINE, 400));

  // ---- hydrology and flood zones -------------------------------------------------------------
  step('Water and flood zones', 0.1);
  const land = osm.land;
  const waterways = land.filter((f) => f.line && f.tags.waterway);
  const big = withTag(waterways, 'waterway', ['river', 'stream']);
  const ditch = withTag(waterways, 'waterway', ['canal', 'ditch', 'drain']);
  const wp = land.filter((f) => f.rings.length && (f.tags.natural === 'water' || f.tags.natural === 'wetland' || f.tags.water));
  const wet = wp.filter((f) => f.tags.natural === 'wetland');
  const waterPolys = [...wp.filter((f) => f.tags.natural !== 'wetland'), ...land.filter((f) => f.rings.length && ['reservoir', 'basin'].includes(f.tags.landuse))];
  const lakeMask = fillPolygons(g, polys(waterPolys));
  let seaShare = 0;
  for (let i = 0; i < dem.length; i++) if (dem[i] <= 0.3) seaShare++;
  if (seaShare / dem.length > 0.002) for (let i = 0; i < dem.length; i++) if (dem[i] <= 0.3) lakeMask[i] = 1;
  const streamMask = strokeLines(g, lines(big), FINE * 0.75);
  const wetMask = fillPolygons(g, polys(wet));
  const lakeWet = new Uint8Array(lakeMask.length);
  for (let i = 0; i < lakeWet.length; i++) lakeWet[i] = lakeMask[i] | wetMask[i];
  for (const [name, m] of [['stream', streamMask], ['lake', lakeWet]] as const) {
    const d = distance(g, m);
    fields[`d_${name}_min`] = agg(g, d, 'min');
    fields[`d_${name}_max`] = agg(g, d, 'max');
  }
  const g10 = new Grid(frame.extent, 10, frame.cell); // the pipeline's grid: the share depends on the size of its squares
  fields.ditch = agg(g10, touchLines(g10, lines(ditch)));
  fields.water = agg(g, lakeMask);

  const fl = new Uint8Array(g.size);
  const floodMasks: Record<number, Uint8Array> = {};
  if (inp.flood) {
    for (const c of [1, 2, 3] as const) {
      floodMasks[c] = fillPolygons(g, inp.flood.byClass[c]);
      fillPolygons(g, inp.flood.byClass[c], fl, c); // the most hazardous class is painted last
    }
  }
  const is = (v: number) => { const m = new Uint8Array(fl.length); for (let i = 0; i < m.length; i++) m[i] = fl[i] === v ? 1 : 0; return m; };
  const ge2 = new Uint8Array(fl.length);
  for (let i = 0; i < fl.length; i++) ge2[i] = fl[i] >= 2 ? 1 : 0;
  fields.flood_fw = agg(g, is(3));
  fields.flood_100 = agg(g, is(2));
  fields.flood_500 = agg(g, is(1));
  // Where FEMA has not mapped (Zone D, or no polygon of any kind), estimate the floodplain from the
  // terrain: low ground close to a stream, as the pipeline does (hydro.flood_estimate, #11, #68).
  // Mapped is every FEMA polygon, hazard or not; with FEMA unreachable nothing counts as mapped.
  const mapped = new Uint8Array(g.size);
  if (inp.flood) {
    fillPolygons(g, inp.flood.mapped, mapped);
    for (const c of [1, 2, 3] as const) fillPolygons(g, inp.flood.byClass[c], mapped);
  }
  const unmapped = mapped.map((v) => 1 - v) as Uint8Array;
  const { hand: handPx, est: estMask } = floodEstimate(dem, streamMask, g, unmapped, lakeMask);
  fields.fema_cov = agg(g, mapped);
  fields.hand = agg(g, handPx);
  fields.flood_est = agg(g, estMask);
  const d100 = distance(g, ge2);
  fields.d_flood_min = agg(g, d100, 'min');
  fields.d_flood_max = agg(g, d100, 'max');

  // ---- land use ---------------------------------------------------------------------------------
  step('Land use', 0.2);
  const sel = (key: string, values: string[]) => polys(land.filter((f) => values.includes(f.tags[key])));
  const openRings = [
    ...sel('boundary', ['protected_area', 'national_park']),
    ...sel('leisure', ['park', 'nature_reserve', 'golf_course', 'common', 'garden']),
    ...sel('landuse', ['recreation_ground', 'meadow', 'forest', 'cemetery', 'grass']),
  ];
  const openMask = fillPolygons(g, openRings);
  const openNoLake = new Uint8Array(openMask.length);
  for (let i = 0; i < openMask.length; i++) openNoLake[i] = openMask[i] && !lakeMask[i] ? 1 : 0;
  fields.open = agg(g, openNoLake);
  fields.park = agg(g, fillPolygons(g, [...sel('leisure', ['park', 'common', 'garden', 'playground']), ...sel('landuse', ['recreation_ground'])]));
  fields.parking = agg(g, fillPolygons(g, sel('amenity', ['parking'])));
  // Hospitals and schools have their own fields below: a hospital is not a campus to intensify.
  fields.campus = agg(g, fillPolygons(g, [...sel('amenity', ['university', 'college']), ...sel('landuse', ['education', 'institutional'])]));
  const resMask = fillPolygons(g, sel('landuse', ['residential']));
  fields.lu_res = agg(g, resMask);
  fields.lu_com = agg(g, fillPolygons(g, sel('landuse', ['commercial', 'retail'])));
  fields.lu_ind = agg(g, fillPolygons(g, sel('landuse', ['industrial', 'railway'])));
  fields.farm = agg(g, fillPolygons(g, sel('landuse', ['farmland'])));
  const workMask = fillPolygons(g, [
    ...sel('landuse', ['commercial', 'retail', 'industrial', 'education', 'institutional', 'railway']),
    ...sel('amenity', ['university', 'college', 'school', 'hospital']),
  ]);
  const at = (m: Uint8Array) => (x: number, y: number) => {
    const c = Math.floor(x / FINE), r = Math.floor(y / FINE);
    return c >= 0 && r >= 0 && c < g.w && r < g.h && m[r * g.w + c] !== 0;
  };

  // ---- nuisances; wildfire and noise are not available ------------------------------------------
  step('Nuisances', 0.3);
  fields.fire_bp = new Float32Array(n);
  fields.fire_rps = new Float32Array(n);
  fields.fire_direct = new Float32Array(n);
  fields.fire_wild = new Float32Array(n);
  fields.noise_av = new Float32Array(n);
  const nz = classifyNuisances(land);
  for (const c of NUISANCES) {
    const d = distance(g, fillPolygons(g, nz[c].map((s) => s.rings)));
    for (let i = 0; i < d.length; i++) if (d[i] > NUISANCE_REACH) d[i] = NUISANCE_REACH;
    fields[`d_${c}_min`] = agg(g, d, 'min');
    fields[`d_${c}_max`] = agg(g, d, 'max');
  }

  // Quasi-nuisances (hospitals, fire and police stations, hospital helipads) and school grounds.
  const qz = classifyQuasi(osm.services);
  for (const c of QUASI_KINDS) {
    const d = distance(g, fillPolygons(g, qz[c].map((s) => s.rings)));
    for (let i = 0; i < d.length; i++) if (d[i] > NUISANCE_REACH) d[i] = NUISANCE_REACH;
    fields[`d_${c}_min`] = agg(g, d, 'min');
    fields[`d_${c}_max`] = agg(g, d, 'max');
  }
  fields.facility = agg(g, fillPolygons(g, [...qz.hospital, ...qz.fire_station, ...qz.police].map((s) => s.rings)));
  const sch = classifySchools(osm.services, land);
  fields.school = agg(g, fillPolygons(g, sch.grounds));
  // Civic and institutional land (#135), as civic.py: every civic site, and never less than campuses, school grounds, hospitals and
  // emergency stations already mark. The kind is the category with the most land in the cell, 0 where there is none.
  const civicSites = classifyCivic(osm.services);
  const civicAll = agg(g, fillPolygons(g, civicSites.map((s) => s.rings)));
  const byCategory = CIVIC_CATEGORIES.map((c) => agg(g, fillPolygons(g, civicSites.filter((s) => s.category === c).map((s) => s.rings))));
  fields.civic = civicAll.map((v, i) => Math.max(v, fields.campus[i], fields.school[i], fields.facility[i]));
  fields.civic_kind = civicAll.map((v, i) => (v > 0 ? byCategory.reduce((top, a, k) => (a[i] > byCategory[top][i] ? k : top), 0) + 1 : 0));

  // ---- buildings ------------------------------------------------------------------------------------
  step('Buildings, residents and jobs', 0.4);
  const bld = classifyBuildings(osm.buildings, at(resMask), at(workMask));
  fields.bldg_cov = agg(g, fillPolygons(g, bld.map((b) => b.rings)));
  const sum = (v: (b: (typeof bld)[number]) => number) => {
    const a = new Float32Array(n);
    for (const b of bld) { const i = g.cellOf(b.x, b.y); if (i >= 0) a[i] += v(b); }
    return a;
  };
  fields.floor_res = sum((b) => (b.kind === 'res' ? b.floor : 0));
  fields.floor_nonres = sum((b) => (b.kind === 'nonres' ? b.floor : 0));
  fields.pop0 = sum((b) => b.residents);
  fields.jobs0 = sum((b) => b.jobs);
  const hSum = sum((b) => b.levels * FLOOR_HEIGHT * b.footprint), fp = sum((b) => b.footprint);
  fields.bldg_h = new Float32Array(n);
  for (let i = 0; i < n; i++) fields.bldg_h[i] = fp[i] > 0 ? hSum[i] / Math.max(fp[i], 1) : 0;

  // ---- streets -----------------------------------------------------------------------------------------
  step('Street network', 0.55);
  const roads = osm.roads;
  const roadMask = new Uint8Array(g.size);
  for (const c of ['arterial', 'collector', 'local'] as const)
    strokeLines(g, lines(roads.filter((f) => roadClass(f) === c)), STREET_WIDTH[c] / 2, roadMask);
  fields.road = agg(g, roadMask);
  const { inter, dead } = driveNodes(roads, g);
  const half = 4; // (2 * 400 m / 100 m cell) | 1 = 9 cells wide
  const interS = boxMean(inter, nx, ny, half), deadS = boxMean(dead, nx, ny, half);
  const side = 2 * half + 1, win = side * side, areaKm2 = (side * frame.cell / 1000) ** 2;
  fields.int_density = new Float32Array(n);
  fields.deadend = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const a = interS[i] * win, d = deadS[i] * win;
    fields.int_density[i] = a / areaKm2;
    fields.deadend[i] = a + d > 0 ? d / Math.max(a + d, 1e-6) : 0;
  }

  const net = buildNetwork(roads);
  const roadNet = buildRoadNetwork(roads, net);
  const active: number[] = [];
  for (let i = 0; i < n; i++) if (fields.city[i] > 0.05) active.push(i);
  const { node: cellNode, dist: snap } = snapCells(net.xy, g, active, 250);
  const walkGraph = { xy: net.xy, offsets: net.offsets, targets: net.targets, lengths: net.lengths, cellNode, cls: net.cls };
  fields.snap = snap;

  // POIs and centers
  const poiPts = osm.pois.filter((f) => f.point).map((f) => ({ x: f.point![0], y: f.point![1], street: f.tags['addr:street'], name: f.tags.name }));
  fields.poi = new Float32Array(n);
  for (const p of poiPts) { const i = g.cellOf(p.x, p.y); if (i >= 0) fields.poi[i]++; }
  // Everyday amenities per kind, placed by their point or polygon center in the same 100 m cells as the pipeline (amenities.cell_counts).
  for (const name of Object.keys(AMENITY_KINDS)) fields[name as FieldName] = new Float32Array(n);
  for (const f of osm.amenities) {
    const kind = f.point ? amenityKind(f.tags) : null;
    const i = kind ? g.cellOf(f.point![0], f.point![1]) : -1;
    if (i >= 0) fields[kind as FieldName][i]++;
  }
  const centers = detectCenters(poiPts, g, cityMask);
  step('Walking distances', 0.7);
  const centerCells = centers.map((c) => g.cellOf(c.x, c.y));
  const centerDist = centerDistances(walkGraph, centerCells, snap, n);
  const stops = osm.bus.filter((f) => f.point).map((f) => f.point!);
  fields.d_bus = busDistances(walkGraph, stops, g, snap);
  const streets = nearestStreets(roads, g, active);
  fields.street = streets.ids;

  // ---- views: no mountain backdrop, no corridors ----------------------------------------------------------
  fields.view_score = new Float32Array(n);
  fields.view_cap = new Float32Array(n).fill(999);

  // ---- terrain products --------------------------------------------------------------------------------
  step('Terrain and basemap', 0.8);
  const hmRes = 30;
  const hw = Math.round(W / hmRes), hh = Math.round(H / hmRes);
  const hm = new Float32Array(hw * hh);
  let hmin = Infinity;
  for (let r = 0; r < hh; r++)
    for (let c = 0; c < hw; c++) {
      const v = inp.elevationAt(Math.min(W, (c + 0.5) * hmRes), Math.min(H, (r + 0.5) * hmRes));
      hm[r * hw + c] = v;
      if (v < hmin) hmin = v;
    }
  hmin = Math.floor(hmin);
  const heightmap = new Uint16Array(hw * hh);
  for (let i = 0; i < hm.length; i++) heightmap[i] = Math.min(65535, Math.max(0, Math.round((hm[i] - hmin) * 10)));
  const basemap = renderBasemap(dem, g, lakeMask);

  // ---- vector layers ------------------------------------------------------------------------------------
  step('Map layers', 0.9);
  const roadLines = (c: string) => roads.filter((f) => roadClass(f) === c && f.line).flatMap((f) => clipLine(f.line!, W, H).map((r) => r.map(num)));
  const flatLines = (fs: Feature[]) => lines(fs).flatMap((l) => clipLine(l, W, H).map((r) => r.map(num)));
  const floodLayer: Record<string, number[][][]> = {};
  if (inp.flood)
    for (const c of [1, 2, 3] as const)
      floodLayer[String(c)] = maskPolygons(floodMasks[c], g.w, g.h, FINE, 400, FINE * 0.6).map((p) => p.map((r) => r.map(num)));
  // Class 4 is the terrain-derived estimate where FEMA is unmapped, as in the pipeline.
  const estPolys = maskPolygons(estMask, g.w, g.h, FINE, 400, FINE * 0.6).map((p) => p.map((r) => r.map(num)));
  if (estPolys.length) floodLayer['4'] = estPolys;
  const layers: Layers = {
    boundary: layerPolys(inp.boundary, 5),
    roads: { arterial: roadLines('arterial'), collector: roadLines('collector'), local: roadLines('local'), path: roadLines('path') },
    streams: flatLines(big),
    ditches: flatLines(ditch),
    lakes: layerPolys(polys(waterPolys), 3),
    flood: floodLayer,
    open: maskPolygons(openNoLake, g.w, g.h, FINE, 1500, FINE * 0.6).map((p) => p.map((r) => r.map(num))),
    nuisances: Object.fromEntries(NUISANCES.filter((c) => nz[c].length).map((c) => [c, layerPolys(nz[c].map((s) => s.rings), 5)])),
    busStops: stops.flatMap(([x, y]) => [num(x), num(y)]),
    viewpoints: [],
    viewTargets: [],
    sightlines: [],
  };

  const coords: number[] = [], starts: number[] = [], heights: number[] = [], kind: number[] = [];
  for (const b of bld) {
    if (g.cellOf(b.x, b.y) < 0) continue;
    for (const ring of outerRings(b.rings)) {
      const s = simplifyLine(ring.concat(ring.slice(0, 2)), 0.75).slice(0, -2);
      if (s.length < 6) continue;
      starts.push(coords.length / 2);
      for (const v of s) coords.push(num(v));
      heights.push(num(b.levels * FLOOR_HEIGHT));
      kind.push(b.kind === 'res' ? 0 : 1);
    }
  }

  // Blocks: land between streets, within the city limits plus 50 m, from a 10 m raster.
  step('City blocks', 0.95);
  const bg = new Grid(frame.extent, 10, frame.cell);
  const bMask = fillPolygons(bg, inp.boundary);
  const dB = distance(bg, bMask);
  const barrier = new Uint8Array(bg.size);
  for (const c of ['arterial', 'collector', 'local'] as const) strokeLines(bg, lines(roads.filter((f) => roadClass(f) === c)), 5.2, barrier);
  for (let i = 0; i < barrier.length; i++) bMask[i] = dB[i] <= 50 && !barrier[i] ? 1 : 0;
  const blocks = maskBlocks(bMask, bg.w, bg.h, 10, 1500, 400_000, 2).map((r) => r.map(num));

  // ---- manifest ---------------------------------------------------------------------------------------------
  const unavailable: NonNullable<Manifest['live']>['unavailable'] = ['fire', 'noise', 'views'];
  if (!inp.flood) unavailable.unshift('flood');
  const fieldNames = Object.keys(fields) as FieldName[];
  let cityElev = 0, cityN = 0;
  for (let i = 0; i < n; i++) if (fields.city[i] > 0.5) { cityElev += fields.elev[i]; cityN++; }
  const pop = fields.pop0.reduce((s, v, i) => s + (fields.city[i] > 0.5 ? v : 0), 0);
  const jobs = fields.jobs0.reduce((s, v, i) => s + (fields.city[i] > 0.5 ? v : 0), 0);
  const manifest: Manifest = {
    name: inp.name, place: inp.place, slug: inp.slug, crs: epsgOf(frame.utm), extent: frame.extent, cellSize: frame.cell, nx, ny,
    fields: fieldNames,
    formatVersion: 2,
    walkGraph: { nodes: net.offsets.length - 1, arcs: net.targets.length, cls: true },
    roadGraph: { nodes: roadNet.offsets.length - 1, arcs: roadNet.targets.length },
    streetNames: streets.names,
    heightmap: { w: hw, h: hh, res: hmRes, min: hmin, scale: 0.1 },
    centers: centers.map((c) => ({ name: c.name, x: num(c.x), y: num(c.y), activity: c.activity })),
    blueLine: null,
    backdropElevation: Math.round((cityN ? cityElev / cityN : 0) * 10) / 10,
    viewDirection: null,
    viewTargets: 0,
    state: inp.state,
    census2020: null,
    hazards: {
      fireZones: { 0: 'Minimal exposure', 1: 'Indirect exposure', 2: 'Direct exposure', 3: 'Wildfire transmission zone', 4: 'Not applicable (water)' },
      fireNote: 'Wildfire risk is not available for cities built in the browser.',
      noiseBands: [45, 50, 55, 60, 70, 80, 90],
      noiseNote: 'Aviation noise is not available for cities built in the browser.',
      nuisanceReach: NUISANCE_REACH,
      nuisances: Object.fromEntries(NUISANCES.map((c) => [c, {
        label: NUISANCE_LABELS[c], count: nz[c].length,
        names: [...new Set(nz[c].map((s) => s.name).filter((v): v is string => !!v))].sort().slice(0, 20),
      }])) as NonNullable<Manifest['hazards']>['nuisances'],
      quasiNuisances: Object.fromEntries(QUASI_KINDS.map((c) => [c, {
        label: QUASI_LABELS[c], count: qz[c].length,
        names: [...new Set(qz[c].map((s) => s.name).filter((v): v is string => !!v))].sort().slice(0, 20),
      }])) as NonNullable<NonNullable<Manifest['hazards']>['quasiNuisances']>,
    },
    amenities: Object.fromEntries(Object.keys(AMENITY_KINDS).map((k) => [k.slice(3), fields[k as FieldName]!.reduce((a, v) => a + v, 0)])),
    schools: { count: sch.schools.length, names: [...new Set(sch.schools.map((s) => s.name).filter((v): v is string => !!v))].sort().slice(0, 30) },
    civic: {
      threshold: CI_THRESHOLD,
      categories: Object.fromEntries(CIVIC_CATEGORIES.map((c) => {
        const of = civicSites.filter((s) => s.category === c);
        return [c, { label: CIVIC_LABELS[c], count: of.length, names: [...new Set(of.map((s) => s.name).filter((v): v is string => !!v))].sort().slice(0, 20) }];
      })) as NonNullable<Manifest['civic']>['categories'],
    },
    live: {
      unavailable,
      note: 'Built in your browser from OpenStreetMap, AWS terrain tiles' + (inp.flood ? ' and FEMA flood zones.' : '.'),
    },
    assumptions: {
      m2PerResident: M2_PER_RESIDENT, m2PerJob: M2_PER_JOB_BY_TYPE, floorHeight: FLOOR_HEIGHT,
      baselineNote: 'Population and jobs are estimated from OSM building footprints and levels, not Census counts.',
    },
    baseline: { population: Math.round(pop), jobs: Math.round(jobs), buildings: heights.length },
    sources: ['OpenStreetMap contributors (ODbL) via Overpass', 'Nominatim place boundary', 'AWS terrain tiles (terrarium)']
      .concat(inp.flood ? ['FEMA National Flood Hazard Layer'] : []),
    built: new Date().toISOString().slice(0, 10),
  };
  const walk = new Uint8Array(net.xy.byteLength + net.offsets.byteLength + net.targets.byteLength + net.lengths.byteLength + cellNode.byteLength + net.cls.byteLength);
  let o = 0;
  for (const a of [net.xy, net.offsets, net.targets, net.lengths, cellNode, net.cls]) { walk.set(new Uint8Array(a.buffer, a.byteOffset, a.byteLength), o); o += a.byteLength; }
  const roadParts = [roadNet.xy, roadNet.offsets, roadNet.targets, roadNet.walkNode, roadNet.cls];
  const road = new Uint8Array(roadParts.reduce((t, a) => t + a.byteLength, 0));
  o = 0;
  for (const a of roadParts) { road.set(new Uint8Array(a.buffer, a.byteOffset, a.byteLength), o); o += a.byteLength; }
  return {
    manifest, fieldNames, fields, centerDist, heightmap, walk: walk.buffer, road: road.buffer,
    layers, buildings: { coords, starts, heights, kind }, blocks, basemap,
  };
}

/** Hillshaded, hypsometrically tinted terrain, north-up RGBA (the pipeline's basemap, at the fine grid). */
export function renderBasemap(dem: Float32Array, g: Grid, water: Uint8Array): { w: number; h: number; rgba: Uint8ClampedArray } {
  const hs = hillshade(dem, g.w, g.h, g.res);
  const sorted = Float32Array.from(dem).sort();
  const p = (q: number) => sorted[Math.min(sorted.length - 1, Math.floor((q / 100) * (sorted.length - 1)))];
  const lo = p(1), span = Math.max(p(99.5) - lo, 1);
  const stops = [[0, 226, 222, 205], [0.25, 214, 214, 190], [0.5, 182, 190, 160], [0.75, 150, 160, 138], [1, 176, 170, 160]];
  const rgba = new Uint8ClampedArray(g.w * g.h * 4);
  for (let r = 0; r < g.h; r++)
    for (let c = 0; c < g.w; c++) {
      const i = (g.h - 1 - r) * g.w + c; // source row (south first) for output row r (north first)
      const z = Math.min(1, Math.max(0, (dem[i] - lo) / span));
      let k = 0;
      while (k < stops.length - 2 && z > stops[k + 1][0]) k++;
      const t = (z - stops[k][0]) / (stops[k + 1][0] - stops[k][0]);
      const shade = 0.55 + 0.6 * hs[i];
      const o = (r * g.w + c) * 4;
      for (let ch = 0; ch < 3; ch++) rgba[o + ch] = (stops[k][ch + 1] + (stops[k + 1][ch + 1] - stops[k][ch + 1]) * t) * shade;
      if (water[i]) { rgba[o] = 166; rgba[o + 1] = 196; rgba[o + 2] = 222; }
      rgba[o + 3] = 255;
    }
  return { w: g.w, h: g.h, rgba };
}
