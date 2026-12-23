/**
 * Center siting (manual Step 3, with an alternative to following today's commerce).
 *
 * - 'activity': rank the OSM activity clusters (shops, offices, services).
 * - 'terrain':  site centers by landform alone. Best ground is flat and even, well clear
 *               of creeks, lakes, floodplains, and prominences. Distances scale with the
 *               Step 2 setbacks and thresholds.
 * - 'blend':    terrain score weighted by nearby activity.
 *
 * Centers are picked greedily from the best-scoring cells, keeping a minimum spacing
 * from every center already placed, so higher tiers claim ground first.
 */

import type { CellData, CenterSiting, CenterTier, Params } from '../types';
import { waterNetwork, waterSite } from './overlays/water';
import { frequentSiting, scaffoldUse, sitingFactor } from './scaffold';
import { smooth } from './math';


/** Minimum straight-line spacing (m) from any earlier center, by tier. */
export const SPACING: Record<CenterTier, number> = { core: 2400, town: 1600, neighborhood: 800 };

/** Max of `a` over a (2r+1)^2 window, on the nx * ny grid. */
function windowMax(a: Float32Array, nx: number, ny: number, r: number, abs = false): Float32Array {
  const out = new Float32Array(a.length).fill(-Infinity);
  for (let y = 0; y < ny; y++)
    for (let x = 0; x < nx; x++) {
      let m = -Infinity;
      for (let dy = -r; dy <= r; dy++) {
        const yy = y + dy;
        if (yy < 0 || yy >= ny) continue;
        for (let dx = -r; dx <= r; dx++) {
          const xx = x + dx;
          if (xx < 0 || xx >= nx) continue;
          const v = a[yy * nx + xx];
          m = Math.max(m, abs ? Math.abs(v) : v);
        }
      }
      out[y * nx + x] = m;
    }
  return out;
}

/** Mean of `a` over a (2r+1)^2 window (edges use the cells available). */
function windowMean(a: Float32Array, nx: number, ny: number, r: number): Float32Array {
  const out = new Float32Array(a.length);
  for (let y = 0; y < ny; y++)
    for (let x = 0; x < nx; x++) {
      let s = 0, c = 0;
      for (let dy = -r; dy <= r; dy++) {
        const yy = y + dy;
        if (yy < 0 || yy >= ny) continue;
        for (let dx = -r; dx <= r; dx++) {
          const xx = x + dx;
          if (xx < 0 || xx >= nx) continue;
          s += a[yy * nx + xx];
          c++;
        }
      }
      out[y * nx + x] = s / c;
    }
  return out;
}

/**
 * Terrain siting score in [0, 1] per cell (0 = ineligible). Pure landform: no land use,
 * no existing activity. Each factor is 1 when comfortably clear of the feature.
 */
export function terrainScore(d: CellData, p: Params, cleanSlate = false): Float32Array {
  const f = d.fields;
  const { nx, ny } = d.manifest;
  const pen = p.penalties;
  // "Far from prominences": the highest knoll within ~300 m, and the roughest ground
  // within ~200 m, not just the cell itself.
  const promNear = windowMax(f.tpi, nx, ny, 3, true);
  const roughNear = windowMean(f.slope_p90, nx, ny, 2);
  const creekR = Math.max(150, 3 * pen.stream.buffer);
  const lakeR = Math.max(150, 3 * pen.lake.buffer);
  const floodR = Math.max(100, 3 * pen.flood.buffer);
  const slopeT = pen.slope.buffer; // degrees
  const promT = pen.hilltop.buffer; // meters
  const out = new Float32Array(d.n);
  for (let i = 0; i < d.n; i++) {
    if (f.city[i] < 0.9 || f.water[i] > 0.3) continue;
    // On today's map a center must sit on public land reachable by the street network;
    // on a clean slate there are no parks or streets yet, only the land.
    if (!cleanSlate) {
      if (f.open[i] > 0.3) continue;
      if (d.walk && d.walk.cellNode[i] < 0) continue;
      if (f.snap && f.snap[i] > 200) continue;
    }
    if (f.flood_fw[i] + f.flood_100[i] > 0.05) continue;
    if (p.blueLine.enabled && f.elev[i] > p.blueLine.elevation) continue;
    const creek = smooth(0, creekR, f.d_stream_min[i]);
    const lake = smooth(0, lakeR, f.d_lake_min[i]);
    const flood = smooth(0, floodR, f.d_flood_min[i]);
    const flat = 1 - smooth(slopeT * 0.25, slopeT * 0.7, Math.max(f.slope[i] * 1.5, roughNear[i]));
    const level = 1 - smooth(promT * 0.4, promT, promNear[i]);
    out[i] = Math.pow(creek * lake * flood * flat * level, 1 / 3);
  }
  // Overlay (#127): centers and growth seeds stay out of the blue-green network.
  if (p.water?.on) {
    const wn = waterNetwork(d, p.water, cleanSlate ? 'clean' : 'repair');
    for (let i = 0; i < d.n; i++) if (out[i] > 0) out[i] = waterSite(wn, i, out[i]);
  }
  return out;
}

