/** Step 7: the sector map. */

import {
  type CellData, type ChosenCenter, Domain, FLAG_FIRE, FLAG_FLOOD, FLAG_NUISANCE, FLAG_RETREAT, FLAG_VIEW_PARK, type Params, Sector,
  Zone,
} from '../types';
import { isCivic } from './civic';
import { isSchoolGround } from './hazards';
import { PENALTY_LIMITS, RINGS } from './standards';

/** Hazard land with less than this share under buildings is open space already. */
const UNBUILT = 0.08;

/** Sectors of a repair plan. */
export function sectors(
  domain: Uint8Array, zone: Uint8Array, newFloor: Float32Array, penalty: Float32Array, flags: Uint8Array,
  centers: ChosenCenter[], d: CellData, p: Params,
): Uint8Array {
  const out = new Uint8Array(domain.length);
  const n = d.n;
  for (let i = 0; i < domain.length; i++) {
    if (domain[i] === Domain.Outside) continue;
    // Civic and institutional land (#135) is kept as it is, whatever else the cell is.
    if (isCivic(d.fields, i)) out[i] = Sector.CI;
    else if (d.mitigation && d.mitigation.basin[i] > 0) out[i] = Sector.O2; // detention basins and restored corridors
    else if (domain[i] === Domain.Preserve || zone[i] === Zone.T1 || flags[i] & FLAG_VIEW_PARK) out[i] = Sector.O1;
    // School grounds are reserved open land, buildings and all.
    else if (isSchoolGround(d.fields, i, p, true)) out[i] = Sector.O2;
    // Flood and fire land under retreat becomes open space once its residents leave, or if unbuilt.
    else if (flags[i] & (FLAG_FLOOD | FLAG_FIRE) && (flags[i] & FLAG_RETREAT || d.fields.bldg_cov[i] < UNBUILT)) out[i] = Sector.O2;
    // Nuisance buffers: a special district where jobs stay and homes are not added.
    else if (flags[i] & FLAG_NUISANCE) out[i] = Sector.SD;
    // Reservation areas are hazard land that should become open space: mostly unbuilt.
    else if ((zone[i] === Zone.T2 || penalty[i] > PENALTY_LIMITS.reserve) && d.fields.bldg_cov[i] < UNBUILT) out[i] = Sector.O2;
    else if (newFloor[i] <= 0) out[i] = zone[i] >= Zone.T4 && penalty[i] <= PENALTY_LIMITS.reserve ? Sector.G2 : Sector.G1;
    else {
      let nearCore = false;
      for (const c of centers) {
        const dist = d.centerDist[c.index * n + i];
        if (c.tier !== 'neighborhood' && dist <= RINGS[c.tier].t5) nearCore = true;
      }
      if (nearCore) out[i] = Sector.G4;
      else if (domain[i] === Domain.Commercial || domain[i] === Domain.SprawlResidential) out[i] = Sector.G5;
      else out[i] = zone[i] >= Zone.T5 ? Sector.G3 : Sector.G2;
    }
  }
  return out;
}

/** Sectors of a plan laid out on bare land. `infill` marks the blocks close to its main centers (G-4). */
export function newCitySectors(
  d: CellData, domain: Uint8Array, zone: Uint8Array, newFloor: Float32Array, infill: (i: number) => boolean, noHomes?: Uint8Array, infrastructure?: Uint8Array,
): Uint8Array {
  const out = new Uint8Array(d.n);
  for (let i = 0; i < d.n; i++) {
    if (domain[i] === Domain.Outside) continue;
    if (isCivic(d.fields, i)) out[i] = Sector.CI; // kept as it is
    else if (infrastructure?.[i]) out[i] = Sector.SD; // an airport or seaport that stays
    else if (d.mitigation && d.mitigation.basin[i] > 0) out[i] = Sector.O2;
    else if (zone[i] === Zone.T1) out[i] = Sector.O1;
    else if (!(newFloor[i] > 0)) out[i] = Sector.O2;
    else if (noHomes?.[i]) out[i] = Sector.SD; // jobs only
    else out[i] = infill(i) ? Sector.G4 : zone[i] >= Zone.T4 ? Sector.G3 : Sector.G2;
  }
  return out;
}
