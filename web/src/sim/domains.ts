/** Step 1: the repair domain of each cell. */

import { type CellData, Domain, type Params } from '../types';
import { isCivic } from './civic';
import { isCityCell } from './today';
import { clamp01 } from './math';
import { UNBUILT } from './standards';

export function classifyDomains(d: CellData, p: Params): Uint8Array {
  const f = d.fields;
  const out = new Uint8Array(d.n);
  for (let i = 0; i < d.n; i++) {
    if (!isCityCell(f.city[i])) continue;
    const blue = p.blueLine.enabled && f.elev[i] > p.blueLine.elevation;
    const floor = f.floor_res[i] + f.floor_nonres[i];
    if (f.open[i] + f.water[i] > 0.6 || (blue && floor < 500)) out[i] = Domain.Preserve;
    // Civic and institutional land (#135) is the campus-and-institutional domain. A city saved in the browser before that layer
    // existed has only the campus mask.
    else if (f.civic ? isCivic(f, i) : f.campus[i] > 0.5) out[i] = Domain.Campus;
    else if (f.lu_ind[i] > 0.4) out[i] = Domain.Industrial;
    else if (f.lu_com[i] + f.parking[i] > 0.35 || f.floor_nonres[i] > Math.max(1500, 1.5 * f.floor_res[i]))
      out[i] = Domain.Commercial;
    else if (floor < 300 && f.bldg_cov[i] < UNBUILT.vacant) out[i] = f.open[i] > 0.3 ? Domain.Preserve : Domain.Vacant;
    else if (f.int_density[i] >= 55 && f.deadend[i] < 0.2) out[i] = Domain.Walkable;
    else out[i] = Domain.SprawlResidential;
  }
  return out;
}

/** A cell's share of land that is neither street, open nor water: the lots that become open space when it empties. */
export const lotShare = (f: CellData['fields'], i: number): number => clamp01(1 - f.road[i] - f.open[i] - f.water[i]);

/** The residential share of a cell's floor area; 1 where it has none. */
const homesShare = (f: CellData['fields'], i: number): number => {
  const all = f.floor_res[i] + f.floor_nonres[i];
  return all > 0 ? f.floor_res[i] / all : 1;
};

/**
 * Share of a cell's land that becomes open space when `share` of its residents leave, by any move. The lots under homes go; the streets stay,
 * and so do workplaces with their jobs and the land under them.
 */
export const freedLand = (f: CellData['fields'], i: number, share: number): number => share * homesShare(f, i) * lotShare(f, i);
