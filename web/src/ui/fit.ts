import type { SimResult } from '../types';
import { fmt } from './dom';

/** A new city too small for the people who live here today. Exclusions (wildfire, nuisance buffers, floodway) can close nearly all the land. */
const displacedNote = (x: { displaced: number; todayResidents: number }): string => (x.displaced > 1
  ? ` The exclusions leave almost no room: only ${fmt.int(x.todayResidents - x.displaced)} of today\u2019s ${fmt.int(x.todayResidents)} residents fit, so per-resident figures are not comparable with today\u2019s. Ease the wildfire and nuisance exposure settings or the Step 2 protections.`
  : '');

/**
 * Clean slate: what it took to fit everyone and today's jobs, in a sentence, or null when the first plan
 * fit. When even the most intensive plan falls short, says what binds and what to change.
 */
export function cleanFitNote(r: SimResult): string | null {
  const fit = r.cleanFit;
  if (r.plan !== 'clean' || !fit) return null;
  const { hi, lo } = fit.intensity;
  const steps: string[] = [];
  if (fit.infillCenters > 0)
    steps.push(`added ${fit.infillCenters} infill neighborhood${fit.infillCenters > 1 ? 's' : ''} on land the half-mile lattice missed`);
  if (hi > 1) steps.push(`built centers and transit corridors at ${hi.toFixed(2).replace(/\.?0+$/, '')}\u00d7 planned intensity`);
  if (lo > 1) steps.push(`built the suburban edge at ${lo.toFixed(2).replace(/\.?0+$/, '')}\u00d7`);
  const missing: string[] = [];
  if (r.shortfall > 1) missing.push(`${fmt.int(r.shortfall)} residents`);
  if (fit.jobsShortfall > 1) missing.push(`${fmt.int(fit.jobsShortfall)} of the planned jobs`);
  if (missing.length) {
    return `Even at the most the zone standards and the height limit allow, ${missing.join(' and ')} do not fit` +
      (steps.length ? ` (after the plan ${steps.join(', ')})` : '') +
      '. Raise the height limit (Step 5), ease the Step 2 protections, or lower the growth target.' + displacedNote(fit);
  }
  const extras: string[] = [];
  if (fit.withheldHa >= 0.5 || fit.bufferHa >= 0.5) {
    const parts: string[] = [];
    if (fit.withheldHa >= 0.5) parts.push(`${fmt.area(fit.withheldHa)} of floodplain, wildfire land and kept airports and seaports unbuilt`);
    if (fit.bufferHa >= 0.5) parts.push(`${fmt.area(fit.bufferHa)} of nuisance buffer for jobs only`);
    extras.push(`Homes stay off exposed land: the plan leaves ${parts.join(' and ')}.`);
  }
  if (fit.jobsPerHomeTarget != null) extras.push(`Jobs are planned for ${fmt.int(fit.jobsTarget)} (${fit.jobsPerHomeTarget.toFixed(1)} per home) instead of today\u2019s.`);
  const fitted = steps.length ? `To fit everyone and today\u2019s jobs, the plan ${steps.join(' and ')}.` : '';
  return [fitted, ...extras].filter(Boolean).join(' ') || null;
}

/** Growth: how the city grew, and what it took to fit everyone. */
export function growthFitNote(r: SimResult): string | null {
  const g = r.growth;
  if (r.plan !== 'growth' || !g) return null;
  const n = r.centers.length;
  const towns = `${n} ${n > 1 ? 'centers' : 'center'}`;
  const head = {
    aggregation: `Grew from ${n} seed${n > 1 ? 's' : ''} by directed aggregation`,
    gravity: `Grew from ${n} seed${n > 1 ? 's' : ''} by gravity and springs`,
    annealing: `Settled into ${towns} by annealing`,
  }[g.model];
  // Growth that has to stay connected reaches across parks and creeks.
  const spans = g.cells - g.builtHa;
  const span = g.model === 'aggregation' && spans > 1 ? `, spanning ${fmt.area(spans)} of greenways and gaps` : '';
  const pieces = g.clusters > 1 ? ` in ${fmt.int(g.clusters)} pieces, the largest holding ${fmt.pct(g.largestShare)} of it,` : '';
  const parts = [`${head} across ${fmt.area(g.builtHa)}${span}${pieces} (fractal dimension ${g.fractalDim.toFixed(2)})`.replace(',, (', ', (').replace(', (', ' (')];
  if (g.ensemble) parts.push(`averaged over ${g.ensemble.runs} runs (the map and the transit network are the median run)`);
  const { hi, lo } = g.intensity;
  if (hi > 1) parts.push(`centers at ${hi.toFixed(2).replace(/\.?0+$/, '')}\u00d7 planned intensity`);
  if (lo > 1) parts.push(`the edge at ${lo.toFixed(2).replace(/\.?0+$/, '')}\u00d7`);
  const missing: string[] = [];
  if (r.shortfall > 1) missing.push(`${fmt.int(r.shortfall)} residents`);
  if (g.jobsShortfall > 1) missing.push(`${fmt.int(g.jobsShortfall)} of today\u2019s jobs`);
  const tail = missing.length
    ? `. The city ran out of land: ${missing.join(' and ')} do not fit. Raise the height limit (Step 5), ease the Step 2 protections, or lower the growth target.`
    : '.';
  return parts.join('; ') + tail + displacedNote(g);
}

