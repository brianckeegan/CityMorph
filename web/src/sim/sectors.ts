/** Step 7: the sector map. */

import {
  type CellData, Domain, FLAG_FIRE, FLAG_FLOOD, FLAG_NUISANCE, FLAG_VIEW_PARK, type Params, Sector, Zone,
} from '../types';
import { isCivic } from './civic';
import { isSchoolGround } from './hazards';
import { PENALTY_LIMITS, RESERVED_WHEN_LEAVING, UNBUILT } from './standards';

/** What differs between a plan that works on today's city and one laid out on bare land. */
export interface SectorPlan {
  domain: Uint8Array; zone: Uint8Array; newFloor: Float32Array;
  /** Close to a core or town center: inside its T5 ring. */
  nearMain: (i: number) => boolean;
  /** Repair only: today's fabric decides what is reused and what waits. */
  repair?: { penalty: Float32Array; flags: Uint8Array; /** Share of a cell's residents who leave. */ leaving: (i: number) => number };
  /** Blocks that take jobs but no homes, and airports and seaports that stay (clean slate). */
  noHomes?: Uint8Array;
  infrastructure?: Uint8Array;
}

/** The sector of every cell. One order of rules for all plans: what stays, open land, special districts, then growth by where it is. */
export function sectors(d: CellData, p: Params, s: SectorPlan): Uint8Array {
  const f = d.fields, { domain, zone, newFloor, repair } = s;
  const out = new Uint8Array(d.n);
  for (let i = 0; i < d.n; i++) {
    if (domain[i] === Domain.Outside) continue;
    const flags = repair?.flags[i] ?? 0, reserve = (repair?.penalty[i] ?? 0) > PENALTY_LIMITS.reserve, empty = f.bldg_cov[i] < UNBUILT.reserve;
    // Civic and institutional land (#135) is kept as it is, whatever else the cell is.
    if (isCivic(f, i)) out[i] = Sector.CI;
    else if (s.infrastructure?.[i]) out[i] = Sector.SD;
    else if (d.mitigation && d.mitigation.basin[i] > 0) out[i] = Sector.O2; // detention basins and restored corridors
    else if (zone[i] === Zone.T1 || flags & FLAG_VIEW_PARK || (repair && domain[i] === Domain.Preserve)) out[i] = Sector.O1;
    // School grounds are reserved open land, buildings and all.
    else if (repair && isSchoolGround(f, i, p, true)) out[i] = Sector.O2;
    // Flood and fire land under retreat becomes open space once most of its residents leave, or if unbuilt.
    else if (flags & (FLAG_FLOOD | FLAG_FIRE) && (empty || repair!.leaving(i) >= RESERVED_WHEN_LEAVING)) out[i] = Sector.O2;
    // Nuisance buffers: a special district where jobs stay and homes are not added.
    else if (repair ? flags & FLAG_NUISANCE : newFloor[i] > 0 && s.noHomes?.[i]) out[i] = Sector.SD;
    // Reservation areas are hazard land that should become open space: mostly unbuilt.
    else if (repair && (zone[i] === Zone.T2 || reserve) && empty) out[i] = Sector.O2;
    // No new building: greenbelt in a new city; in a repair, land that waits.
    else if (!(newFloor[i] > 0)) out[i] = !repair ? Sector.O2 : zone[i] >= Zone.T4 && !reserve ? Sector.G2 : Sector.G1;
    else if (s.nearMain(i)) out[i] = Sector.G4;
    else if (repair && (domain[i] === Domain.Commercial || domain[i] === Domain.SprawlResidential)) out[i] = Sector.G5;
    else out[i] = zone[i] >= Zone.T5 ? Sector.G3 : Sector.G2;
  }
  return out;
}
