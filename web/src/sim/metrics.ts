/** The figures reported for a plan and for today's city. */

import { type CellData, type ChosenCenter, Domain, FLAG_VIEW_PARK, type Metrics, type Params, RS_USE } from '../types';
import { chooseCenters } from './centers';
import { type CivicKept } from './civic';
import { classifyDomains } from './domains';
import { FREQUENT_REACH } from './frequent';
import { civicMetrics, counted, exposureMaps, withinShare } from './hazards';
import { clamp01, nearestDistance } from './math';
import { mitigationMetrics, withoutMitigation } from './mitigate';
import { PRODUCTIVE_GREEN } from './overlays/rightsize';
import { RECLAIM_FRONTAGE } from './overlays/street';
import { MIN_HOMES, ratio } from './ratio';
import {
  ACRE, CIVIC_GREEN, GREEN_SHARE, HOUSING, PER_RESIDENT, SHORT_WALK, TRANSIT_DENSITY, typicalStories, ZONE_STANDARDS,
} from './standards';
import { isCityCell } from './today';

interface Proposal {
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
interface Ground { jobs: number; green: number; impervious: number; developed: number; /** Land that homes per acre is divided by. */ homeLand: number }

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
  /** Homes counted as new on land that flood works protect, if not `newHomes` (F159: a new city counts homes it kept). */
  newHomesProtected?: (i: number) => number;
  /** New floor area and building height, where the plan builds. */
  newFloor?: Float32Array;
  height?: Float32Array;
  /** Adds cell `i` (`a` m2 in the city) to the totals. True when it counts as green space people can walk to. */
  ground: (i: number, a: number, t: Ground) => boolean;
}

/** The figures of a plan or of today. The three plans share all of them; only `Measured.ground` differs. */
function measure(d: CellData, p: Params, m: Measured): Metrics {
  const f = d.fields, n = d.n;
  const cellArea = d.manifest.cellSize ** 2;
  const ex = exposureMaps(d, p);
  const green = new Uint8Array(n);
  const t: Ground = { jobs: 0, green: 0, impervious: 0, developed: 0, homeLand: 0 };
  let pop = 0, homes = 0, land = 0, inShed = 0, nearTransit = 0, nearFreq = 0;
  let flood = 0, fireRes = 0, fireBufRes = 0, nuisanceRes = 0, noiseRes = 0, hilltop = 0, bufferFloor = 0, viewConflicts = 0;
  for (let i = 0; i < n; i++) {
    if (!m.inCity(i)) continue;
    const a = cellArea * f.city[i];
    land += a;
    if (m.ground(i, a, t)) green[i] = 1;
    const newF = m.newFloor ? m.newFloor[i] : 0;
    if (newF > 0) {
      const nearWater = withinShare(p.penalties.stream.buffer, f.d_stream_min[i], f.d_stream_max[i]) +
        withinShare(p.penalties.lake.buffer, f.d_lake_min[i], f.d_lake_max[i]);
      bufferFloor += newF * clamp01(nearWater);
      if (m.height && f.view_cap[i] < 900 && m.height[i] > f.view_cap[i]) viewConflicts++;
    }
    const r = m.residents(i);
    pop += r;
    homes += m.homes(i);
    if (m.centers.some((c) => m.dist[c.index * n + i] <= SHORT_WALK)) inShed += r;
    if (m.stopWalk[i] <= SHORT_WALK) nearTransit += r;
    if (f.d_freq && f.d_freq[i] <= FREQUENT_REACH) nearFreq += r;
    flood += r * clamp01(f.flood_fw[i] + f.flood_100[i]);
    fireRes += r * counted(ex.fire[i]);
    fireBufRes += r * counted(ex.fireBuffered[i]);
    nuisanceRes += r * counted(ex.buffer[i]);
    noiseRes += r * counted(ex.noise[i]);
    if (f.tpi[i] > p.penalties.hilltop.buffer) hilltop += r / HOUSING.householdSize;
  }
  const mit = mitigationMetrics(d, m.residents, m.inCity, m.newHomesProtected ?? m.newHomes);
  const toGreen = nearestDistance(green, d.manifest.nx, d.manifest.ny, d.manifest.cellSize);
  let nearGreen = 0;
  for (let i = 0; i < n; i++) if (m.inCity(i) && toGreen[i] <= SHORT_WALK) nearGreen += m.residents(i);
  const civic = civicMetrics(d, p, (i) => (m.inCity(i) ? m.homes(i) : 0), (i) => (m.inCity(i) ? m.newHomes(i) : 0));
  return {
    population: pop,
    homes,
    jobs: t.jobs,
    ...civic,
    greenHa: t.green / 10_000,
    greenPerResident: ratio(t.green, pop),
    nearGreenShare: ratio(nearGreen, pop),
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
    imperviousShare: land > 0 ? t.impervious / land : 0,
    developedHa: t.developed / 10_000,
    jobsPerHome: ratio(t.jobs, homes, MIN_HOMES),
    densityDuAc: t.homeLand > 0 ? homes / (t.homeLand / ACRE) : 0,
    transitSupportiveCenters: 0,
  };
}

/** Centers dense enough around them to support frequent transit. */
export const supportsTransit = (duPerAcre: number): boolean => duPerAcre >= TRANSIT_DENSITY;

