/** The figures reported for a plan and for today's city. */

import { type CellData, type ChosenCenter, type LandCover, Domain, FLAG_VIEW_PARK, type Metrics, type Params, RS_USE } from '../types';
import { chooseCenters } from './centers';
import { type CivicKept } from './civic';
import { classifyDomains } from './domains';
import { FREQUENT_REACH } from './frequent';
import { civicMetrics, counted, exposureMaps, withinShare } from './hazards';
import { clamp01, nearestDistance } from './math';
import { mitigationMetrics, withoutMitigation } from './mitigate';
import { type ExposedCount } from './moves';
import { PRODUCTIVE_GREEN } from './overlays/rightsize';
import { RECLAIM_FRONTAGE } from './overlays/street';
import { MIN_HOMES, ratio } from './ratio';
import {
  ACRE, CIVIC_GREEN, GREEN_SHARE, HOUSING, PER_RESIDENT, REPLACED_PARKING, SHORT_WALK, TRANSIT_DENSITY, typicalStories,
  ZONE_STANDARDS,
} from './standards';
import { isCityCell } from './today';

interface Proposal {
  /** Residents still on exposed land, once a retreat has taken people off it (moves.ts). */
  exposed?: ExposedCount;
  newFloor: Float32Array;
  zone: Uint8Array;
  flags: Uint8Array;
  retreatPop: Float32Array;
  retreatLand?: Float32Array;
  /** Right-sizing: the use of the land each cell frees (RS_USE), for the metrics. */
  reuse?: Uint8Array;
  height?: Float32Array;
  viewStories?: Float32Array;
  /** Parking reform: the share of each cell's area that was parking and becomes green land. */
  parkGreen?: Float32Array;
  /** Street space (#126): share of each cell's area reclaimed from interior street, as green space or plaza (the frontage part is built, so counts in the new floor). */
  reclaim?: Float32Array;
}

/** Residents housed by `floor` m2 of new floor area in transect zone `z` of a repair plan. */
export const residentsIn = (floor: number, z: number): number => (floor * ZONE_STANDARDS[z].resShare) / PER_RESIDENT;
/** New homes in the same floor area. */
const homesIn = (floor: number, z: number): number => (floor * ZONE_STANDARDS[z].resShare) / HOUSING.unitSize;

export function residentsAt(d: CellData, i: number, prop: Proposal | null): number {
  const base = d.fields.pop0[i];
  if (!prop) return base;
  return base - prop.retreatPop[i] + (prop.newFloor[i] > 0 ? residentsIn(prop.newFloor[i], prop.zone[i]) : 0);
}

function homesAt(d: CellData, i: number, prop: Proposal | null): number {
  const base = d.fields.pop0[i] / HOUSING.baselineHouseholdSize;
  if (!prop) return base;
  return base - prop.retreatPop[i] / HOUSING.baselineHouseholdSize + (prop.newFloor[i] > 0 ? homesIn(prop.newFloor[i], prop.zone[i]) : 0);
}

/** Homes per acre within a 5-minute walk of the center in row `slot` of `dist`. `area` is the land (m2) each cell counts for. */
export function densityNear(dist: Uint16Array, slot: number, n: number, inCity: (i: number) => boolean, homes: (i: number) => number, area: (i: number) => number): number {
  let h = 0, m2 = 0;
  for (let i = 0; i < n; i++) {
    if (dist[slot * n + i] > SHORT_WALK || !inCity(i)) continue;
    h += homes(i);
    m2 += area(i);
  }
  return m2 > 0 ? h / (m2 / ACRE) : 0;
}

/** The same for today's city (`prop` null) or a repair plan, over all land but open space and water. */
export function shedDensity(d: CellData, c: ChosenCenter, prop: Proposal | null): number {
  const f = d.fields, cellArea = d.manifest.cellSize ** 2;
  return densityNear(d.centerDist, c.index, d.n, (i) => isCityCell(f.city[i]), (i) => homesAt(d, i, prop),
    (i) => cellArea * f.city[i] * (1 - f.open[i] - f.water[i]));
}

/** A hectare counts as developed today when buildings and pavement cover a real share of it. */
export function isDeveloped(f: CellData['fields'], i: number): boolean {
  return f.bldg_cov[i] + f.road[i] + f.parking[i] > 0.12 && f.open[i] < 0.5;
}

/** What a plan leaves on the ground in one cell, added up over the city (m2, except jobs). */
interface Ground { jobs: number; developed: number; /** Land that homes per acre is divided by. */ homeLand: number }

