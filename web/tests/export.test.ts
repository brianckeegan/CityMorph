import { describe, expect, it } from 'vitest';
import { EXPORT_FORMAT, METRIC_COLUMNS, buildCsv, buildExport, exportName, metricRows } from '../src/export';
import { runSimulation } from '../src/sim/model';
import { defaultParams } from '../src/sim/presets';
import { GENERATORS, planTransport, snapshot } from '../src/sim/transport';
import { params, town } from './fixtures';

const d = town();
const p = params((q) => { q.targetResidents = 2000; q.penalties.flood.weight = 0.3; });
const result = runSimulation(d, p);
const plans = planTransport(d, snapshot(result), p);
const input = () => ({
  city: { slug: 'test', name: 'Test, ville', live: false }, link: 'https://example.org/?city=test', params: p,
  defaults: params(), profile: 'optimistic_courtyard_city', result, networks: plans.networks, stale: new Set<string>(),
  now: new Date('2026-01-02T03:04:05Z'),
});

describe('export', () => {
  const file = buildExport(input());

  it('has the documented JSON shape', () => {
    expect(file.format).toBe(EXPORT_FORMAT);
    expect(file.version).toBe(1);
    expect(file.exportedAt).toBe('2026-01-02T03:04:05.000Z');
    expect(file.units).toMatch(/^SI/);
    expect(file.city).toEqual({ slug: 'test', name: 'Test, ville', live: false });
    expect(file.link).toBe('https://example.org/?city=test');
    expect(file.plan).toEqual({ mode: 'repair', label: 'Repaired', profile: 'optimistic_courtyard_city' });
    expect(file.settings.changed).toEqual({ targetResidents: 2000, 'penalties.flood.weight': 0.3 });
    expect(file.settings.all.targetResidents).toBe(2000);
    expect(file.metrics.today.population).toBe(result.baseline.population);
    expect(file.metrics.plan.population).toBe(result.proposed.population);
    expect(file.metrics.todayLabel).toBe('Today');
    expect(file.metrics.planLabel).toBe('Repaired');
    expect(file.transit.active).toBe(p.network.generator);
  });

  it('summarizes every transit generator, with units in the keys, and marks the active one', () => {
    expect(file.transit.networks.map((n) => n.generator)).toEqual(GENERATORS);
    for (const n of file.transit.networks) {
      expect(Object.keys(n)).toEqual(expect.arrayContaining(['lineKm', 'stops', 'coverageShare', 'travelMinutes', 'connectedShare', 'upToDate', 'active']));
      expect(n.active).toBe(n.generator === p.network.generator);
    }
    expect(file.transit.networks[0].lineKm).toBe(plans.networks.fourstep!.metrics.km);
  });

  it('survives a JSON round trip', () => {
    expect(JSON.parse(JSON.stringify(file))).toEqual(file);
  });

  it('has a row for every metric, today next to the plan, with a unit', () => {
    const rows = metricRows(result.baseline, result.proposed);
    for (const k of Object.keys(result.baseline)) expect(rows.map((r) => r.key)).toContain(k);
    const pop = rows.find((r) => r.key === 'population')!;
    expect(pop).toMatchObject({ unit: 'residents', today: result.baseline.population, plan: result.proposed.population });
    expect(pop.change).toBe(pop.plan - pop.today);
    for (const r of rows) expect(r.unit, r.key).not.toBe('');
    expect(Object.keys(METRIC_COLUMNS).every((k) => k in result.baseline)).toBe(true);
  });

  it('writes the metrics as CSV with the unit in the header text of each row', () => {
    const lines = buildCsv(file).trimEnd().split('\r\n');
    expect(lines[0]).toBe('metric,description,unit,today,repaired,change');
    expect(lines).toHaveLength(file.metrics.rows.length + 1);
    expect(lines.find((l) => l.startsWith('greenHa,'))).toMatch(/^greenHa,Green space \(ha\),ha,/);
    // A comma in a field is quoted.
    expect(lines.some((l) => l.includes('"'))).toBe(false);
    const quoted = buildCsv({ ...file, metrics: { ...file.metrics, rows: [{ key: 'k', label: 'A, "B"', unit: 'u', today: 1, plan: 2, change: 1 }] } });
    expect(quoted).toContain('"A, ""B"" (u)"');
  });

  it('names files after the city and the plan', () => {
    expect(exportName(file, 'json')).toBe('citymorph-test-repaired.json');
    expect(exportName({ ...file, city: { ...file.city, slug: 'live-r5' }, plan: { ...file.plan, label: 'Clean slate' } }, 'csv')).toBe('citymorph-live-r5-clean-slate.csv');
  });

  it('is the same for the defaults: no changed settings', () => {
    const f = buildExport({ ...input(), params: defaultParams(1700), defaults: defaultParams(1700) });
    expect(f.settings.changed).toEqual({});
  });
});