/** Today's city (`prop` null) or a repair plan: today's ground, changed where the plan builds or people leave. */
export function metrics(d: CellData, p: Params, centers: ChosenCenter[], domain: Uint8Array, prop: Proposal | null): Metrics {
  const f = d.fields;
  const cellArea = d.manifest.cellSize ** 2;
  const greenShare = GREEN_SHARE * p.profile.green;
  return measure(d, p, {
    centers, dist: d.centerDist, stopWalk: f.d_bus, newFloor: prop?.newFloor, height: prop?.height,
    inCity: (i) => domain[i] !== Domain.Outside,
    residents: (i) => residentsAt(d, i, prop),
    homes: (i) => homesAt(d, i, prop),
    newHomes: (i) => (prop && prop.newFloor[i] > 0 ? homesIn(prop.newFloor[i], prop.zone[i]) : 0),
    ground: (i, a, t) => {
      let g = (f.open[i] + f.park[i] * 0.5) * a;
      let imp = (f.bldg_cov[i] + f.road[i] + f.parking[i]) * a;
      const newF = prop ? prop.newFloor[i] : 0;
      if (prop) {
        if (prop.flags[i] & FLAG_VIEW_PARK) g = Math.max(g, a * (1 - f.bldg_cov[i]));
        const opened = prop.retreatLand?.[i] ?? 0;
        if (opened > 0) {
          // Retreated flood and fire land becomes open space; its buildings come out.
          g += opened * a;
          imp -= opened * f.bldg_cov[i] * a;
          // Right-sizing: stormwater land also lifts the parking on it; productive landscape counts as half green space.
          const use = prop.reuse?.[i] ?? 0;
          if (use === RS_USE.water) imp -= opened * f.parking[i] * a;
          else if (use === RS_USE.productive) g -= opened * a * (1 - PRODUCTIVE_GREEN);
        }
        const pg = prop.parkGreen?.[i] ?? 0;
        if (pg > 0) { g += pg * a; imp -= pg * a; }
        const back = prop.reclaim?.[i] ?? 0;
        if (back > 0) {
          // Street space: the interior street given back leaves the pavement; the part that stays public is green or plaza.
          const area = back * cellArea;
          g += area * (1 - RECLAIM_FRONTAGE);
          imp -= area;
        }
        if (newF > 0) {
          g += greenShare * a;
          // New floor area adds footprint on top of what exists, net of paved parking it replaces.
          const fp = newF / typicalStories(ZONE_STANDARDS[prop.zone[i]].stories);
          imp += Math.max(0, fp - f.parking[i] * a * 0.7);
        }
      }
      t.jobs += f.jobs0[i] + (newF > 0 && prop ? (newF * (1 - ZONE_STANDARDS[prop.zone[i]].resShare)) / HOUSING.m2PerJob : 0);
      t.green += Math.min(g, a);
      t.impervious += Math.min(Math.max(imp, 0), a);
      if (domain[i] !== Domain.Preserve) t.homeLand += a * (1 - f.open[i] - f.water[i]);
      if (isDeveloped(f, i) || newF > 0) t.developed += a;
      return g > 0.25 * a;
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
  kept: CivicKept | null;
}

/** A plan laid out on bare land: nothing of today's ground counts, except kept civic land. */
export function newCityMetrics(d: CellData, p: Params, c: NewCityPlan): Metrics {
  const f = d.fields;
  const greenShare = GREEN_SHARE * p.profile.green;
  const residents = (i: number) => c.residents[i] + (c.kept?.pop[i] ?? 0);
  return measure(d, p, {
    centers: c.centers, dist: c.dist, stopWalk: c.dStop, newFloor: c.newFloor, height: c.height,
    inCity: (i) => f.city[i] >= 0.5,
    residents,
    homes: (i) => residents(i) / HOUSING.householdSize,
    newHomes: (i) => c.residents[i] / HOUSING.householdSize,
    newHomesProtected: (i) => residents(i) / HOUSING.householdSize,
    ground: (i, a, t) => {
      t.jobs += c.kept?.jobs[i] ?? 0;
      if (!(c.newFloor[i] > 0)) {
        // Natural land, greenways, greenbelt and view parks; open water is not green space. Civic land stays as it is: developed.
        const kept = c.kept?.share[i] ?? 0;
        t.green += a * (1 - Math.min(1, f.water[i])) * (1 - kept);
        if (kept > 0) {
          t.developed += a * kept;
          t.homeLand += a * kept;
          t.impervious += Math.min(a * kept, (f.bldg_cov[i] + f.road[i] + f.parking[i]) * a);
        }
        return f.water[i] < 0.5 && kept < 0.5;
      }
      const civicGreen = c.civic.has(i) ? CIVIC_GREEN : 0;
      t.green += greenShare * a + civicGreen;
      t.developed += a;
      t.homeLand += a;
      t.impervious += Math.min(a, c.shares[c.zone[i]] * a + c.newFloor[i] / Math.max(c.stories[i], 1));
      t.jobs += Math.max(0, c.newFloor[i] - c.residents[i] * PER_RESIDENT) / HOUSING.m2PerJob;
      return civicGreen > 0;
    },
  });
}

/** Today's city, measured against today's activity centers, for comparison. */
export function todayMetrics(d: CellData, p: Params, penalty: Float32Array): Metrics {
  const todayPlan = chooseCenters(d, { ...p, centerSiting: 'activity', excludedCenters: [], addedCenters: [], centerTiers: {} }, penalty);
  const todayDomain = classifyDomains(d, p);
  return metrics({ ...withoutMitigation(d), centerDist: todayPlan.dist }, p, todayPlan.centers, todayDomain, null);
}