/** How one plan (or today) answers the questions the figures ask of each cell. */
interface Measured {
  centers: ChosenCenter[];
  /** Walking distance from each center (rows by `center.index`), and to the nearest stop. */
  dist: Uint16Array;
  stopWalk: Float32Array;
  inCity: (i: number) => boolean;
  residents: (i: number) => number;
  homes: (i: number) => number;
  newHomes: (i: number) => number;
  /** Residents on exposed land; the cell's residents times the exposed share when omitted. */
  exposed?: ExposedCount;
  /** New floor area and building height, where the plan builds. */
  newFloor?: Float32Array;
  height?: Float32Array;
  /** Adds the jobs and developed land of cell `i` (`a` m2 in the city) to the totals and fills in its land cover (shares). */
  ground: (i: number, a: number, t: Ground, c: LandCover) => void;
}

/** The figures of a plan or of today. The three plans share all of them; only `Measured.ground` differs. */
/** A cell with more than this share of green space is somewhere to walk to. */
export const GREEN_TO_WALK_TO = 0.25;

export interface Measure { metrics: Metrics; cover: LandCover }

function measure(d: CellData, p: Params, m: Measured): Measure {
  const f = d.fields, n = d.n;
  const cellArea = d.manifest.cellSize ** 2;
  const ex = exposureMaps(d, p);
  const exposed: ExposedCount = m.exposed ?? ((i, share) => m.residents(i) * share);
  const cover: LandCover = { green: new Float64Array(n), paved: new Float64Array(n), streets: new Float64Array(n), parks: new Uint8Array(n) };
  const t: Ground = { jobs: 0, developed: 0, homeLand: 0 };
  let greenM2 = 0, pavedM2 = 0;
  let pop = 0, homes = 0, land = 0, inShed = 0, nearTransit = 0, nearFreq = 0;
  let flood = 0, fireRes = 0, fireBufRes = 0, nuisanceRes = 0, noiseRes = 0, hilltop = 0, bufferFloor = 0, viewConflicts = 0;
  for (let i = 0; i < n; i++) {
    if (!m.inCity(i)) continue;
    const a = cellArea * f.city[i];
    land += a;
    m.ground(i, a, t, cover);
    greenM2 += cover.green[i] * a;
    pavedM2 += cover.paved[i] * a;
    const newF = m.newFloor ? m.newFloor[i] : 0;
    if (newF > 0) {
      const nearWater = withinShare(p.penalties.stream.buffer, f.d_stream_min[i], f.d_stream_max[i]) +
        withinShare(p.penalties.lake.buffer, f.d_lake_min[i], f.d_lake_max[i]);
      bufferFloor += newF * clamp01(nearWater);
      if (m.height && f.view_cap[i] < 900 && m.height[i] > f.view_cap[i]) viewConflicts++;
    }
    const r = m.residents(i);
    pop += r;
    const h = m.homes(i);
    homes += h;
    if (m.centers.some((c) => m.dist[c.index * n + i] <= SHORT_WALK)) inShed += r;
    if (m.stopWalk[i] <= SHORT_WALK) nearTransit += r;
    if (f.d_freq && f.d_freq[i] <= FREQUENT_REACH) nearFreq += r;
    flood += exposed(i, clamp01(f.flood_fw[i] + f.flood_100[i]), 'flood');
    fireRes += exposed(i, counted(ex.fire[i]), 'fire');
    fireBufRes += exposed(i, counted(ex.fireBuffered[i]), 'fire');
    nuisanceRes += exposed(i, counted(ex.buffer[i]), 'nuisance');
    noiseRes += exposed(i, counted(ex.noise[i]), 'nuisance');
    if (f.tpi[i] > p.penalties.hilltop.buffer) hilltop += h;
  }
  const mit = mitigationMetrics(d, exposed, m.inCity, m.newHomes);
  const civic = civicMetrics(d, p, (i) => (m.inCity(i) ? m.homes(i) : 0), (i) => (m.inCity(i) ? m.newHomes(i) : 0));
  const metrics: Metrics = {
    population: pop,
    homes,
    jobs: t.jobs,
    ...civic,
    greenHa: greenM2 / 10_000,
    greenPerResident: ratio(greenM2, pop),
    nearGreenShare: nearParks(d, cover.parks, m.inCity, m.residents),
    walkShedShare: ratio(inShed, pop),
    transitShare: ratio(nearTransit, pop),
    ...(f.d_freq ? { frequentShare: ratio(nearFreq, pop) } : {}),
    floodResidents: flood,
    floodResidentsBefore: mit.floodBefore,
    mitigatedResidents: mit.residents,
    mitigatedHa: mit.ha,
    mitigationAchieved: mit.achieved,
    mitigationCost: mit.cost,
    detentionHa: mit.detentionHa,
    fillM3: mit.fillM3,
    leveeAgainResidents: mit.againResidents,
    mitigatedProtected: mit.protectedResidents,
    fillExposedResidents: mit.exposedResidents,
    fillExposedHa: mit.exposedHa,
    greenwayHa: mit.greenwayHa,
    mitigatedNewHomes: mit.newHomes,
    fireResidents: fireRes,
    fireBufferedResidents: fireBufRes,
    nuisanceResidents: nuisanceRes,
    noiseResidents: noiseRes,
    bufferFloorArea: bufferFloor,
    viewConflicts,
    hilltopHomes: hilltop,
    imperviousShare: land > 0 ? pavedM2 / land : 0,
    developedHa: t.developed / 10_000,
    jobsPerHome: ratio(t.jobs, homes, MIN_HOMES),
    densityDuAc: t.homeLand > 0 ? homes / (t.homeLand / ACRE) : 0,
    transitSupportiveCenters: 0,
  };
  return { metrics, cover };
}

