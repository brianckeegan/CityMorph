import type { CellData, Params, SimResult } from '../types';
import { runSimulation } from './model';

/** The share of residents the comparison assumes retreat moves when Step 6 has flood retreat off. */
export const COMPARE_RETREAT_SHARE = 0.5;

export type CompareColumn = 'retreat' | 'measure' | 'both';

/** One column of the retreat versus mitigation table: what that option does about flooding. */
export interface CompareFigures {
  /** Residents moved off 100-year land by mitigation, net of those fill newly exposes. */
  protectedNet: number;
  /** Residents who relocate by flood retreat. */
  relocated: number;
  /** Land given up (ha): retreated land turned to open space, plus detention basins. */
  landHa: number;
  /** Mitigation cost index (points); retreat has no cost model, so null for retreat alone. */
  cost: number | null;
  /** Residents on land mitigation took out of the mapped floodplain: residual risk, not safety. */
  residual: number;
  /** Residents still in the 100-year floodplain under the plan. */
  stillExposed: number;
}

export interface FloodComparison {
  measure: Params['mitigation']['measure'];
  reduction: number;
  /** The share of residents retreat moves, and whether it was assumed because Step 6 has flood retreat off. */
  share: number;
  shareAssumed: boolean;
  columns: Record<CompareColumn, CompareFigures>;
}

/** Flood retreat only (wildfire and nuisance retreat off), so the three columns differ in flooding alone. */
const floodOnly = (p: Params, share: number, reduction: number): Params => ({
  ...p,
  hazardInto: 0, // drawing people onto hazard land switches retreat off
  retreat: { flood: share, fire: 0, nuisance: 0 },
  mitigation: { ...p.mitigation, reduction },
});

function figures(r: SimResult, mitigating: boolean, retreating: boolean): CompareFigures {
  const m = r.proposed;
  return {
    protectedNet: mitigating ? m.mitigatedProtected - m.fillExposedResidents : 0,
    relocated: retreating ? r.retreat.flood : 0,
    landHa: (retreating ? r.retreat.openHa : 0) + (mitigating ? m.detentionHa : 0),
    cost: mitigating ? m.mitigationCost : null,
    residual: mitigating ? m.mitigatedResidents : 0,
    stillExposed: m.floodResidents,
  };
}

/**
 * Retreat alone, the chosen measure alone, and both, at the current reduction and retreat share
 * (50% of residents when Step 6 has flood retreat off). The main run is reused for the combined
 * column when only flooding is set to retreat; otherwise three extra runs, which the worker does
 * after posting the main result, yielding between them (`proceed`) so a newer request can take over.
 * Null while mitigation is off, in a growth plan, or when it gave way.
 */
export async function floodComparison(
  d: CellData, p: Params, main: SimResult, proceed: () => Promise<boolean> = async () => true,
): Promise<FloodComparison | null> {
  const reduction = p.mitigation.reduction;
  // Growth lays out a new city and never reads the retreat shares: there is nothing to compare.
  if (!(reduction > 0) || p.plan === 'growth') return null;
  const assumed = !(p.retreat.flood > 0);
  const share = assumed ? COMPARE_RETREAT_SHARE : p.retreat.flood;
  const sameAsMain = !assumed && p.retreat.fire === 0 && p.retreat.nuisance === 0;
  const runs: [CompareColumn, () => SimResult][] = [
    ['retreat', () => runSimulation(d, floodOnly(p, share, 0))],
    ['measure', () => runSimulation(d, floodOnly(p, 0, reduction))],
    ['both', () => (sameAsMain ? main : runSimulation(d, floodOnly(p, share, reduction)))],
  ];
  const columns = {} as Record<CompareColumn, CompareFigures>;
  for (const [k, run] of runs) {
    if (!(await proceed())) return null; // a newer request arrived: give way
    columns[k] = figures(run(), k !== 'retreat', k !== 'measure');
  }
  return { measure: p.mitigation.measure, reduction, share, shareAssumed: assumed, columns };
}