/** Rounds a count of residents for a sentence: 12,345 reads "about 12,000". */
const about = (v: number) => fmt.int(v < 10_000 ? Math.round(v / 100) * 100 : Math.round(v / 1000) * 1000);

/** Sprawl repair that ran out of room: how far short, which limits hold back the most, and what to change. */
export function repairFitNote(r: SimResult): string | null {
  if (r.plan !== 'repair' || !(r.shortfall > 1)) return null;
  const head = `Placed ${fmt.int(r.placedResidents)}; capacity ran out ${fmt.int(r.shortfall)} short.`;
  const lim = r.limits ?? { height: 0, protections: 0, views: 0, intensity: 0 };
  const named = ([['protections', 'the Step 2 protections', 'them'], ['height', 'the height limit', 'it'],
    ['views', 'view-corridor caps', 'them'], ['intensity', 'intensity', 'it at its top']] as const)
    .map(([k, label, without]) => ({ label, without, v: lim[k] }))
    .filter((x) => x.v >= 500)
    .sort((a, b) => b.v - a.v);
  const top = named.slice(0, 2).map((x) =>
    x.label === 'intensity' ? `intensity (about ${about(x.v)} more with ${x.without})` : `${x.label} (about ${about(x.v)} more without ${x.without})`);
  // Each limit is measured alone, so their sum only bounds what lifting them all would free.
  const gap = r.shortfall - named.reduce((s, x) => s + x.v, 0);
  const binds = top.length ? ` Most room is held back by ${top.join(' and ')}.` : '';
  const land = gap > 500
    ? ` Even lifting every limit leaves about ${about(gap)} short: the land zoned for building is full. Add centers (Step 3) or lower the growth target.`
    : ' Raise the height limit or intensity (Step 5), add centers (Step 3), ease Step 2, or lower the growth target.';
  return `${head}${binds}${land}`;
}

/** The plan's fit note: how a clean slate or grown city fit everyone, or why a plan fell short; null when
 *  it simply fit. */
export function planFitNote(r: SimResult): string | null {
  return cleanFitNote(r) ?? growthFitNote(r) ?? repairFitNote(r);
}

/** The two moves of existing residents, told apart: "N move out of hazard zones, M move from outlying areas" (null when no one moves). */
export const sliderConsolidated = (r: SimResult): number =>
  (r.consolidatedResidents ?? 0) - (r.rightsize?.mode === 'consolidate' ? r.rightsize.moved : 0);

export function movesNote(r: SimResult): string | null {
  if (r.plan !== 'repair') return null;
  const hazard = r.retreatedResidents >= 0.5 ? `${fmt.int(r.retreatedResidents)} move out of hazard zones` : '';
  const outlying = sliderConsolidated(r) >= 0.5 ? `${fmt.int(sliderConsolidated(r))} move from outlying areas` : '';
  const both = [hazard, outlying].filter(Boolean).join(', ');
  if (!both) return null;
  const fits = r.movedToCenters ?? 0, all = r.retreatedResidents + sliderConsolidated(r);
  return `${both.replace(/^./, (c) => c.toUpperCase())}${fits >= all - 0.5 ? ', into the centers.' : `. The centers have room for ${fmt.int(fits)} of them; the rest go wherever homes fit.`}${
    !r.rightsize && r.consolidatedOpenHa >= 0.5 ? ` ${fmt.area(r.consolidatedOpenHa)} of the outlying land they leave become open space.` : ''}`;
}

/** Where a falling population leaves from, for the notes: "N hectares vacated, exposed and least central land first". */
export function declineWhere(r: SimResult): string {
  let cells = 0;
  const pop = r.declinedPop;
  if (pop) for (let i = 0; i < pop.length; i++) if (pop[i] >= 0.5) cells++;
  return `${fmt.area(cells)} vacated, ${r.rightsize?.mode === 'decline' ? 'most distressed land first (right-sizing)' : 'exposed and least central land first'}`;
}

/** "flood, wildfire and nuisance zones", naming the hazards that took anyone (and how many each). */
export function intoHazardZones(h: NonNullable<SimResult['intoHazard']>): string {
  const parts = ([['flood', 'flood'], ['fire', 'wildfire'], ['nuisance', 'nuisance']] as const)
    .filter(([k]) => h[k] >= 0.5)
    .map(([k, name]) => `${name} (${fmt.int(h[k])})`);
  return `${parts.join(', ').replace(/, ([^,]*)$/, ' and $1')} zones`;
}

/**
 * What the provocation sliders did (issue #121), in a sentence each; null when none is on. These are the
 * opposite of what the manual recommends, so the notes name them as provocations.
 */