/** Share of residents within a 5-minute walk (straight line) of a cell marked in `parks`. */
export function nearParks(d: CellData, parks: Uint8Array, inCity: (i: number) => boolean, residents: (i: number) => number): number {
  const away = nearestDistance(parks, d.manifest.nx, d.manifest.ny, d.manifest.cellSize);
  let near = 0, all = 0;
  for (let i = 0; i < d.n; i++) {
    if (!inCity(i)) continue;
    const r = residents(i);
    all += r;
    if (away[i] <= SHORT_WALK) near += r;
  }
  return ratio(near, all);
}

/** Centers dense enough around them to support frequent transit. */
export const supportsTransit = (duPerAcre: number): boolean => duPerAcre >= TRANSIT_DENSITY;

/** Today's city (`prop` null) or a repair plan: today's ground, changed where the plan builds or people leave. */
export function metrics(d: CellData, p: Params, centers: ChosenCenter[], domain: Uint8Array, prop: Proposal | null): Measure {
  const f = d.fields;
  const cellArea = d.manifest.cellSize ** 2;
  const greenShare = GREEN_SHARE * p.profile.green;
  return measure(d, p, {
    centers, dist: d.centerDist, stopWalk: f.d_bus, exposed: prop?.exposed, newFloor: prop?.newFloor, height: prop?.height,
    inCity: (i) => domain[i] !== Domain.Outside,
    residents: (i) => residentsAt(d, i, prop),
    homes: (i) => homesAt(d, i, prop),
    newHomes: (i) => (prop && prop.newFloor[i] > 0 ? homesIn(prop.newFloor[i], prop.zone[i]) : 0),
    ground: (i, a, t, c) => {
      const newF = prop ? prop.newFloor[i] : 0;
      // Parks are in the open-space layer too, so the larger of the two counts.
      let g = clamp01(Math.max(f.open[i], f.park[i]));
      let roofs = f.bldg_cov[i], road = f.road[i], parking = f.parking[i];
      const paved = () => clamp01(roofs + road + parking);
      if (prop) {
        // What comes out, then what is planted on the land that leaves, then new buildings on the rest: the plan sets its green space aside first.
        const plant: number[] = [];
        if (prop.flags[i] & FLAG_VIEW_PARK) plant.push(1);
        const opened = prop.retreatLand?.[i] ?? 0;
        if (opened > 0) {
          // Retreated flood and fire land becomes open space: its buildings come out, its streets stay. Right-sizing for stormwater
          // also lifts the parking, and productive landscape counts as half green space.
          const use = prop.reuse?.[i] ?? 0;
          roofs -= opened * roofs;
          if (use === RS_USE.water) parking -= opened * parking;
          plant.push(opened * (1 - g - paved()) * (use === RS_USE.productive ? PRODUCTIVE_GREEN : 1));
        }
        const lifted = Math.min(prop.parkGreen?.[i] ?? 0, parking);
        parking -= lifted;
        // Street space: the interior street given back leaves the pavement. It becomes green space or plaza, less the frontage built on.
        const back = Math.min(((prop.reclaim?.[i] ?? 0) * cellArea) / a, road);
        road -= back;
        plant.push(lifted, back * (newF > 0 ? 1 - RECLAIM_FRONTAGE : 1));
        let footprint = 0;
        if (newF > 0) {
          // New floor area adds footprint on top of what exists, in place of parking where there is some.
          footprint = newF / typicalStories(Math.min(ZONE_STANDARDS[prop.zone[i]].stories, p.maxStories, prop.viewStories?.[i] ?? Infinity)) / a;
          parking -= Math.min(footprint, REPLACED_PARKING * parking);
          plant.push(greenShare);
        }
        for (const share of plant) g += Math.max(0, Math.min(share, 1 - g - paved()));
        roofs += Math.min(footprint, Math.max(0, 1 - g - roofs - road - parking));
      }
      c.green[i] = g;
      c.paved[i] = paved();
      c.streets[i] = clamp01(road + parking);
      c.parks[i] = g > GREEN_TO_WALK_TO ? 1 : 0;
      t.jobs += f.jobs0[i] + (newF > 0 && prop ? (newF * (1 - ZONE_STANDARDS[prop.zone[i]].resShare)) / HOUSING.m2PerJob : 0);
      if (domain[i] !== Domain.Preserve) t.homeLand += a * (1 - f.open[i] - f.water[i]);
      if (isDeveloped(f, i) || newF > 0) t.developed += a;
    },
  });
}

