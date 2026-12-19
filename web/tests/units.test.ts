import { beforeEach, describe, expect, it } from 'vitest';
import { DOMAIN_HELP, HELP, PROFILE_HELP, SECTOR_HELP, ZONE_HELP } from '../src/ui/help';
import * as u from '../src/ui/units';

const controlsSource = Object.values(
  import.meta.glob('../src/ui/controls.ts', { query: '?raw', import: 'default', eager: true }),
)[0] as string;

const use = (s: u.UnitSystem) => u.setUnits(s);
beforeEach(() => use('metric'));

describe('slider scales', () => {
  const ft = (m: number) => m / u.M_PER_FT;
  const near = (v: number, step: number) => Math.abs(v / step - Math.round(v / step)) < 1e-6;

  it('lengths step in round feet, then twentieths of a mile', () => {
    const stops = u.sliderStops('imperial', 'length', 0, 2000, 50);
    expect(stops[0]).toBe(0);
    for (const m of stops) {
      const f = ft(m);
      if (f <= 500 + 1e-6) expect(near(f, 25)).toBe(true);
      else if (f <= 2000 + 1e-6) expect(near(f, 50)).toBe(true);
      else expect(near(m / u.M_PER_MI, 0.05)).toBe(true);
    }
    expect(stops).toContain(500 * u.M_PER_FT);
    expect(stops).toContain(2000 * u.M_PER_FT);
    expect(stops[stops.length - 1]).toBeLessThanOrEqual(2000);
    expect(stops.every((v, i) => i === 0 || v > stops[i - 1])).toBe(true);
  });

  it('metric keeps the slider\u2019s own step', () => {
    expect(u.sliderStops('metric', 'length', 0, 200, 10)).toEqual([0, 10, 20, 30, 40, 50, 60, 70, 80, 90, 100, 110, 120, 130, 140, 150, 160, 170, 180, 190, 200]);
    expect(u.sliderStops('metric', 'none', 0, 1, 0.05)).toHaveLength(21);
    expect(u.sliderStops('imperial', 'none', 0, 1, 0.05)).toHaveLength(21);
  });

  it('distances step in round miles, areas in acres, elevations in round feet', () => {
    for (const m of u.sliderStops('imperial', 'distance', 10, 300, 5)) expect(near(m / (u.M_PER_MI / 1000), 1)).toBe(true);
    for (const km of u.sliderStops('imperial', 'distance', 0.5, 8, 0.5)) expect(near(km / (u.M_PER_MI / 1000), 0.25)).toBe(true);
    for (const ha of u.sliderStops('imperial', 'area', 0, 500, 10)) expect(near(ha * u.ACRES_PER_HA, 25)).toBe(true);
    for (const m of u.sliderStops('imperial', 'elevation', 1500, 2500, 50)) expect(near(ft(m), 100)).toBe(true);
  });

  it('labels name the stop they sit on, in both systems', () => {
    use('imperial');
    for (const m of u.sliderStops('imperial', 'length', 0, 2000, 50)) {
      const label = u.exactly(() => u.len(m));
      if (/ft$/.test(label)) expect(Number(label.replace(/[^\d.]/g, ''))).toBe(Math.round(ft(m)));
      else expect(Number(label.replace(/[^\d.]/g, ''))).toBeCloseTo(Math.round((m / u.M_PER_MI) * 100) / 100, 9);
    }
    expect(u.exactly(() => u.len(25 * u.M_PER_FT))).toBe('25 ft');
    expect(u.exactly(() => u.len(1050 * u.M_PER_FT))).toBe('1,050 ft');
    expect(u.exactly(() => u.len(0.45 * u.M_PER_MI))).toBe('0.45 mi');
    expect(u.exactly(() => u.dist(2.5 * (u.M_PER_MI / 1000)))).toBe('2.5 mi');
    use('metric');
    expect(u.exactly(() => u.len(150))).toBe('150 m');
  });

  it('switching systems back and forth never drifts the stored value', () => {
    for (const stored of [400, 137, 0, 950]) {
      let idxMetric = u.nearestStop(u.sliderStops('metric', 'length', 0, 1000, 50), stored);
      for (let i = 0; i < 5; i++) {
        const imp = u.sliderStops('imperial', 'length', 0, 1000, 50);
        const snapped = imp[u.nearestStop(imp, stored)];
        expect(Math.abs(snapped - stored)).toBeLessThanOrEqual(17); // within half a step (0.05 mi is 80 m)
        idxMetric = u.nearestStop(u.sliderStops('metric', 'length', 0, 1000, 50), stored);
      }
      expect(idxMetric).toBe(u.nearestStop(u.sliderStops('metric', 'length', 0, 1000, 50), stored));
    }
  });

  it('real sliders in controls.ts that show a length or distance carry a kind', () => {
    const src = controlsSource;
    for (const label of ['Local stop spacing', 'Fire buffer', 'Line budget', 'Density gradient', 'Spacing']) expect(src).toContain(label);
    expect(src).toMatch(/Local stop spacing[\s\S]{0,200}kind: 'length'/);
    expect(src).toMatch(/Fire buffer[\s\S]{0,200}kind: 'length'/);
    expect(src).toMatch(/buffer`[\s\S]{0,200}kind: 'length'/);
    expect(src).toMatch(/format === fmt\.dist \? 'distance'/);
    for (const m of [/'Offset from 100-yr floodplain', 0, 200, 10, fmt\.len, 'length'/, /'Riparian setback', 0, 200, 5, fmt\.len, 'length'/,
      /'Shoreline setback', 0, 250, 5, fmt\.len, 'length'/, /'Prominence threshold', 3, 40, 1, fmt\.len, 'length'/]) expect(src).toMatch(m);
    // The actual configured ranges produce usable, round scales.
    for (const [min, max, step] of [[0, 200, 10], [0, 200, 5], [0, 250, 5], [3, 40, 1], [200, 800, 50], [0, 2000, 50], [0, 1000, 50]])
      expect(u.sliderStops('imperial', 'length', min, max, step).length).toBeGreaterThan(5);
    expect(u.sliderStops('imperial', 'distance', 10, 300, 5).length).toBeGreaterThan(5);
  });
});

describe('formatters', () => {
  it('metric', () => {
    expect(u.len(150)).toBe('150 m');
    expect(u.dist(2.4)).toBe('2.4 km');
    expect(u.dist(120)).toBe('120 km');
    expect(u.area(1234)).toBe('1,234 ha');
    expect(u.floor(45)).toBe('45 m\u00b2');
    expect(u.speed(22)).toBe('22 km/h');
    expect(u.elev(1800)).toBe('1,800 m');
    expect(u.area(-12, true)).toBe('\u221212 ha');
    expect(u.volume(12345)).toBe('12,345 m\u00b3');
    expect(u.depth(0.6)).toBe('0.6 m');
  });

  it('imperial, with friendly round numbers', () => {
    use('imperial');
    expect(u.len(400)).toBe('\u00bc mi');
    expect(u.len(800)).toBe('\u00bd mi');
    expect(u.len(10)).toBe('35 ft'); // 32.8 ft
    expect(u.len(100)).toBe('325 ft'); // 328 ft
    expect(u.len(1000)).toBe('0.6 mi');
    expect(u.len(500)).toBe('1,600 ft');
    expect(u.dist(2.4)).toBe('1.5 mi');
    expect(u.dist(100)).toBe('62 mi');
    expect(u.area(100)).toBe('247 acres');
    expect(u.area(10, true)).toBe('+25 acres');
    expect(u.floor(100)).toBe('1,076 sq ft');
    expect(u.speed(22)).toBe('14 mph');
    expect(u.elev(1800)).toBe('5,906 ft');
    expect(u.lenFromFeet(55)).toBe('55 ft');
    expect(u.volume(1000)).toBe('1,308 cubic yards');
    expect(u.depth(0.6)).toBe('2 ft');
    use('metric');
    expect(u.lenFromFeet(55)).toBe('17 m');
  });

  it('keeps conversions consistent (round trips)', () => {
    for (const m of [0, 1, 5, 37.5, 400, 1609.344, 20000]) {
      expect((m / u.M_PER_FT) * u.M_PER_FT).toBeCloseTo(m, 9);
      expect((m / u.M_PER_MI) * u.M_PER_MI).toBeCloseTo(m, 9);
    }
    for (const ha of [0, 1, 12.5, 4000]) expect((ha * u.ACRES_PER_HA) / u.ACRES_PER_HA).toBeCloseTo(ha, 9);
    expect(u.ACRES_PER_HA).toBeCloseTo(2.47105, 5);
    expect(u.SQFT_PER_SQM).toBeCloseTo(10.7639, 4);
    expect(u.MPH_PER_KMH).toBeCloseTo(0.621371, 6);
    // Friendly rounding stays within a few percent of the exact value.
    for (let m = 5; m <= 2000; m += 5) {
      const ft = m / u.M_PER_FT;
      expect(Math.abs(u.friendlyFeet(ft) - ft) / ft).toBeLessThan(0.12);
    }
  });

  it('switching changes the text, never the model values', () => {
    const km = 37;
    const before = u.dist(km);
    use('imperial');
    const after = u.dist(km);
    use('metric');
    expect(u.dist(km)).toBe(before);
    expect(after).not.toBe(before);
    expect(km).toBe(37);
  });

  it('defaults to imperial only for US English', () => {
    expect(u.defaultUnits('en-US')).toBe('imperial');
    expect(u.defaultUnits('en-GB')).toBe('metric');
    expect(u.defaultUnits('fr-FR')).toBe('metric');
    expect(u.defaultUnits(undefined)).toBe('metric');
  });

  it('fills template tokens in both systems', () => {
    const t = 'Within {len:400} of a stop, {dist:2.4} apart, at {speed:22}, {floor:45} a job, {ha:10}, {elev:100}, cap {ft:55}.';
    expect(u.tpl(t)).toBe('Within 400 m of a stop, 2.4 km apart, at 22 km/h, 45 m\u00b2 a job, 10 ha, 100 m, cap 17 m.');
    use('imperial');
    expect(u.tpl(t)).toBe('Within \u00bc mi of a stop, 1.5 mi apart, at 14 mph, 484 sq ft a job, 25 acres, 328 ft, cap 55 ft.');
  });
});

describe('help text', () => {
  const texts = [
    ...Object.values(HELP).map((h) => h.text), ...Object.values(PROFILE_HELP).map((h) => h.text),
    ...Object.values(ZONE_HELP), ...Object.values(SECTOR_HELP), ...Object.values(DOMAIN_HELP),
  ];
  const METRIC = /\bkm\b|\bha\b|km\/h|m\u00b2|\d m\b/;

  it('renders with no leftover tokens or metric units in imperial', () => {
    use('imperial');
    for (const t of texts) {
      const out = u.tpl(t);
      expect(out, t).not.toMatch(/\{\w+:/);
      expect(out, t).not.toMatch(METRIC);
    }
  });

  it('has no hard-coded metric units at all (they come from tokens)', () => {
    // Unit tokens such as {ha:10} are the allowed way to quote a unit; strip them before checking.
    for (const t of texts) expect(t.replace(/\{\w+:[^}]*\}/g, ''), t).not.toMatch(METRIC);
  });
});

describe('no stray hard-coded units in UI modules', () => {
  const raw = import.meta.glob(['../src/ui/*.ts', '../src/main.ts', '../src/scene/seeds.ts', '../src/sim/hazards.ts'],
    { query: '?raw', import: 'default', eager: true }) as Record<string, string>;
  const files = Object.keys(raw).filter((f) => !f.endsWith('/units.ts'));
  const STRAY = /(?<![.\w])(km|ha|mph)\b|km\/h|\d\s?m\b|\}\s?m\b|m\u00b2|\\u00b2|\bsq ft\b|\bft\b|\bacres\b|\bmeters?\b|\bhectares?\b/;

  /** The text inside string and template literals, with comments and `${...}` code removed. */
  function literals(src: string): string[] {
    const code = src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"`\\])\/\/.*$/gm, '$1');
    const out: string[] = [];
    for (const m of code.matchAll(/'((?:[^'\\\n]|\\.)*)'|"((?:[^"\\\n]|\\.)*)"|`((?:[^`\\]|\\.)*)`/g)) {
      const t = (m[1] ?? m[2] ?? m[3] ?? '').replace(/\$\{[^}]*\}/g, '\u0000').replace(/\{\w+:[^}]*\}/g, '\u0000');
      if (!/^[\w.\-:/]+$/.test(t)) out.push(t);
    }
    return out;
  }

  it('finds the files', () => expect(files.length).toBeGreaterThan(8));
  it('leaves the formatter module out', () => expect(Object.keys(raw).some((f) => f.endsWith('/units.ts'))).toBe(true));

  for (const f of files) {
    it(f.replace('../src/', ''), () => {
      const bad = literals(raw[f]).filter((t) => STRAY.test(t));
      expect(bad).toEqual([]);
    });
  }
});
