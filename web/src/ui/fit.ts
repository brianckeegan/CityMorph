import type { SimResult } from '../types';
import { fmt } from './dom';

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
  if (fit.jobsShortfall > 1) missing.push(`${fmt.int(fit.jobsShortfall)} of today\u2019s jobs`);
  if (missing.length) {
    return `Even at the most the zone standards and the height limit allow, ${missing.join(' and ')} do not fit` +
      (steps.length ? ` (after the plan ${steps.join(', ')})` : '') +
      '. Raise the height limit (Step 5), ease the Step 2 protections, or lower the growth target.';
  }
  if (!steps.length) return null;
  return `To fit everyone and today\u2019s jobs, the plan ${steps.join(' and ')}.`;
}

/** Step 6 summary: residents relocated from each hazard and the open space it creates. */
export function retreatSummary(r: SimResult): string {
  if (!(r.retreatedResidents > 0)) return '';
  const parts = ([['flood', 'the floodway'], ['fire', 'wildland'], ['nuisance', 'nuisance buffers']] as const)
    .filter(([k]) => r.retreat[k] >= 0.5)
    .map(([k, where]) => `${fmt.int(r.retreat[k])} from ${where}`);
  const open = r.retreat.openHa >= 0.5 ? `; ${fmt.int(r.retreat.openHa)} ha become open space` : '';
  return `${fmt.int(r.retreatedResidents)} residents relocated to the centers (${parts.join(', ')})${open}.`;
}
