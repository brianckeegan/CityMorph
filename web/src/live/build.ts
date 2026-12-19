/**
 * Build a city bundle in the browser: place -> sources -> derived fields. Runs inside a Web Worker
 * (live/worker.ts), but takes its network and image decoding as arguments so tests can stand in for them.
 */
import { type Built, FINE, deriveCity } from './derive';
import { lonLatBox, makeFrame } from './geo';
import { type OverpassOptions, fetchOsm } from './osm';
import { type PlaceHit, boundaryLocal, chooseZoom, demOnGrid, fetchFlood, fetchMosaic, sampleMosaic, type TileDecoder } from './sources';
import { fromUtm } from './geo';

/** Largest city (longer side of its limits, km) a build takes on: about Boulder's size. */
export const MAX_SPAN_KM = 20;
export const CELL = 100;
export const MARGIN = 1500;

export function slugOf(hit: Pick<PlaceHit, 'osmType' | 'osmId'>): string {
  return `live-${hit.osmType[0]}${hit.osmId}`;
}

/** Longer side (km) of the city limits' bounding box. */
export function spanKm(hit: PlaceHit): number {
  const f = makeFrame(hit.boundary, CELL, 0);
  return Math.max(f.extent[2] - f.extent[0], f.extent[3] - f.extent[1]) / 1000;
}

export interface Env {
  fetchImpl?: typeof fetch;
  decodeTile: TileDecoder;
  overpass?: OverpassOptions;
  /** Square tile size (degrees) for the OSM downloads. */
  osmTileDeg?: number;
}

export type Progress = (message: string, fraction: number) => void;

export async function buildCity(hit: PlaceHit, progress: Progress, env: Env): Promise<Built> {
  const span = spanKm(hit);
  if (span > MAX_SPAN_KM) throw new Error(`${hit.name} is too large for a browser build.`);
  const frame = makeFrame(hit.boundary, CELL, MARGIN);
  const box = lonLatBox(frame);
  const sub = (a: number, b: number): Progress => (m, f) => progress(m, a + (b - a) * f);

  const osm = await fetchOsm(frame, sub(0.02, 0.55), env.overpass ?? { fetchImpl: env.fetchImpl }, env.osmTileDeg);

  progress('Terrain tiles', 0.56);
  const z = chooseZoom(box);
  const mosaic = await fetchMosaic(box, z, env.decodeTile, (d, t) => progress(`Terrain tile ${d} of ${t}`, 0.56 + 0.08 * (d / t)));
  const W = frame.extent[2] - frame.extent[0], H = frame.extent[3] - frame.extent[1];
  const w = Math.round(W / FINE), h = Math.round(H / FINE);
  progress('Resampling terrain', 0.65);
  const dem = demOnGrid(frame, mosaic, FINE, w, h);

  progress('FEMA flood zones', 0.67);
  const flood = await fetchFlood(box, frame, (d, t) => progress(`FEMA flood zones, tile ${d} of ${t}`, 0.67 + 0.05 * (d / t)), env.fetchImpl);

  const built = deriveCity({
    frame, name: hit.name, place: hit.displayName, state: hit.state, slug: slugOf(hit),
    boundary: boundaryLocal(frame, hit.boundary), osm, dem, flood,
    elevationAt: (x, y) => {
      const [lon, lat] = fromUtm(frame.extent[0] + x, frame.extent[1] + y, frame.utm);
      return sampleMosaic(mosaic, lon, lat);
    },
  }, sub(0.72, 0.98));
  progress('Done', 1);
  return built;
}
