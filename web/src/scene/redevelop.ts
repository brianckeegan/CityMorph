/**
 * Which blocks the zoomed-in view builds on, and in which form (issue #119). Pure, no WebGL.
 * It is a drawing choice and nothing more: the model's per-cell floor area, homes and jobs never
 * read it. The "concentrate new building" setting moves the drawing from every eligible block
 * (0, today's look) toward the fewest blocks that can hold the floor area (1), inside one
 * neighborhood, so new buildings stay close to where the model put them. What a neighborhood's blocks cannot hold
 * then moves to the blocks around it (placement.ts).
 */
import { blockCapacityFar, nativeForm, type NativeForm, type Use } from './landUse';
import { clamp01 } from '../sim/math';

/** Side of a neighborhood, in grid cells: this setting moves floor area between blocks only inside one. */
export const DISTRICT_CELLS = 3;
/** A concentrated liner block holds at most this many times its own stories. */
export const MAX_STORIES_SCALE = 1.6;

export interface Site {
  /** The block's id (a stable index). */
  id: number;
  /** Neighborhood key (cells grouped DISTRICT_CELLS square). */
  district: number;
  /** Block area (m2). */
  area: number;
  use: Use;
  /** The form its new buildings take when it is not redeveloped; the use's own where absent. */
  form?: NativeForm;
  /** How good a site for redevelopment: 0 (well built, tall, valuable) to 1 (surface parking, a dated shed). */
  score: number;
  /** Floor area (m2) the model puts on this block: its cell's new floor, shared among the cell's blocks by area. */
  floor: number;
  /** Share of the block's cell that is civic or institutional land (#135); absent or 0 where none. */
  civic?: number;
}

/** In a cell with at least this much civic land, large buildings stay (`SMALL_BUILDING` in drawing.ts) and the block is not rebuilt as one: one may be the school or clinic. */
export const CIVIC_KEEP = 0.05;

export interface SitePlan {
  id: number;
  /** False: the block gets no new building at this concentration. */
  kept: boolean;
  /** 'block' where the use is commercial or industrial, the land is a strip, mall or office park, or the block is redeveloped; liners otherwise. */
  form: NativeForm;
  /** The block is redeveloped: one large building, whatever the use's own form. */
  redevelop: boolean;
  /** Floor area (m2) the block now holds: its own plus a share of the dropped blocks'. */
  target: number;
  /** Liner stories multiplier for the extra floor (1 at no concentration). */
  scale: number;
}


/**
 * Redevelopment suitability of a block from what stands on it: surface parking and a thin
 * footprint (the manual's lots to line), single-story or dated buildings, and strip, office-park
 * or industrial land. `coverage` is the footprint share of the block, `height` the mean existing
 * building height (m), `parking` the cell's parking share, `nonResidential` 1 for commercial,
 * campus or industrial domains.
 */
export function siteScore(parking: number, coverage: number, height: number, nonResidential: number, parkingReform = 0): number {
  const sparse = 1 - clamp01(coverage / 0.5);
  const low = height <= 6 ? 1 : clamp01(1 - (height - 6) / 10);
  // Parking reform (#130) weighs parking up by the same 50% at full strength that the model's suitability does.
  return clamp01(0.35 * (1 + 0.5 * parkingReform) * clamp01(parking * 2) + 0.25 * sparse + 0.2 * low + 0.2 * nonResidential);
}


/**
 * Choose, per neighborhood, which blocks are built and how. `concentration` 0 keeps every site
 * (each as its native form); 1 keeps the fewest, best sites that can hold the
 * neighborhood's floor area at the block forms' lower floor-area ratios, each redeveloped as a
 * block building. In between it keeps proportionally fewer, and redevelops
 * that share of the kept blocks, best sites first. Floor area stays inside the neighborhood.
 */
export function planSites(sites: Site[], concentration: number): SitePlan[] {
  const c = clamp01(concentration);
  const plans = new Map<number, SitePlan>();
  const byDistrict = new Map<number, Site[]>();
  for (const s of sites) {
    const l = byDistrict.get(s.district);
    if (l) l.push(s); else byDistrict.set(s.district, [s]);
  }
  for (const list of byDistrict.values()) {
    const ranked = list.slice().sort((a, b) => b.score - a.score || a.id - b.id);
    const n = ranked.length;
    const cap = (s: Site) => s.area * blockCapacityFar(s.use);
    const total = ranked.reduce((t, s) => t + s.floor, 0);
    // The fewest sites, best first, whose block-form capacity holds the neighborhood's floor area.
    let kMin = n, held = 0;
    for (let k = 0; k < n; k++) {
      held += cap(ranked[k]);
      if (held >= total) { kMin = k + 1; break; }
    }
    const keep = Math.max(kMin, Math.min(n, Math.round(n + (kMin - n) * c)));
    const redevelop = Math.round(c * keep);
    let keptFloor = 0, keptCap = 0;
    for (let k = 0; k < keep; k++) { keptFloor += ranked[k].floor; keptCap += cap(ranked[k]); }
    const extra = total - keptFloor;
    ranked.forEach((s, k) => {
      const kept = k < keep;
      const redeveloped = kept && k < redevelop && !((s.civic ?? 0) >= CIVIC_KEEP);
      const target = kept ? s.floor + (keptCap > 0 ? (extra * cap(s)) / keptCap : 0) : 0;
      plans.set(s.id, {
        id: s.id, kept, redevelop: redeveloped, form: redeveloped ? 'block' : s.form ?? nativeForm(s.use), target,
        scale: kept && s.floor > 0 ? Math.min(MAX_STORIES_SCALE, Math.max(1, target / s.floor)) : 1,
      });
    });
  }
  return sites.map((s) => plans.get(s.id)!);
}
