/**
 * Exposure to the hazards and nuisances that managed retreat (Step 6) and the Step 2
 * penalties respond to. Each function returns the share (0-1) of a cell that is exposed,
 * per Params.exposure. Bundles built before these layers existed simply report no exposure.
 */

import { type CellData, FLAG_FIRE, FLAG_FLOOD, FLAG_NUISANCE, type Nuisance, NUISANCES, type Params } from '../types';

type Fields = CellData['fields'];

/** Cells less exposed than this are not part of a retreat: residents stay and new homes may come. */
export const RETREAT_MIN_EXPOSURE = 0.15;

const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v);
/** Share of a cell within `buffer` m of a feature, from its min/max distance to that feature. */
export const withinShare = (buffer: number, dmin: number, dmax: number) =>
  buffer <= dmin ? 0 : buffer >= dmax ? 1 : (buffer - dmin) / Math.max(dmax - dmin, 1);

export function floodExposure(f: Fields, i: number, p: Params): number {
  const fw = f.flood_fw[i];
  if (p.exposure.flood === 'floodway') return fw;
  if (p.exposure.flood === '100yr') return clamp01(fw + f.flood_100[i]);
  return clamp01(fw + f.flood_100[i] + f.flood_500[i]);
}

export function fireExposure(f: Fields, i: number, p: Params): number {
  const wild = f.fire_wild?.[i] ?? 0;
  return p.exposure.fire === 'wildland' ? wild : clamp01(wild + (f.fire_direct?.[i] ?? 0));
}

/** The nuisance a cell is most exposed to, and how much of the cell is exposed. */
export function nuisanceSource(f: Fields, i: number, p: Params): { kind: Nuisance | 'noise' | null; share: number } {
  let kind: Nuisance | 'noise' | null = null, share = 0;
  for (const k of NUISANCES) {
    const buffer = p.exposure.nuisance[k];
    const dmin = f[`d_${k}_min`], dmax = f[`d_${k}_max`];
    if (!(buffer > 0) || !dmin || !dmax) continue;
    const s = withinShare(buffer, dmin[i], dmax[i]);
    if (s > share) { share = s; kind = k; }
  }
  const noise = f.noise_av?.[i] ?? 0;
  if (p.exposure.noise > 0 && noise >= p.exposure.noise && share < 1) { share = 1; kind = 'noise'; }
  return { kind, share };
}

export function nuisanceExposure(f: Fields, i: number, p: Params): number {
  return nuisanceSource(f, i, p).share;
}

/** Exposure as the retreat sees it: slivers below RETREAT_MIN_EXPOSURE count as none. Used
 *  for the exposed-residents metrics, so they agree with what retreat acts on. */
export const counted = (e: number) => (e >= RETREAT_MIN_EXPOSURE ? e : 0);

export interface ExposureMaps {
  fire: Float32Array;
  /** Buffers and aviation noise together: what nuisance retreat acts on. */
  nuisance: Float32Array;
  /** Buffers around nuisance land uses alone. */
  buffer: Float32Array;
  /** Land at or above the aviation noise threshold (1) or below it (0). */
  noise: Float32Array;
}

const cache = new WeakMap<Fields, { key: string; maps: ExposureMaps }>();

/** Fire and nuisance exposure for every cell, computed once per bundle and settings. */
export function exposureMaps(d: CellData, p: Params): ExposureMaps {
  const f = d.fields;
  const key = JSON.stringify(p.exposure);
  const hit = cache.get(f);
  if (hit && hit.key === key) return hit.maps;
  const n = d.n;
  const fire = new Float32Array(n), nuisance = new Float32Array(n), noiseMap = new Float32Array(n);
  const wild = f.fire_wild, direct = p.exposure.fire === 'exposed' ? f.fire_direct : undefined;
  if (wild) for (let i = 0; i < n; i++) fire[i] = clamp01(wild[i] + (direct ? direct[i] : 0));
  for (const k of NUISANCES) {
    const buffer = p.exposure.nuisance[k];
    const dmin = f[`d_${k}_min`], dmax = f[`d_${k}_max`];
    if (!(buffer > 0) || !dmin || !dmax) continue;
    for (let i = 0; i < n; i++) {
      if (buffer <= dmin[i]) continue;
      const s = withinShare(buffer, dmin[i], dmax[i]);
      if (s > nuisance[i]) nuisance[i] = s;
    }
  }
  const buffer = nuisance.slice();
  const noise = f.noise_av, db = p.exposure.noise;
  if (noise && db > 0) for (let i = 0; i < n; i++) if (noise[i] >= db) { nuisance[i] = 1; noiseMap[i] = 1; }
  const maps = { fire, nuisance, buffer, noise: noiseMap };
  cache.set(f, { key, maps });
  return maps;
}