/** Activity near each cell (POIs within ~300 m), normalized to [0, 1]. */
export function activityScore(d: CellData): Float32Array {
  const { nx, ny } = d.manifest;
  const s = windowMean(d.fields.poi, nx, ny, 3);
  let max = 1e-6;
  for (let i = 0; i < s.length; i++) max = Math.max(max, s[i]);
  for (let i = 0; i < s.length; i++) s[i] = Math.sqrt(s[i] / max);
  return s;
}

export interface SiteChoice {
  cell: number;
  tier: CenterTier;
  score: number;
}

/** Greedy spaced selection over per-cell scores. An `excluded` cell (one the user dropped) is picked at its turn and then left out, so the
 *  other sites stay as they were. `fixed` sites (issue #162: centers placed by hand) are kept apart from like the others, take no tier from
 *  the list and are not returned; an excluded cell may sit beside one, since a center that is moved leaves its old cell excluded. */
export function pickSites(
  d: CellData, score: Float32Array, tiers: CenterTier[], excluded: Set<number>, fixed: SiteChoice[] = [],
): SiteChoice[] {
  const { nx, cellSize } = d.manifest;
  const order: number[] = [];
  for (let i = 0; i < score.length; i++) if (score[i] > 0.05) order.push(i);
  order.sort((a, b) => score[b] - score[a]);
  const chosen: SiteChoice[] = [...fixed];
  for (const tier of tiers) {
    const min = SPACING[tier];
    const pick = order.find((i) => chosen.every((c, k) => {
      if (k < fixed.length && excluded.has(i)) return true;
      const dx = ((i % nx) - (c.cell % nx)) * cellSize;
      const dy = (Math.floor(i / nx) - Math.floor(c.cell / nx)) * cellSize;
      return dx * dx + dy * dy >= min * min;
    }));
    if (pick === undefined) continue; // no room at this tier's spacing; a smaller center may still fit
    chosen.push({ cell: pick, tier, score: score[pick] });
  }
  return chosen.slice(fixed.length).filter((c) => !excluded.has(c.cell));
}

export function sitingScore(d: CellData, p: Params, mode: CenterSiting): Float32Array {
  const t = terrainScore(d, p);
  if (mode === 'blend') {
    const a = activityScore(d);
    for (let i = 0; i < t.length; i++) t[i] = t[i] * (0.25 + 0.75 * a[i]);
  }
  // Experiment (#160): favor cells near today's frequent stops, more where frequent lines meet. Nothing changes with the option off.
  const scaf = scaffoldUse(d, p);
  if (scaf && scaf.siting > 0) {
    const near = sitingFactor(frequentSiting(d, scaf.src), scaf.siting);
    for (let i = 0; i < t.length; i++) if (t[i] > 0) t[i] *= near(i);
  }
  return t;
}
