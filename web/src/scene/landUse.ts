/**
 * Land use and building form for the zoomed-in new buildings (issues #119 and #120). Pure rules,
 * no WebGL: which use a new building has, from the mix of homes and workplaces the plan puts
 * there, and what form each use takes. Form only: the model's homes, jobs and floor
 * area never read any of this.
 */
import { Domain, FLAG_NO_HOMES, FLAG_NUISANCE, Sector } from '../types';
import { FLOOR_H } from '../sim/standards';

export type Use = 'residential' | 'mixed' | 'commercial' | 'industrial';
/** liner: a courtyard-compatible bar along a block edge; tower: slender T6 tower; block: one or a few large buildings. */
export type Form = 'liner' | 'tower' | 'block';
/** The form a whole block is built in: liners (with a tower where one fits), or one large building or a few. */
export type NativeForm = Exclude<Form, 'tower'>;

export const USES: Use[] = ['residential', 'mixed', 'commercial', 'industrial'];
export const USE_LABELS: Record<Use, string> = {
  residential: 'Residential', mixed: 'Mixed use', commercial: 'Commercial / office', industrial: 'Industrial',
};

/** Index of each use in per-instance attributes and shade tables. */
export const USE_INDEX: Record<Use, number> = { residential: 0, mixed: 1, commercial: 2, industrial: 3 };

/**
 * Lightness of the new-building green by use, as multipliers on the tint (1 = the plain green).
 * The uses differ in lightness and not in hue, so they stay apart under every color-vision type.
 */
export const USE_SHADE: Record<Use, number> = { residential: 1, mixed: 1.38, commercial: 0.74, industrial: 0.5 };

/** Share of workplaces in the new floor area from which a building is drawn as mixed use, and as commercial. */
export const MIXED_FROM = 0.2;
export const WORK_FROM = 0.5;

/**
 * The use of new building, from the share of homes in the floor area the plan puts there: homes, mixed use where a fifth or more is
 * workplaces, and commercial or office where half or more is. Workplaces on industrial land or in a special district (a nuisance
 * buffer) are industrial. `domain` is today's repair domain (Domain.Vacant or Outside in a new city).
 */
export function classifyUse(homeShare: number, domain: number, sector: number, flags: number): Use {
  const work = 1 - homeShare + 1e-6; // a share worked out from floor areas can miss a round number by a hair
  if (work < MIXED_FROM) return 'residential';
  if (work < WORK_FROM) return 'mixed';
  return domain === Domain.Industrial || sector === Sector.SD || (flags & FLAG_NUISANCE && flags & FLAG_NO_HOMES) ? 'industrial' : 'commercial';
}

/** The native form of a use: commercial and industrial are always large buildings; the others line the block. */
export const nativeForm = (u: Use): NativeForm => (u === 'commercial' || u === 'industrial' ? 'block' : 'liner');

/** How a use is drawn as a block-scale building. */
export interface BlockForm {
  /** Footprint as a share of the block, at most. */
  coverage: number;
  /** Range of stories (the floor target picks within it). */
  minStories: number;
  maxStories: number;
  /** Floor-to-floor height (m) of the stories above the ground floor, and of the ground floor. */
  storeyH: number;
  groundH: number;
  /** Longest single building (m); a longer footprint splits into a few with a fire gap. */
  maxLength: number;
  gap: number;
  /** Setback from the curb beyond the transect's own (m); commercial buildings leave a parking yard, industrial a yard. */
  extraSetback: number;
}

export const BLOCK_FORM: Record<Use, BlockForm> = {
  // Mid-rise block building or podium: a lower floor-area ratio than stacking liners.
  residential: { coverage: 0.36, minStories: 3, maxStories: 5, storeyH: 3.3, groundH: 3.3, maxLength: 90, gap: 12, extraSetback: 0 },
  mixed: { coverage: 0.36, minStories: 3, maxStories: 5, storeyH: 3.3, groundH: 5.4, maxLength: 90, gap: 12, extraSetback: 0 },
  // Office, flex and retail: two to four stories, parking set behind.
  commercial: { coverage: 0.35, minStories: 2, maxStories: 4, storeyH: 3.6, groundH: 4.5, maxLength: 120, gap: 12, extraSetback: 3 },
  // Low wide sheds, one or two tall stories, with yard space around them.
  industrial: { coverage: 0.5, minStories: 1, maxStories: 2, storeyH: 6, groundH: 6, maxLength: 150, gap: 14, extraSetback: 6 },
};

/** The most floor area a block takes in its block form, per m2 of block: coverage times the most stories. */
export const blockCapacityFar = (u: Use): number => BLOCK_FORM[u].coverage * BLOCK_FORM[u].maxStories;

/** Building height (m) of `stories` stories in a use's block form. */
export function formHeight(u: Use, stories: number): number {
  const f = BLOCK_FORM[u];
  return f.groundH + Math.max(0, stories - 1) * f.storeyH;
}

/** Height (m) of a liner: a mixed-use liner has a taller ground floor over ordinary stories. */
export function linerHeight(u: Use, stories: number): number {
  return u === 'mixed' ? formHeight('mixed', stories) : stories * FLOOR_H;
}

/** Height (m) of a building of any form. */
export const heightOf = (u: Use, form: Form, stories: number): number => (form === 'block' ? formHeight(u, stories) : linerHeight(u, stories));

/** The most stories of a building that stays under `limit` meters, up to `most`; 0 where not even one fits. */
export function storiesUnder(u: Use, form: Form, most: number, limit: number): number {
  if (limit === Infinity) return most;
  if (limit < FLOOR_H) return 0;
  let st = Math.max(1, Math.min(most, Math.floor(limit / FLOOR_H)));
  while (st > 1 && heightOf(u, form, st) > limit) st--;
  return st;
}