/** Fixed regional infrastructure a new city would still need: airports and seaports. */
export const KEPT_INFRASTRUCTURE = ['airport', 'port'] as const;

export interface CleanExclusions {
  /** Cells that stay unbuilt: floodplain or wildfire land whose retreat is on, and the footprints of kept airports and seaports. */
  noBuild: Uint8Array;
  /** Cells that take jobs but no homes: nuisance buffers whose retreat is on, and the buffers of kept infrastructure. */
  noHomes: Uint8Array;
  /** Which hazard covers each cell (FLAG_FLOOD, FLAG_FIRE, FLAG_NUISANCE bits), for the map and inspector. */
  why: Uint8Array;
}

/**
 * Where a clean slate keeps homes out, matching what Step 6 retreats from. A hazard is "enabled"
 * when its retreat share is above 0, and then its whole extent (cells at least RETREAT_MIN_EXPOSURE
 * exposed, as Step 6 counts them) is closed to homes. Flood and wildfire land stays unbuilt as greenway
 * or fuel break; nuisance buffers keep jobs. When airports and seaports are kept, their footprints stay
 * unbuilt and their buffers (Params.exposure.nuisance) keep homes out even with the nuisance retreat off.
 * When they are not kept, they and the aviation noise they cause are no longer nuisances.
 */
export function cleanExclusions(d: CellData, p: Params, keepInfrastructure: boolean): CleanExclusions {
  const f = d.fields;
  const n = d.n;
  const out: CleanExclusions = { noBuild: new Uint8Array(n), noHomes: new Uint8Array(n), why: new Uint8Array(n) };
  const R = p.retreat;
  const ex = exposureMaps(d, p);
  for (let i = 0; i < n; i++) {
    if (f.city[i] < 0.5) continue;
    if (R.flood > 0 && floodExposure(f, i, p) >= RETREAT_MIN_EXPOSURE) { out.noBuild[i] = 1; out.why[i] |= 16; }
    if (R.fire > 0 && ex.fire[i] >= RETREAT_MIN_EXPOSURE) { out.noBuild[i] = 1; out.why[i] |= 32; }
  }
  for (const k of NUISANCES) {
    const kept = keepInfrastructure && (KEPT_INFRASTRUCTURE as readonly string[]).includes(k);
    const buffer = p.exposure.nuisance[k];
    const dmin = f[`d_${k}_min`], dmax = f[`d_${k}_max`];
    if (!dmin || !dmax) continue;
    const retreating = R.nuisance > 0 && buffer > 0 && (keepInfrastructure || !(KEPT_INFRASTRUCTURE as readonly string[]).includes(k));
    if (!retreating && !kept) continue;
    for (let i = 0; i < n; i++) {
      if (f.city[i] < 0.5) continue;
      if (kept && dmin[i] <= 0) { out.noBuild[i] = 1; out.why[i] |= 64; continue; }
      if (buffer > 0 && withinShare(buffer, dmin[i], dmax[i]) >= RETREAT_MIN_EXPOSURE) { out.noHomes[i] = 1; out.why[i] |= 64; }
    }
  }
  // Aviation noise belongs to the airport: it counts only while airports are kept and nuisance retreat is on.
  const noise = f.noise_av, db = p.exposure.noise;
  if (noise && db > 0 && R.nuisance > 0 && keepInfrastructure)
    for (let i = 0; i < n; i++) if (f.city[i] >= 0.5 && noise[i] >= db) { out.noHomes[i] = 1; out.why[i] |= 64; }
  for (let i = 0; i < n; i++) if (out.noBuild[i]) out.noHomes[i] = 0;
  return out;
}

// ------------------------------------------------------------------------ per-cell reports

/** One hazard's exposure in a cell, for the inspector. `share` is the part of the cell exposed (0-1). */
export interface ExposureLine { hazard: 'flood' | 'fire' | 'nuisance' | 'noise'; label: string; share: number; counts: boolean;
  /** False when the Step 6 extent leaves this class out (say, the 500-year floodplain under a floodway extent). */
  inExtent: boolean }

const NUISANCE_NAMES: Record<Nuisance, string> = {
  industry: 'industrial land', airport: 'an airport', port: 'a port', landfill: 'a landfill',
  wastewater: 'a wastewater plant', power: 'a power plant',
};

