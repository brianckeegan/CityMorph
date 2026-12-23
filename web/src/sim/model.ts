/**
 * Runs a plan. This file holds the sprawl repair plan's sequence; each step's rules are in their own file, and the plans that
 * start from bare land are in cleanSlate.ts and growth.ts.
 *
 * Regional sprawl-repair model, after the seven-step sector-mapping method in
 * Tachieva, *Sprawl Repair Manual* (Island Press, 2010), chapter 3:
 *
 *   1. Determine repair domains        -> domains.ts
 *   2. Delineate preservation areas    -> penalty.ts
 *   3. Prioritize commercial nodes     -> centers.ts
 *   4. Prioritize transit networks     -> transit access term in suitability
 *   5. Identify repair targets         -> zones.ts, then capacity and allocation here
 *   6. Transfer development rights     -> moves.ts (retreat from flood, fire and nuisances)
 *   7. Assemble the sector map         -> sectors.ts
 *
 * Pure functions over typed arrays so it runs identically in a Web Worker and in tests.
 */

import {
  type CellData, Domain, FLAG_NATURAL, FLAG_NO_HOMES, FLAG_RETREAT, FLAG_VIEW_CAPPED, FLAG_VIEW_PARK, FloorWhy, type Params, RS_TIER,
  type SimResult, Zone,
} from '../types';
import { chooseCenters } from './centers';
import { civicExempt } from './civic';
import { runCleanSlate } from './cleanSlate';
import { whoRetreats } from './demographics';
import { classifyDomains } from './domains';
import { runGrowth } from './growth';
import { reservedLots } from './hazards';
import { clamp01 } from './math';
import { metrics, newFootprint, residentsAt, shedDensity, supportsTransit, todayMetrics } from './metrics';
import { mitigatedCells } from './mitigate';
import {
  consolidate, decline, disperse, exposedAfter, exposedLand, HAZARD_PULL, inReceivingArea, managedRetreat, peripheryOrder,
  placedIntoHazard, relaxedHazards,
} from './moves';
import { accessResult, builtNear, withAccess, withHubs } from './overlays/access';
import { clusterAllocate, clusterOn, clusterStats } from './overlays/cluster';
import { designate, fitMove, rightSize, summarize as summarizeRightsize } from './overlays/rightsize';
import { QUIET_BONUS, RECLAIM_FRONTAGE, streetCells, streetOnPlan, streetStats } from './overlays/street';
import { waterCapRoom, waterNetwork, withWater } from './overlays/water';
import { penalties } from './penalty';
import { INTENSITY_RANGE } from './presets';
import { relocatedCells, relocationSummary, withRelocation } from './relocate';
import { sectors } from './sectors';
import { FLOOR_H, GREEN_SHARE, MIN_ROOM, PER_RESIDENT, RINGS, SITE_WEIGHTS, UNBUILT, ZONE_STANDARDS, usedRoom } from './standards';
import { todaySource } from './transitAnchor';
import { assignZones, isNaturalByDefault, placeViewParks } from './zones';

/** Parking reform (#130; Shoup 2005, Gabbe et al. 2020). At full strength this share of a cell's parking is redeveloped
 *  (the rest stays for access, accessible spaces and loading); of what is redeveloped where the cell takes new homes,
 *  this share is built on and the remainder becomes green and stormwater land (a fixed split, not a setting). */
export const PARKING_RECOVERABLE = 0.8;

export const PARKING_BUILT_SHARE = 0.7;

/** Dropping minimums lifts the floor-area ratio by up to this much where a quarter of the cell or more is parking. */
export const PARKING_FAR_RELIEF = 0.15;

const REPAIR_POTENTIAL: Record<number, number> = {
  [Domain.Commercial]: 1.0,
  [Domain.Industrial]: 0.75,
  [Domain.SprawlResidential]: 0.7,
  [Domain.Walkable]: 0.35,
  [Domain.Vacant]: 0.3,
};

export function runSimulation(d: CellData, p: Params): SimResult {
  // Provocation (#154): relocated facilities are read as gone, so the model sees no buffer around them.
  const r = runPlan(d, withRelocation(p));
  const relocated = relocationSummary(d, p, r.centers);
  if (relocated) { r.relocated = relocated; r.baseline = { ...r.baseline, ...todayMetrics(d, p) }; } // today still has them
  return r;
}

