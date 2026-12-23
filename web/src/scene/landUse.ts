/**
 * Land use and building form for the zoomed-in new buildings (issues #119 and #120). Pure rules,
 * no WebGL: which use a new building has, from the cell's repair domain, sector and zone
 * residential share, and what form each use takes. Form only: the model's homes, jobs and floor
 * area never read any of this.
 */
import { Domain, FLAG_NO_HOMES, FLAG_NUISANCE, Sector } from '../types';
import { ZONE_STANDARDS } from '../sim/standards';

export type Use = 'residential' | 'mixed' | 'commercial' | 'industrial';
/** liner: a courtyard-compatible bar along a block edge; tower: slender T6 tower; block: one or a few large buildings. */
export type Form = 'liner' | 'tower' | 'block';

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

/**
 * The use of new building in a cell. Industrial: special-district (nuisance buffer) land, or an
 * industrial domain. Commercial strips, malls, office parks and parking are commercial or office,
 * except in the urban center and core, where the fabric is mixed; campuses are commercial or
 * office. Everywhere else the zone's non-residential share decides: half or more is commercial, a
 * fifth or more is mixed use. `domain` is today's repair domain (Domain.Outside outside sprawl
 * repair, where no domain applies).
 */
export function classifyUse(domain: number, zone: number, sector: number, flags: number, resShare = ZONE_STANDARDS[Math.max(3, Math.min(6, zone))].resShare): Use {
  if (sector === Sector.SD || (flags & FLAG_NUISANCE && flags & FLAG_NO_HOMES)) return 'industrial';
  if (domain === Domain.Industrial) return 'industrial';
  if (domain === Domain.Commercial) return zone >= 5 ? 'mixed' : 'commercial';
  if (domain === Domain.Campus) return 'commercial';
  const nonRes = 1 - resShare;
  if (nonRes >= 0.5) return 'commercial';
  if (nonRes >= 0.2) return 'mixed';
  return 'residential';
}

/** The native form of a use: commercial and industrial are always large buildings; the others line the block. */
export const nativeForm = (u: Use): 'liner' | 'block' => (u === 'commercial' || u === 'industrial' ? 'block' : 'liner');

/** How a use is drawn as a block-scale building. */
export interface BlockForm {
  /** Footprint as a share of the block, at most. */
  coverage: number;
  /** Storey range (the floor target picks within it). */
  minStories: number;
  maxStories: number;
  /** Floor-to-floor height (m) of the storeys above the ground floor, and of the ground floor. */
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
  // Low wide sheds, one or two tall storeys, with yard space around them.
  industrial: { coverage: 0.5, minStories: 1, maxStories: 2, storeyH: 6, groundH: 6, maxLength: 150, gap: 14, extraSetback: 6 },
};

/** The most floor area a block takes in its block form, per m2 of block: coverage times the tallest storey count. */
export const blockCapacityFar = (u: Use): number => BLOCK_FORM[u].coverage * BLOCK_FORM[u].maxStories;

/** Building height (m) of `stories` storeys in a use's block form. */
export function formHeight(u: Use, stories: number): number {
  const f = BLOCK_FORM[u];
  return f.groundH + Math.max(0, stories - 1) * f.storeyH;
}

/** Height (m) of a liner: a mixed-use liner has a taller ground floor over ordinary storeys. */
export function linerHeight(u: Use, stories: number): number {
  return u === 'mixed' ? formHeight('mixed', stories) : stories * 3.3;
}