/**
 * Everything a cell is exposed to under the current settings: flood by class, wildfire, each
 * nuisance buffer it falls in, and aviation noise. `counts` says whether the exposure is large
 * enough (RETREAT_MIN_EXPOSURE) for retreat and the exposed-residents metrics to act on it.
 */
export function exposureLines(f: Fields, i: number, p: Params): ExposureLine[] {
  const out: ExposureLine[] = [];
  const add = (hazard: ExposureLine['hazard'], label: string, share: number, inExtent = true) => {
    if (share > 0.01) out.push({ hazard, label, share: clamp01(share), inExtent, counts: inExtent && share >= RETREAT_MIN_EXPOSURE });
  };
  const fl = p.exposure.flood;
  add('flood', 'Regulatory floodway', f.flood_fw[i]);
  add('flood', '100-year floodplain', f.flood_100[i], fl !== 'floodway');
  add('flood', '500-year floodplain', f.flood_500[i], fl === '500yr');
  const wild = f.fire_wild?.[i] ?? 0, direct = f.fire_direct?.[i] ?? 0;
  add('fire', 'Wildfire: transmission zone', wild);
  add('fire', 'Wildfire: directly exposed', direct, p.exposure.fire === 'exposed');
  for (const k of NUISANCES) {
    const buffer = p.exposure.nuisance[k];
    const dmin = f[`d_${k}_min`], dmax = f[`d_${k}_max`];
    if (!(buffer > 0) || !dmin || !dmax) continue;
    add('nuisance', `Within ${Math.round(buffer)} m of ${NUISANCE_NAMES[k]}`, withinShare(buffer, dmin[i], dmax[i]));
  }
  const db = f.noise_av?.[i] ?? 0;
  if (db > 0) out.push({ hazard: 'noise', label: `Aviation noise ${Math.round(db)}+ dB`, share: 1, inExtent: p.exposure.noise > 0 && db >= p.exposure.noise, counts: p.exposure.noise > 0 && db >= p.exposure.noise });
  return out;
}

/** The hazard that drives a cell on the "Hazards & nuisances" map. */
export type HazardClass = 'floodway' | 'flood100' | 'flood500' | 'fire' | 'buffer' | 'noise';

export interface HazardCell {
  cls: HazardClass;
  /** 0-1 strength within the class: share of the cell, or wildfire intensity. */
  strength: number;
  /** A retreat reason flag covers the cell, so residents move or no new homes come. */
  retreat: boolean;
}

/**
 * Classifies a cell for the hazard map. A cell under retreat shows the hazard that caused
 * it (flood first, then fire, then nuisance); otherwise the most exposed hazard shows.
 * Wildfire strength counts directly exposed land at 40% of transmission-zone land, so the
 * ramp separates the two even when the exposed extent is off.
 */
export function hazardCell(f: Fields, i: number, p: Params, flags: number): HazardCell | null {
  const fw = f.flood_fw[i], f100 = fw + f.flood_100[i], f500 = f100 + f.flood_500[i];
  const min = RETREAT_MIN_EXPOSURE;
  let flood: HazardCell | null = null;
  if (fw >= min) flood = { cls: 'floodway', strength: clamp01(fw), retreat: false };
  else if (f100 >= min) flood = { cls: 'flood100', strength: clamp01(f100), retreat: false };
  else if (f500 >= min) flood = { cls: 'flood500', strength: clamp01(f500), retreat: false };
  const intensity = clamp01((f.fire_wild?.[i] ?? 0) + 0.4 * (f.fire_direct?.[i] ?? 0));
  const fire: HazardCell | null = intensity >= 0.05 ? { cls: 'fire', strength: intensity, retreat: false } : null;
  const nu = nuisanceSource(f, i, p);
  const nuisance: HazardCell | null = nu.kind && nu.share >= min
    ? { cls: nu.kind === 'noise' ? 'noise' : 'buffer', strength: nu.share, retreat: false } : null;
  if (flood && flags & FLAG_FLOOD) return { ...flood, retreat: true };
  if (fire && flags & FLAG_FIRE) return { ...fire, retreat: true };
  if (nuisance && flags & FLAG_NUISANCE) return { ...nuisance, retreat: true };
  let best: HazardCell | null = null;
  for (const c of [flood, fire, nuisance]) if (c && (!best || c.strength > best.strength)) best = c;
  return best;
}

/** Why a cell retreated, from the flags set in Step 6, in plain words. */
export function retreatReasons(flags: number): string[] {
  const out: string[] = [];
  if (flags & FLAG_FLOOD) out.push('flood');
  if (flags & FLAG_FIRE) out.push('wildfire');
  if (flags & FLAG_NUISANCE) out.push('nuisance or aviation noise');
  return out;
}