/** One growth run with its overlays and access figures. The averaged plan (ensemble.ts) uses it for every run, so it reports what a single run does. */
export const growthRun = (d: CellData, p: Params): SimResult =>
  withAccess(withWater(d, p, streetOnPlan(runGrowth(d, p), d, p)), d, p);

function runPlan(d: CellData, p: Params): SimResult {
  d = mitigatedCells(relocatedCells(d, p), p);
  if (p.plan === 'clean') return withAccess(withWater(d, p, streetOnPlan(runCleanSlate(d, p), d, p)), d, p);
  if (p.plan === 'growth') return growthRun(d, p);
  const t0 = performance.now();
  const f = d.fields;
  const n = d.n;
  const cellArea = d.manifest.cellSize ** 2;

  const domain = classifyDomains(d, p);
  const penalty = new Float32Array(n);
  const viewStories = new Float32Array(n);
  // Provocation (#121): "into hazard zones" relaxes the Step 2 exposure penalties (and lifts the natural floodway).
  const pe = relaxedHazards(p);
  const zoned = new Float32Array(n);
  penalties(d, pe, penalty, viewStories, zoned);
  // Overlay, street space (#126): the calm cells, before the centers are chosen. Nothing changes while it is off.
  const street = p.street?.on ? streetCells(d, p.street) : null;

  // Overlay (issue #128), Step 5b: right-sizing ranks the cells people live in by distress. Hubs keep out of the ones it transforms.
  const tiers = p.rightsize?.on ? designate(d, p, domain) : null;
  // Overlay (#129, access): with it on, small mixed-use hubs join the centers where the most residents lack everyday functions.
  const plan = withHubs(d, p, chooseCenters(d, p, penalty), penalty, (i) => tiers?.tier[i] === RS_TIER.transform);
  const centers = plan.centers;
  const baseline = todayMetrics(d, p);
  // From here on, center rows index the per-run distance table.
  d = { ...d, centerDist: plan.dist };
  const zone = new Uint8Array(n);
  const access = new Float32Array(n);
  const whyZone = new Uint8Array(n), whyFloor = new Uint8Array(n);
  assignZones(d, pe, domain, penalty, zoned, centers, zone, access, whyZone);

  const flags = new Uint8Array(n);
  for (let i = 0; i < n; i++) if (domain[i] !== Domain.Outside && isNaturalByDefault(f, i, pe)) flags[i] |= FLAG_NATURAL;
  // Buildable land, or a natural-by-default prominence: T1 zoning keeps it unbuilt, a view park also opens it to the public.
  placeViewParks(d, p.viewParks, (i) => (zone[i] >= Zone.T3 || (zone[i] === Zone.T1 && (flags[i] & FLAG_NATURAL) !== 0)) && f.bldg_cov[i] <= UNBUILT.viewPark, zone, flags, whyZone);

  // Step 6: managed retreat. A share of the residents on exposed land relocates to the
  // centers through transfer of development rights. Flood and fire land becomes open space;
  // nuisance buffers keep their jobs but take no new homes.
  const retreat = managedRetreat(d, pe === p ? p : { ...p, retreat: { flood: 0, fire: 0, nuisance: 0 } }, domain, flags);
  const retreated = retreat.flood + retreat.fire + retreat.nuisance;
  // Consolidation (issue #116): a share of what is left in the outlying low-density cells joins them. Retreat
  // comes first, so a cell that is both exposed and outlying loses each resident at most once.
  const consol = consolidate(d, p, domain, zone, centers, retreat.retreatPop, flags);
  const moved = retreated + consol.moved;
  // Provocations (#121): residents leave the centers' walk sheds for the periphery (negative consolidation), and
  // the city shrinks (negative target). Both leave only after retreat and consolidation have taken their share.
  const taken = new Float32Array(n);
  for (let i = 0; i < n; i++) taken[i] = retreat.retreatPop[i] + consol.pop[i];
  const disp = disperse(d, p, domain, centers, taken);
  for (let i = 0; i < n; i++) taken[i] += disp.pop[i];
  // Overlay, right-sizing: its ranking replaces the decline rule above,
  // and with a target of zero or more the transform tier consolidates into the stabilize tier.
  const rsz = tiers ? rightSize(d, p, tiers, domain, taken, flags, FLAG_RETREAT) : null;
  const dec = rsz ? rsz.decline : decline(d, p, domain, access, taken, flags);
  const rsMove = rsz?.consolidate;

  // Step 5b: capacity and suitability.
  const capacity = new Float32Array(n);
  const suitability = new Float32Array(n);
  const stories = new Uint8Array(n);
  const greenShare = GREEN_SHARE * p.profile.green;
  const into = p.hazardInto > 0 ? exposedLand(d, p, domain) : null;
  // Parking reform (#130): the share of each cell that is parking and may be redeveloped. All zero at 0.
  const reform = p.parkingReform ?? 0;
  const parkRec = new Float32Array(n);
  if (reform > 0) for (let i = 0; i < n; i++) if (domain[i] !== Domain.Outside) parkRec[i] = reform * PARKING_RECOVERABLE * f.parking[i] * (1 - civicExempt(f, i));
  const wn = p.water?.on ? waterNetwork(d, p.water, 'repair') : null; // overlay (#127): impervious cap beside the network
  // Room each limit holds back (new residents), for the shortfall message.
  const limits = { height: 0, protections: 0, views: 0, intensity: 0 };
  for (let i = 0; i < n; i++) {
    const z = zone[i];
    const existing = f.floor_res[i] + f.floor_nonres[i];
    stories[i] = Math.max(1, Math.round(f.bldg_h[i] / FLOOR_H));
    if (domain[i] === Domain.Outside) continue;
    whyFloor[i] = z < Zone.T3 || flags[i] & FLAG_VIEW_PARK ? FloorWhy.Zone : flags[i] & FLAG_RETREAT ? FloorWhy.Moving : flags[i] & FLAG_NO_HOMES ? FloorWhy.NoHomes
      : tiers?.tier[i] === RS_TIER.transform ? FloorWhy.Transform : FloorWhy.None;
    if (whyFloor[i]) continue;
    const std = ZONE_STANDARDS[z];
    // School grounds and kept hospitals and emergency stations take no new floor; a partial cell loses its share.
    const open = f.city[i] * clamp01(1 - f.open[i] - f.water[i]) * (1 - reservedLots(f, i, p));
    // Street space: interior street given back, a share of it as frontage the cell can build on.
    const netLand = clamp01(1 - f.road[i] - greenShare + (street ? RECLAIM_FRONTAGE * street.reclaim[i] : 0));
    // Fewer parking minimums: released parking land counts as buildable, and the FAR rises where parking was common.
    const built = parkRec[i] * PARKING_BUILT_SHARE;
    const relief = 1 + PARKING_FAR_RELIEF * reform * clamp01(f.parking[i] * 4);
    const land = built > 0 ? clamp01(netLand + built) : netLand;
    const room = (st: number, pen: number, k = p.profile.intensity) =>
      Math.max(0, Math.min(std.far * k * relief, st * std.coverage * land) * open * (1 - pen) * cellArea - existing);
    const capped = Math.min(std.stories, p.maxStories);
    const st = Math.min(capped, viewStories[i]);
    if (st < capped) flags[i] |= FLAG_VIEW_CAPPED;
    const cap0 = st > 0 ? room(st, penalty[i]) : 0;
    const cap = wn ? Math.min(cap0, waterCapRoom(wn, f, i, st, cellArea)) : cap0;
    const toResidents = std.resShare / PER_RESIDENT;
    limits.height += (room(Math.min(std.stories, viewStories[i]), penalty[i]) - cap) * toResidents;
    limits.views += (room(capped, penalty[i]) - cap) * toResidents;
    limits.protections += (st > 0 ? room(st, 0) - cap : 0) * toResidents;
    limits.intensity += (st > 0 ? room(st, penalty[i], Math.max(INTENSITY_RANGE.max, p.profile.intensity)) - cap : 0) * toResidents;
    if (st === 0) { whyFloor[i] = FloorWhy.ViewClosed; continue; }
    // Which limit the room stops at, if the plan fills it.
    whyFloor[i] = cap < cap0 ? FloorWhy.Runoff : std.far * p.profile.intensity * relief < st * std.coverage * land ? FloorWhy.Intensity
      : st < capped ? FloorWhy.View : capped < std.stories ? FloorWhy.Height : FloorWhy.Form;
    // Dispersal: a center people are leaving takes fewer new homes, by the share who go.
    capacity[i] = cap * (disp.pop[i] > 0 ? 1 - disp.pop[i] / f.pop0[i] : 1);
    const connectivity = clamp01(f.int_density[i] / 100), w = SITE_WEIGHTS;
    const transit = clamp01(1 - f.d_bus[i] / 800) * p.profile.transit;
    const newStreets = (p.profile.streetConversion - 1) * (1 - connectivity);
    const potential = (REPAIR_POTENTIAL[domain[i]] ?? 0.3) + (0.5 + 0.25 * reform) * f.parking[i] + 0.3 * newStreets;
    suitability[i] = w.access * access[i] + w.transit * transit + w.potential * potential + w.connectivity * connectivity - w.penalty * penalty[i];
    // Provocation (#121): exposed land is cheap and open, so new residents are drawn to it.
    if (into) suitability[i] += HAZARD_PULL * p.hazardInto * into.score[i];
    // Street space: a quiet street is a small draw.
    if (street && street.cellOf[i] >= 0) suitability[i] += QUIET_BONUS;
  }

  for (let i = 0; i < n; i++) if (disp.pop[i] > 0) flags[i] |= FLAG_RETREAT; // marks the cell on the map; its room is already counted
  // Dispersal only moves as many residents as the periphery has room for, so no one is lost.
  const edge = disp.moved > 0 ? peripheryOrder(d, domain, zone, capacity, centers, flags) : [];
  if (disp.moved > 0) {
    let room = 0;
    for (const i of edge) room += (capacity[i] * ZONE_STANDARDS[zone[i]].resShare) / PER_RESIDENT;
    if (room < disp.moved) {
      const k = room / disp.moved;
      for (let i = 0; i < n; i++) disp.pop[i] *= k;
      disp.moved = room;
    }
  }
  // Step 5c: target-driven allocation, best sites first. Residents who retreated or consolidated are
  // rehoused first, in the walk sheds of the core and town centers (the receiving areas). Cells
  // that lose residents carry FLAG_RETREAT, which keeps new homes off them.
  const order: number[] = [];
  const buildout = p.growthMode === 'buildout';
  // Poor sites are passed over, except at build-out, which fills all the room there is.
  for (let i = 0; i < n; i++) if (capacity[i] > MIN_ROOM && (buildout || suitability[i] > 0.05)) order.push(i);
  order.sort((a, b) => suitability[b] - suitability[a]);
  const newFloor = new Float32Array(n);
  let placed = 0;
  const fill = (goal: number, pick: (i: number) => boolean, ranked: number[] = order) => {
    for (const i of ranked) {
      if (placed >= goal) break;
      if (!pick(i)) continue;
      const resShare = ZONE_STANDARDS[zone[i]].resShare;
      const room = (capacity[i] * resShare) / PER_RESIDENT - (newFloor[i] * resShare) / PER_RESIDENT;
      if (room <= 0) continue;
      const take = Math.min(room, goal - placed);
      newFloor[i] += (take * PER_RESIDENT) / resShare;
      placed += take;
    }
  };
  if (moved > 0) fill(moved, (i) => inReceivingArea(d, centers, i));
  const movedToCenters = placed; // the rest are housed wherever there is room
  // Dispersal: housed in new low-density development at the edge, vacant land first.
  let dispersedPlaced = 0;
  if (disp.moved > 0) {
    const before = placed;
    fill(placed + disp.moved, () => true, edge);
    dispersedPlaced = placed - before;
  }
  // Right-sizing: the transform tier's residents are rehoused in the stabilize tier, as many as it still has room for once retreat,
  // consolidation and dispersal are housed. If those did not all fit where they belong, room elsewhere is left for them.
  const rsWant = rsMove?.moved ?? 0;
  let rsPlaced = 0;
  if (rsz && rsMove && rsWant > 0) {
    const inTier = (i: number) => rsz.tier[i] === RS_TIER.stabilize;
    const roomIn = (i: number) => ((capacity[i] - newFloor[i]) * ZONE_STANDARDS[zone[i]].resShare) / PER_RESIDENT;
    let room = 0, all = 0;
    for (const i of order) { const r = roomIn(i); all += r; if (inTier(i)) room += r; }
    fitMove(rsMove, Math.min(room, Math.max(0, all - (moved + disp.moved - placed))));
    const before = placed;
    fill(placed + rsMove.moved, inTier);
    rsPlaced = placed - before;
  }
  const rsMoved = rsMove?.moved ?? 0;
  // What leaves each cell, and the share of its land that becomes open space, by any of the moves.
  let retreatPop = retreat.retreatPop, retreatLand = retreat.retreatLand;
  for (const part of [consol, disp, dec, ...(rsMove ? [rsMove] : [])]) {
    if (!(part.moved > 0)) continue;
    const pop = retreatPop, land = retreatLand;
    retreatPop = pop.map((v, i) => v + part.pop[i]);
    retreatLand = land.map((v, i) => v + part.land[i]); // different residents, so different lots
  }

  // A negative target only removes residents (dec); nothing is added beyond those who moved.
  const rehouse = moved + disp.moved + rsMoved;
  const target = buildout ? Infinity : Math.max(0, p.targetResidents) + rehouse;
  // Overlay (#163): with a pull, the rest are placed in batches that each see where the last went; with none, the single pass.
  if (clusterOn(p) && Number.isFinite(target)) {
    placed = clusterAllocate({
      d, cl: p.cluster, order, suitability, capacity, newFloor, resShare: (i) => ZONE_STANDARDS[zone[i]].resShare, perResident: PER_RESIDENT, placed, target,
    });
  } else fill(target, () => true);

  for (let i = 0; i < n; i++) if (whyFloor[i] >= FloorWhy.Intensity)
    whyFloor[i] = usedRoom(newFloor[i], capacity[i], !buildout && suitability[i] <= 0.05) || whyFloor[i];

  // Parking reform: where a cell took new homes, its released parking is built on in part; anywhere else, or the rest,
  // becomes green and stormwater land.
  let parkBuiltHa = 0, parkGreenHa = 0;
  const parkGreen = reform > 0 ? new Float32Array(n) : undefined;
  if (parkGreen) {
    for (let i = 0; i < n; i++) {
      if (parkRec[i] <= 0) continue;
      const toBuild = newFloor[i] > 0 ? Math.min(parkRec[i] * PARKING_BUILT_SHARE, newFootprint(newFloor[i], zone[i], viewStories[i], p) / (cellArea * f.city[i])) : 0;
      parkGreen[i] = parkRec[i] - toBuild;
      const ha = (cellArea * f.city[i]) / 10_000;
      parkBuiltHa += toBuild * ha;
      parkGreenHa += parkGreen[i] * ha;
    }
  }

  // Heights for rendering.
  const totalFloor = new Float32Array(n);
  const lostFloor = new Float32Array(n);
  const height = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const existing = f.floor_res[i] + f.floor_nonres[i];
    const removed = retreatPop[i] > 0 ? (retreatPop[i] / Math.max(f.pop0[i], 1e-6)) * f.floor_res[i] : 0;
    lostFloor[i] = removed;
    totalFloor[i] = existing - removed + newFloor[i];
    if (newFloor[i] > 0) {
      const std = ZONE_STANDARDS[zone[i]];
      const footprint = Math.max(f.bldg_cov[i] * cellArea, std.coverage * cellArea * f.city[i] * (1 - f.road[i]) * 0.8);
      const s = Math.min(Math.max(stories[i], Math.ceil(totalFloor[i] / Math.max(footprint, 1))), Math.min(std.stories, p.maxStories, viewStories[i]));
      stories[i] = Math.max(1, s);
    }
    height[i] = totalFloor[i] > 30 ? stories[i] * FLOOR_H : 0;
  }

  const main = centers.filter((c) => c.tier !== 'neighborhood');
  const sector = sectors(d, p, { domain, zone, newFloor, repair: { penalty, flags, leaving: (i) => (f.pop0[i] > 0 ? retreatPop[i] / f.pop0[i] : 0) }, nearMain: (i) => main.some((c) => d.centerDist[c.index * n + i] <= RINGS[c.tier].t5) });
  // Right-sizing: the result record, and the use of each freed lot for the metrics.
  const rightsize = rsz ? summarizeRightsize(d, p, rsz, domain, p.growthMode !== 'buildout' && (p.targetResidents ?? 0) < 0 ? 'decline' : 'consolidate', [dec, ...(rsMove ? [rsMove] : [])], {
    removed: dec.moved, moved: rsMoved, stuck: Math.max(0, rsWant - rsMoved), placedInStabilize: rsPlaced,
    destCells: newFloor.reduce((a, v, i) => a + (v > 0 && rsz.tier[i] === RS_TIER.stabilize && rsMoved > 0 ? 1 : 0), 0),
  }) : undefined;
  const exposed = exposedAfter(d, p, retreat, retreatPop, (i) => residentsAt(d, i, { newFloor, zone, flags, retreatPop }));
  const prop = { newFloor, zone, flags, retreatPop, retreatLand, exposed, height, viewStories, parkGreen, reuse: rightsize?.reuse, reclaim: street?.reclaim };
  const { metrics: proposed, cover: landCover } = metrics(d, p, centers, domain, prop);
  const residents = new Float32Array(n);
  for (let i = 0; i < n; i++) if (domain[i] !== Domain.Outside) residents[i] = residentsAt(d, i, prop);
  for (const c of centers) {
    c.duPerAcreBefore = shedDensity(d, p, c, null);
    c.duPerAcre = shedDensity(d, p, c, prop);
  }
  proposed.transitSupportiveCenters = centers.filter((c) => supportsTransit(c.duPerAcre)).length;
  // Access to the six everyday functions (#129): reported with the overlay off too, since it only reads the plan.
  const accessOut = accessResult(d, p, centers, residents, plan.hubs.map((h) => ({ id: h.id, tier: h.tier, cell: h.cell, ...(builtNear(d, newFloor, h.cell) ? {} : { unbuilt: true }) })), { builtToday: true });
  // Who retreats (#153): the block-group demographics of the residents each retreat moves and of those left exposed.
  const who = whoRetreats(d, p, domain, retreat.byHazard, residents, exposed);

  // Overlay (#163): where the new floor went, reported at a pull of 0 too.
  const homeFloor = newFloor.map((v, i) => (v > 0 ? v * ZONE_STANDARDS[zone[i]].resShare : 0));
  const clusterOut = clusterStats({ d, newFloor, homes: homeFloor.map((v) => v / PER_RESIDENT), src: todaySource(d) });

  return withWater(d, p, {
    plan: 'repair', access: accessOut, streets: new Uint8Array(0), corridors: [], stops: [],
    zone, sector, domain, penalty, suitability, newFloor, homeFloor, totalFloor, height, stories, residents, flags, why: { zone: whyZone, floor: whyFloor }, centers,
    centerDist: plan.dist, siting: plan.siting,
    baseline, proposed, placedResidents: Math.max(0, placed - rehouse), shortfall: Math.max(0, (buildout ? rehouse : target) - placed), // at build-out only those who had to move can be short
    landCover, movedToCenters, retreatedResidents: retreated, lostResidents: retreatPop, lostFloor, limits,
    retreat: { flood: retreat.flood, fire: retreat.fire, nuisance: retreat.nuisance, openHa: retreat.openHa },
    consolidatedResidents: consol.moved + rsMoved, consolidatedPop: rsMove && rsMoved > 0 ? consol.pop.map((v, i) => v + rsMove.pop[i]) : consol.pop,
    consolidatedOpenHa: consol.openHa + (rsMove ? rsMove.land.reduce((a, v, i) => a + (v * cellArea * f.city[i]) / 10_000, 0) : 0),
    declinedResidents: dec.moved, declinedPop: dec.pop, dispersedResidents: disp.moved, dispersedPop: disp.pop, dispersedPlaced,
    ...(parkGreen ? {
      parkingReform: reform, parkingRecovered: parkRec, parkingRecoveredHa: parkBuiltHa + parkGreenHa,
      parkingToBuildHa: parkBuiltHa, parkingToGreenHa: parkGreenHa,
    } : {}),
    cluster: clusterOut,
    ...(rightsize ? { rightsize } : {}),
    ...(who ? { who } : {}),
    ...(into ? { intoHazard: placedIntoHazard(into, newFloor, zone) } : {}),
    ...(street ? { street: {
      mode: street.mode, calm: Uint8Array.from(street.cellOf, (c) => (c >= 0 ? 1 : 0)), reclaim: street.reclaim,
      filters: street.filterPoints, stats: streetStats(street, residents, d.walk!.lengths),
    } } : {}),
    ms: performance.now() - t0,
  });
}