/** A plan laid out on bare land (clean slate or growth), as its figures are measured. */
export interface NewCityPlan {
  residents: Float32Array;
  newFloor: Float32Array;
  zone: Uint8Array;
  stories: Uint8Array;
  height: Float32Array;
  /** Cells with a civic green. */
  civic: Set<number>;
  dist: Uint16Array;
  centers: ChosenCenter[];
  dStop: Float32Array;
  /** Street share by zone. */
  shares: Record<number, number>;
  /** Residents and jobs kept on civic and institutional land (#135), which the new city does not build on. */
  /** Cells under an airport or seaport that stays. */
  infrastructure?: Uint8Array;
  kept: CivicKept | null;
}

/** A plan laid out on bare land: nothing of today's ground counts, except kept civic land. */
export function newCityMetrics(d: CellData, p: Params, c: NewCityPlan): Measure {
  const f = d.fields;
  const greenShare = GREEN_SHARE * p.profile.green;
  const residents = (i: number) => c.residents[i] + (c.kept?.pop[i] ?? 0);
  return measure(d, p, {
    centers: c.centers, dist: c.dist, stopWalk: c.dStop, newFloor: c.newFloor, height: c.height,
    inCity: (i) => f.city[i] >= 0.5,
    residents,
    homes: (i) => residents(i) / HOUSING.householdSize,
    newHomes: (i) => c.residents[i] / HOUSING.householdSize,
    ground: (i, a, t, g) => {
      t.jobs += c.kept?.jobs[i] ?? 0;
      if (!(c.newFloor[i] > 0)) {
        // Natural land, greenways, greenbelt and view parks; open water is not green space. Civic land and the airports and seaports
        // that stay are as they are: developed.
        const dry = 1 - Math.min(1, f.water[i]);
        const stays = c.infrastructure?.[i] === 1;
        const kept = stays ? dry : c.kept?.share[i] ?? 0;
        g.green[i] = stays ? 0 : dry * (1 - kept);
        if (kept > 0) {
          t.developed += a * kept;
          t.homeLand += a * kept;
          g.paved[i] = Math.min(kept, f.bldg_cov[i] + f.road[i] + f.parking[i]);
          g.green[i] = Math.min(g.green[i], 1 - g.paved[i]);
        }
        g.parks[i] = f.water[i] < 0.5 && kept < 0.5 ? 1 : 0;
        return;
      }
      const civicGreen = c.civic.has(i) ? CIVIC_GREEN : 0;
      const streets = c.shares[c.zone[i]];
      g.paved[i] = Math.min(1, streets + c.newFloor[i] / Math.max(c.stories[i], 1) / a);
      g.green[i] = Math.min(1 - g.paved[i], greenShare + civicGreen / a);
      g.streets[i] = streets;
      g.parks[i] = civicGreen > 0 ? 1 : 0;
      t.developed += a;
      t.homeLand += a;
      t.jobs += Math.max(0, c.newFloor[i] - c.residents[i] * PER_RESIDENT) / HOUSING.m2PerJob;
    },
  });
}

/**
 * Today's city, for comparison: the same in every plan. Walk sheds are measured from today's strongest activity centers, as many
 * as the plan asks for, so today does not move with the protections, how the plan sites its centers, or the ones added by hand.
 */
export function todayMetrics(d: CellData, p: Params): Metrics {
  const asIs = withoutMitigation(d);
  const { centers, dist } = chooseCenters(asIs, {
    ...p, centerSiting: 'activity', excludedCenters: [], addedCenters: [], centerTiers: {}, scaffold: { ...p.scaffold, siting: 0 },
  }, new Float32Array(d.n));
  const today = { ...asIs, centerDist: dist };
  const out = metrics(today, p, centers, classifyDomains(asIs, p), null).metrics;
  out.transitSupportiveCenters = centers.filter((c) => supportsTransit(shedDensity(today, c, null))).length;
  return out;
}
