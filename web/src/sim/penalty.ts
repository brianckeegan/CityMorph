/** Step 2: the development penalty and the view height cap. */

import { type CellData, type Params } from '../types';
import { exposureMaps, quasiExposure, withinShare } from './hazards';
import { clamp01, smooth } from './math';
import { waterKeep, waterNetwork } from './overlays/water';
import { FLOOR_H } from './standards';

/** The most stories a view corridor with height limit `cap` (m) allows, at the view protection's weight; 99 where there is none. */
export const viewStoriesOf = (cap: number, weight: number): number =>
  weight > 0 && cap < 900 ? Math.max(0, Math.floor(cap / FLOOR_H) + Math.round((1 - weight) * 8)) : 99;

/**
 * Combined development penalty in [0, 1] from hazards and landscape features. Worked out past the city limits too: no plan builds there,
 * but transit lines may cross. `zoned` gets the penalty without the 500-year floodplain, which lowers how much a cell holds but not its zone.
 */
export function penalties(d: CellData, p: Params, out: Float32Array, viewStories: Float32Array, zoned?: Float32Array): void {
  const f = d.fields;
  const s = p.profile.terrainSensitivity;
  const { flood, stream, lake, slope, hilltop, views, fire, nuisance, quasi } = p.penalties;
  const ex = exposureMaps(d, p);
  const mit = d.mitigation;
  const qx = quasiExposure(d, p);
  // Overlay (#127), Step 2b: the blue-green network. "Into hazard zones" (#121) relaxes its flow-path term in a repair.
  const wn = p.water?.on ? waterNetwork(d, p.water, p.plan) : null;
  const flowRelax = p.plan === 'repair' ? 1 - clamp01(p.hazardInto ?? 0) : 1;
  for (let i = 0; i < d.n; i++) {
    const major = f.flood_fw[i] + f.flood_100[i] + 0.6 * withinShare(flood.buffer, f.d_flood_min[i], f.d_flood_max[i]) * (1 - f.flood_fw[i] - f.flood_100[i]);
    const fw = clamp01(flood.weight * s);
    const st = withinShare(stream.buffer, f.d_stream_min[i], f.d_stream_max[i]);
    const lk = withinShare(lake.buffer, f.d_lake_min[i], f.d_lake_max[i]);
    const sl = 0.5 * smooth(slope.buffer * 0.8, slope.buffer * 1.2, f.slope[i]) +
      0.5 * smooth(slope.buffer * 0.9, slope.buffer * 1.3, f.slope_p90[i]);
    const hl = smooth(hilltop.buffer, hilltop.buffer * 2, f.tpi[i]);
    let keep = 1;
    // Mitigated land is still residual risk: a Step 2-style weight keeps development off it in part.
    if (mit) keep *= 1 - clamp01(p.mitigation.penalty * s) * mit.residual[i];
    keep *= 1 - clamp01(stream.weight * s) * st;
    keep *= 1 - clamp01(lake.weight * s) * lk;
    keep *= 1 - clamp01(slope.weight * s) * sl;
    keep *= 1 - clamp01(hilltop.weight * s) * hl;
    keep *= 1 - clamp01(fire.weight * s) * ex.fireBuffered[i];
    keep *= 1 - clamp01(nuisance.weight * s) * ex.nuisance[i];
    // Hospitals and emergency stations: a softer nuisance. Weight only; no ban, no retreat.
    keep *= 1 - clamp01(quasi.weight * s) * qx[i];
    const finish = (fl: number) => {
      if (p.blueLine.enabled && f.elev[i] > p.blueLine.elevation) return 1;
      const k = keep * (1 - fw * clamp01(fl));
      return 1 - (wn ? waterKeep(wn, i, k, s, flowRelax) : k);
    };
    out[i] = finish(major + 0.45 * f.flood_500[i]);
    if (zoned) zoned[i] = f.flood_500[i] > 0 ? finish(major) : out[i];
    // View corridors cap height rather than reduce land; weight 1 = strict.
    const cap = f.view_cap[i];
    // Strict (weight 1): no new floor may rise into a sightline, even one story.
    viewStories[i] = viewStoriesOf(cap, views.weight);
  }
}
