/**
 * Export the current plan (issue #92): a JSON file with the city, the settings, the metrics for
 * today and the plan, and a summary of each transit generator's network; and a CSV of the metrics table.
 *
 * Units: exports are always SI, whatever the Metric / Imperial display setting says, so files from
 * different people compare directly. Every column and key says its unit (ha, m2, km, minutes; shares
 * run 0 to 1). The one exception is the model's own density, homes per acre, named as such.
 *
 * Pure functions over plain data; the download itself is in ui/shareBar.ts.
 */
import type { TransitMetrics, TransitNetwork } from './sim/transport';
import type { Metrics, Params, SimResult } from './types';
import { type Json, diffParams } from './share';

export const EXPORT_FORMAT = 'citymorph-export';
export const EXPORT_VERSION = 1;

/** Each metric: the label, and its unit in SI (or a plain count or share). */
export const METRIC_COLUMNS: Record<Exclude<keyof Metrics, 'runoffIndex' | 'stormStorageM3' | 'pluvialResidents' | 'frequentShare'>, { label: string; unit: string }> = {
  population: { label: 'Residents', unit: 'residents' },
  homes: { label: 'Homes', unit: 'homes' },
  jobs: { label: 'Jobs', unit: 'jobs' },
  greenHa: { label: 'Green space', unit: 'ha' },
  greenPerResident: { label: 'Green space per resident', unit: 'm2 per resident' },
  nearGreenShare: { label: 'Residents near green space', unit: 'share (0-1)' },
  walkShedShare: { label: 'Residents within a 5-minute walk of a center', unit: 'share (0-1)' },
  transitShare: { label: 'Residents near a bus stop', unit: 'share (0-1)' },
  floodResidents: { label: 'Residents in the 100-year floodplain', unit: 'residents' },
  floodResidentsBefore: { label: 'Residents in the floodplain before mitigation', unit: 'residents' },
  mitigatedResidents: { label: 'Residents on land mitigation took out of the floodplain', unit: 'residents' },
  mitigatedHa: { label: 'Floodplain land mitigated', unit: 'ha' },
  mitigationAchieved: { label: 'Share of the requested floodplain reduction achieved', unit: 'share (0-1)' },
  mitigationCost: { label: 'Mitigation cost index', unit: 'index points' },
  detentionHa: { label: 'Land given to detention basins', unit: 'ha' },
  fillM3: { label: 'Fill volume', unit: 'm3' },
  leveeAgainResidents: { label: 'Residents on levee-protected land if the levee fails', unit: 'residents' },
  mitigatedProtected: { label: 'Residents protected by mitigation', unit: 'residents' },
  fillExposedResidents: { label: 'Residents newly in the floodplain because of fill', unit: 'residents' },
  fillExposedHa: { label: 'Land newly in the floodplain because of fill', unit: 'ha' },
  greenwayHa: { label: 'Greenway land gained by stream restoration', unit: 'ha' },
  mitigatedNewHomes: { label: 'New homes on mitigated land', unit: 'homes' },
  fireResidents: { label: 'Residents on wildfire land', unit: 'residents' },
  fireBufferedResidents: { label: 'Residents within the wildfire buffer', unit: 'residents' },
  nuisanceResidents: { label: 'Residents within nuisance buffers', unit: 'residents' },
  noiseResidents: { label: 'Residents above the aviation noise threshold', unit: 'residents' },
  bufferFloorArea: { label: 'New floor area in creek and lake setbacks', unit: 'm2' },
  viewConflicts: { label: 'View corridor conflicts', unit: 'count' },
  quasiNewHomes: { label: 'New homes near hospitals and emergency stations', unit: 'homes' },
  schoolHomes: { label: 'Homes within 800 m of school grounds', unit: 'homes' },
  hilltopHomes: { label: 'Homes on hilltops', unit: 'homes' },
  imperviousShare: { label: 'Impervious surface', unit: 'share (0-1)' },
  densityDuAc: { label: 'Density (the model\u2019s own unit)', unit: 'homes per acre' },
  transitSupportiveCenters: { label: 'Centers dense enough for frequent bus', unit: 'count' },
  developedHa: { label: 'Developed land', unit: 'ha' },
  jobsPerHome: { label: 'Jobs per home', unit: 'ratio' },
};

/** Figures only an overlay adds (the water-led overlay's Water group), present while it is on. */
const OVERLAY_COLUMNS: Partial<Record<keyof Metrics, { label: string; unit: string }>> = {
  runoffIndex: { label: 'Design-storm runoff, water-led overlay (screening index)', unit: 'share of rain (0-1)' },
  stormStorageM3: { label: 'Storm storage held by the blue-green network', unit: 'm3' },
  pluvialResidents: { label: 'Residents on flow paths and low points', unit: 'residents' },
  frequentShare: { label: 'Residents within a 5-minute walk of frequent transit (every 20 minutes or better today)', unit: 'share (0-1)' },
};

export interface MetricRow {
  key: string;
  label: string;
  unit: string;
  today: number;
  plan: number;
  change: number;
}

