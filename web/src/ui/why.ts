/**
 * Why one cell came out as it did (issue #188): its zone, how much was built on it and what for. The plan records what decided each
 * (`SimResult.why`), so these lines put the model's own reasons into words and work nothing out again.
 */
import { USE_LABELS, classifyUse } from '../scene/landUse';
import { UNREACHABLE } from '../sim/network';
import { HOUSING, PENALTY_LIMITS, RINGS } from '../sim/standards';
import { ringZone, transitZoneReach } from '../sim/zones';
import { FloorWhy, type Params, type SimResult, Zone, ZoneWhy } from '../types';
import { fmt } from './dom';

/** The center whose ring gives the cell the highest zone, and the walk to it. */
function ringCenter(r: SimResult, i: number): { name: string; walk: number } | null {
  const n = r.zone.length;
  let best: { name: string; walk: number } | null = null, top = Zone.T3 as number;
  for (const c of r.centers) {
    const walk = r.centerDist[c.index * n + i];
    if (walk === UNREACHABLE) continue;
    const z = ringZone(RINGS[c.tier], walk);
    if (z > top || (best && z === top && walk < best.walk)) { top = z; best = { name: c.name, walk }; }
  }
  return best;
}

function zoneReason(r: SimResult, i: number, p: Params): string {
  const newCity = r.plan !== 'repair', near = r.plan === 'growth' ? null : ringCenter(r, i);
  switch (r.why!.zone[i] as ZoneWhy) {
    case ZoneWhy.Open: return 'open or protected land today';
    case ZoneWhy.Water: return 'open water';
    case ZoneWhy.Natural: return 'in the regulatory floodway, or a prominence (Step 2)';
    case ZoneWhy.Penalty: return `the land penalty is ${fmt.pct(newCity ? PENALTY_LIMITS.reserve : PENALTY_LIMITS.banned)} or more (Step 2)`;
    case ZoneWhy.Hazard: return 'hazard land that a new city leaves open (Steps 2 and 6)';
    case ZoneWhy.Kept: return newCity ? 'an airport or seaport that stays (Step 6)' : 'school grounds (Step 2)';
    case ZoneWhy.ViewPark: return 'one of the best viewpoints, kept as a public park';
    case ZoneWhy.Center: return near ? `a ${fmt.len(near.walk)} walk from ${near.name}` : 'close to the seed this part of the city grew from';
    case ZoneWhy.Stop: return `within ${fmt.len(transitZoneReach(p))} of a ${newCity ? 'planned' : 'bus'} stop (Step 4)`;
    case ZoneWhy.Base: return newCity ? 'away from the centers and stops' : 'outside the centers\u2019 walk sheds and not near a stop that lifts it';
    case ZoneWhy.Capped: return `a center or stop would allow more, but a ${fmt.pct(r.penalty[i])} land penalty holds it down (Step 2)`;
    case ZoneWhy.Unbuilt: return 'nothing was built here, so it is greenbelt';
    default: return '';
  }
}

function floorReason(r: SimResult, i: number, p: Params): string {
  const held = r.penalty[i] >= 0.005 ? `, less ${fmt.pct(r.penalty[i])} for its land penalty` : '';
  switch (r.why!.floor[i] as FloorWhy) {
    case FloorWhy.Zone: return 'none: its zone takes no new building';
    case FloorWhy.Moving: return 'none: residents are moving away from here';
    case FloorWhy.NoHomes: return 'none: hazard land or a nuisance buffer under retreat (Step 6)';
    case FloorWhy.Transform: return 'none: right-sizing empties this land';
    case FloorWhy.ViewClosed: return 'none: a protected view allows no building here (Step 2)';
    case FloorWhy.NoRoom: return 'none: today\u2019s buildings already use what the zone allows';
    case FloorWhy.PoorSite: return 'none: too poor a site to build on (map colors: Suitability)';
    case FloorWhy.NotNeeded: return 'none: everyone found room on sites that come first';
    case FloorWhy.Part: return 'part of its room: the goal was met, or the growth is spread over more sites';
    case FloorWhy.Intensity: return `full, at the floor area its zone allows at intensity ${fmt.x(p.profile.intensity)}${held}`;
    case FloorWhy.Height: return `full, at the height limit of ${p.maxStories} stories (Step 5)${held}`;
    case FloorWhy.View: return `full, at the height a protected view allows (Step 2)${held}`;
    case FloorWhy.Form: return `full, at the stories and building cover its zone allows${held}`;
    case FloorWhy.Runoff: return 'full, at the paved cover allowed beside the blue-green network';
    case FloorWhy.NoLand: return 'none: no buildable land (water, protected or kept land)';
    case FloorWhy.Far: return `none: over ${fmt.len(800)} from every center`;
    default: return '';
  }
}

/** The lines for the inspector: a heading and its reason. Empty for a result from older code, or a cell outside the city. */
export function whyCell(r: SimResult, i: number, p: Params): [string, string][] {
  if (!r.why || !r.zone[i]) return [];
  const out: [string, string][] = [];
  const zone = zoneReason(r, i, p), floor = floorReason(r, i, p);
  if (zone) out.push([`Why T${r.zone[i]}`, zone]);
  if (r.newFloor[i] > 0) {
    const homes = r.homeFloor[i] / r.newFloor[i];
    out.push(['New use', `${USE_LABELS[classifyUse(homes, r.domain[i], r.sector[i], r.flags[i])]}: ${fmt.pct(homes)} homes, ${fmt.pct(1 - homes)} workplaces (about ${fmt.int((r.newFloor[i] - r.homeFloor[i]) / HOUSING.m2PerJob)} jobs), ${
      r.plan === 'repair' ? 'the mix its zone sets' : 'its zone\u2019s mix, adjusted to house the jobs planned'}`]);
  }
  if (floor) out.push(['New floor', floor]);
  return out;
}