export function provocationNote(r: SimResult): string | null {
  if (r.plan !== 'repair') return null;
  const out: string[] = [];
  if ((r.declinedResidents ?? 0) >= 0.5) out.push(`Population falls by ${fmt.int(r.declinedResidents!)} (a provocation): ${declineWhere(r)}.`);
  if ((r.dispersedResidents ?? 0) >= 0.5) {
    const short = r.dispersedResidents! - (r.dispersedPlaced ?? 0);
    out.push(`${fmt.int(r.dispersedResidents!)} residents moved out of the centers to the edge (a provocation)${short >= 0.5 ? `; ${fmt.int(short)} did not fit` : ''}.`);
  }
  if ((r.intoHazard?.total ?? 0) >= 0.5) out.push(`${fmt.int(r.intoHazard!.total)} residents moved into ${intoHazardZones(r.intoHazard!)} (a provocation).`);
  return out.length ? out.join(' ') : null;
}

/** Step 6 summary: residents relocated from each hazard and the open space it creates. */
export function retreatSummary(r: SimResult): string {
  if (!(r.retreatedResidents > 0)) return '';
  const parts = ([['flood', 'flood land'], ['fire', 'wildfire land'], ['nuisance', 'nuisance buffers']] as const)
    .filter(([k]) => r.retreat[k] >= 0.5)
    .map(([k, where]) => `${fmt.int(r.retreat[k])} from ${where}`);
  const open = r.retreat.openHa >= 0.5 ? `; ${fmt.area(r.retreat.openHa)} become open space` : '';
  return `${fmt.int(r.retreatedResidents)} residents relocated (${parts.join(', ')})${open}.`;
}

/** Metrics panel line: residents retreated, with the total for each hazard that moved anyone. */
export function retreatedLine(r: SimResult): string {
  if (r.plan !== 'repair') return 'Retreated: not applicable. This plan builds on land that avoids the hazards.';
  const consolidated = (sliderConsolidated(r) >= 0.5 ? ` Consolidated: ${fmt.int(sliderConsolidated(r))} residents from outlying areas.` : '')
    + (provocationNote(r) ? ` ${provocationNote(r)}` : '');
  if (!(r.retreatedResidents > 0)) return `Retreated: no one. Turn on a hazard in Step 6 to move residents out of harm\u2019s way.${consolidated}`;
  const parts = ([['flood', 'flood'], ['fire', 'wildfire'], ['nuisance', 'nuisance & noise']] as const)
    .filter(([k]) => r.retreat[k] >= 0.5)
    .map(([k, name]) => `${name} ${fmt.int(r.retreat[k])}`);
  return `Retreated: ${fmt.int(r.retreatedResidents)} residents (${parts.join(', ')}).${consolidated}`;
}

/**
 * What the right-sizing overlay did (issue #128), in a sentence or two; null when it is off. Who moved and where
 * they went, the land freed and its use, and the streets and services that could be decommissioned.
 */
export function rightsizeNote(r: SimResult): string | null {
  const x = r.rightsize;
  if (!x) return null;
  const tiers = `${fmt.area(x.cells.transform)} transform, ${fmt.area(x.cells.reinvent)} reinvent, ${fmt.area(x.cells.stabilize)} stabilize`;
  const who = x.mode === 'decline'
    ? `${fmt.int(x.removed)} residents leave, most distressed land first.`
    : x.moved >= 0.5
    ? `${fmt.int(x.moved)} residents move from the transform tier into ${fmt.int(x.destCells)} stabilize-tier cells.${x.stuck >= 0.5 ? ` There is no room there for ${fmt.int(x.stuck)} more, who stay.` : ''}`
    : x.stuck >= 0.5
    ? `no one moves: the stabilize tier has no room for the ${fmt.int(x.stuck)} residents of the transform tier, so they stay.`
    : 'no one has to move.';
  const uses = ([['green', 'green space'], ['water', 'stormwater'], ['productive', 'productive landscape']] as const)
    .filter(([k]) => x.freedHa[k] >= 0.05)
    .map(([k, name]) => `${fmt.area(x.freedHa[k])} ${name}`);
  const freed = x.freedHa.total >= 0.05 ? ` ${fmt.area(x.freedHa.total)} freed (${uses.join(', ')}).` : '';
  const streets = x.emptiedCells > 0 ? ` ${fmt.dist(x.streetKm)} of street and ${fmt.area(x.serviceHa)} of service area could be decommissioned.` : '';
  return `Right-sizing (${tiers}): ${who}${freed}${streets}`;
}

/**
 * What the relocation provocation did (issue #154), in a sentence; null when no facility is relocated. The land freed,
 * the residents no longer exposed, the jobs at the sites, and whether the usual center scoring put a center there.
 */
export function relocationNote(r: SimResult): string | null {
  const x = r.relocated;
  if (!x) return null;
  const center = x.centersOnFreed > 0 ? `${fmt.int(x.centersOnFreed)} center${x.centersOnFreed === 1 ? '' : 's'} landed on it` : 'no center landed on it';
  return `${fmt.area(x.footprintHa + x.bufferHa)} freed (${fmt.area(x.footprintHa)} of it the facilities themselves), ${fmt.int(x.residentsFreed)} residents no longer exposed, ${fmt.int(x.jobs)} jobs at the sites; ${center}. The facilities would have to go somewhere else in the region.`;
}