/** One row per metric, today against the plan, in the order of METRIC_COLUMNS then any others. */
export function metricRows(today: Metrics, plan: Metrics): MetricRow[] {
  const keys = new Set<string>([...Object.keys(METRIC_COLUMNS), ...Object.keys(today), ...Object.keys(plan)]);
  const rows: MetricRow[] = [];
  for (const key of keys) {
    const a = (today as unknown as Record<string, unknown>)[key], b = (plan as unknown as Record<string, unknown>)[key];
    if (typeof a !== 'number' && typeof b !== 'number') continue; // absent in older results, or not a number
    const col = (METRIC_COLUMNS as Record<string, { label: string; unit: string }>)[key] ?? OVERLAY_COLUMNS[key as keyof Metrics] ?? { label: key, unit: '' };
    const x = typeof a === 'number' ? a : 0, y = typeof b === 'number' ? b : 0;
    rows.push({ key, label: col.label, unit: col.unit, today: x, plan: y, change: y - x });
  }
  return rows;
}

export const PLAN_LABELS = { repair: 'Repaired', clean: 'Clean slate', growth: 'Grown' } as const;

/** The unit of each transit measure, in the JSON keys. */
function transitSummary(n: TransitNetwork, active: boolean, upToDate: boolean) {
  const m: TransitMetrics = n.metrics;
  const out: Record<string, Json> = {
    generator: n.generator, active, upToDate,
    lineKm: m.km, stops: m.stops, segments: n.segs.length / 4,
    coverageShare: m.coverage, travelMinutes: m.travelMin, connectedShare: m.connected,
    vulnerability: m.vulnerability, gini: m.gini, branchingShare: m.branching,
    crosstownMinutes: m.crosstownMin, throughCoreShare: m.throughCore, coreVulnerability: m.coreVulnerability,
  };
  if (m.pathLength !== undefined) out.pathLengthKm = m.pathLength;
  if (m.iterations !== undefined) out.iterations = m.iterations;
  return out;
}

export interface ExportInput {
  city: { slug: string; name: string; state?: string; live: boolean };
  link: string;
  params: Params;
  defaults: Params;
  profile: string;
  result: SimResult;
  networks: Partial<Record<string, TransitNetwork>>;
  stale: ReadonlySet<string>;
  now?: Date;
}

export interface ExportFile {
  format: typeof EXPORT_FORMAT;
  version: number;
  exportedAt: string;
  units: string;
  city: ExportInput['city'];
  link: string;
  plan: { mode: Params['plan']; label: string; profile: string };
  settings: { changed: Record<string, Json>; all: Params };
  metrics: { todayLabel: string; planLabel: string; rows: MetricRow[]; today: Metrics; plan: Metrics };
  transit: { active: string; networks: Record<string, Json>[] };
}

/** The JSON export. */
export function buildExport(i: ExportInput): ExportFile {
  const planLabel = PLAN_LABELS[i.result.plan];
  const generators = ['fourstep', 'slime', 'ot'];
  const networks = generators.flatMap((g) => {
    const n = i.networks[g];
    return n ? [transitSummary(n, g === i.params.network.generator, !i.stale.has(g))] : [];
  });
  return {
    format: EXPORT_FORMAT,
    version: EXPORT_VERSION,
    exportedAt: (i.now ?? new Date()).toISOString(),
    units: 'SI: meters, hectares (ha), kilometers (km), minutes; shares run from 0 to 1. Display units do not change this file.',
    city: i.city,
    link: i.link,
    plan: { mode: i.params.plan, label: planLabel, profile: i.profile },
    settings: { changed: diffParams(i.params, i.defaults), all: JSON.parse(JSON.stringify(i.params)) as Params },
    metrics: { todayLabel: 'Today', planLabel, rows: metricRows(i.result.baseline, i.result.proposed), today: i.result.baseline, plan: i.result.proposed },
    transit: { active: i.params.network.generator, networks },
  };
}

/** One CSV field: quoted when it holds a comma, quote or line break. */
function field(v: string | number): string {
  const s = typeof v === 'number' ? String(+v.toPrecision(10)) : v;
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

/** Units that only repeat what the label says. */
const PLAIN_UNITS = new Set(['residents', 'homes', 'jobs', 'count', 'ratio']);

/** The metrics table as CSV: the unit is in the header and in its own column; today, plan and change in SI. */
export function buildCsv(e: ExportFile): string {
  const head = ['metric', 'description', 'unit', 'today', e.metrics.planLabel.toLowerCase().replace(/\s+/g, '_'), 'change'];
  const lines = [head.map(field).join(',')];
  for (const r of e.metrics.rows)
    lines.push([r.key, PLAIN_UNITS.has(r.unit) ? r.label : `${r.label} (${r.unit})`, r.unit, r.today, r.plan, r.change].map(field).join(','));
  return `${lines.join('\r\n')}\r\n`;
}

/** A file name for the city and plan, safe on every system: `citymorph-boulder-repaired.json`. */
export function exportName(e: ExportFile, ext: 'json' | 'csv'): string {
  const part = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
  return `citymorph-${part(e.city.slug)}-${part(e.plan.label)}.${ext}`;
}
