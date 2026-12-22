import { describe, expect, it } from 'vitest';
import { defaultParams, PROFILES, targetFloor, targetRange } from '../src/sim/presets';
import {
  DEFAULT_PROFILE, HASH_KEY, SETTINGS, type ShareContext, type ShareState, applyParams, buildLink, cameraMoved, decodeState, diffParams,
  encodeState, flatten, recipeOfSlug,
} from '../src/share';
import { LEVELS } from '../src/ui/levels';

const ctx: ShareContext = { targetMax: targetRange(105_000).max, targetMin: targetFloor(105_000), width: 20_000, height: 18_000 };
const defaults = () => defaultParams(1700, 105_000);
const base = (): ShareState => ({ params: {} });

describe('the settings table', () => {
  it('has a row for every setting the model reads, and no row for one that is gone', () => {
    const d = flatten(defaults());
    const missing = Object.keys(d).filter((k) => !(k in SETTINGS));
    expect(missing).toEqual([]);
    const gone = Object.keys(SETTINGS).filter((k) => !(k in d) && k !== 'growth.manual');
    expect(gone).toEqual([]);
  });

  it('keeps the experience level codes in step with the app', () => {
    for (const l of LEVELS) expect(decodeState(encodeState({ params: {}, level: l }), ctx)?.level).toBe(l);
  });
});

describe('encode and decode', () => {
  it('give an unchanged view no hash at all, and a short link', () => {
    expect(encodeState(base())).toBe('');
    expect(diffParams(defaults(), defaults())).toEqual({});
    const link = buildLink('https://example.org/CityMorph/app/?x=1#old', 'boulder', base());
    expect(link).toBe('https://example.org/CityMorph/app/?city=boulder');
  });

  it('round trips a modified view exactly', () => {
    const p = defaults();
    p.plan = 'clean';
    p.targetResidents = 12_000;
    p.penalties.flood.weight = 0.4;
    p.penalties.slope.buffer = 22;
    p.network.generator = 'slime';
    p.network.budgetKm = 40;
    p.exposure.flood = '500yr';
    p.retreat.fire = 0.5;
    p.clean.pattern = 'voronoi';
    p.clean.bearing = -12;
    p.growth.manual = [{ x: 1000, y: 2000, core: true }, { x: 5000.5, y: 6000, core: false }];
    p.excludedCenters = ['a3', 'c1204'];
    const state: ShareState = {
      params: diffParams(p, defaults()), profile: 'transit_corridor_city', layer: 'hazards', today: true, level: 'advanced',
      camera: { x: 8000, y: 9000, bearing: 135.5, tilt: 52.3, distance: 6200 },
      live: { osmType: 'relation', osmId: 112345, name: 'Golden' },
    };
    const hash = encodeState(state);
    expect(hash.startsWith(`${HASH_KEY}=`)).toBe(true);
    expect(hash).toMatch(/^v1=[A-Za-z0-9_-]+$/); // URL safe: no padding, plus or slash
    const back = decodeState(`#${hash}`, ctx);
    expect(back).toEqual(state);
    const applied = defaults();
    applyParams(applied, back!.params);
    expect(applied).toEqual(p);
    // Encoding the decoded state again gives the same text.
    expect(encodeState(back!)).toBe(hash);
  });

  it('keeps a handful of changed settings under 300 characters', () => {
    const p = defaults();
    p.plan = 'growth'; p.targetResidents = 20_000; p.penalties.flood.weight = 0.2; p.network.generator = 'fourstep';
    const s: ShareState = { params: diffParams(p, defaults()), layer: 'change', camera: { x: 1, y: 2, bearing: 10, tilt: 40, distance: 5000 } };
    expect(buildLink('https://example.org/', 'boulder', s).length).toBeLessThan(300);
  });

  it('leaves out the default profile, and carries the zones layer (zones is no longer the Beginner default, #133)', () => {
    expect(encodeState({ params: {}, profile: DEFAULT_PROFILE })).toBe('');
    const hash = encodeState({ params: {}, profile: DEFAULT_PROFILE, layer: 'zones' });
    expect(decodeState(hash, ctx)?.layer).toBe('zones');
  });

  it('an old link, written when zones was the default and left out of links, decodes with no layer', () => {
    const old = `v1=${btoa(JSON.stringify({ u: 'i' })).replace(/=/g, '')}`;
    const s = decodeState(old, ctx);
    expect(s?.level).toBe('intermediate');
    expect(s?.layer).toBeUndefined(); // the app reads "no layer" in a link as zones
  });

  it('carries the same state for the same input every time', () => {
    const s: ShareState = { params: { 'penalties.flood.weight': 0.4, maxStories: 8 }, layer: 'sectors' };
    expect(encodeState(s)).toBe(encodeState(structuredClone(s)));
  });

  it('survives non-ASCII place names', () => {
    const s: ShareState = { params: {}, live: { osmType: 'relation', osmId: 7, name: 'Cañon City, \u6771\u4eac' } };
    expect(decodeState(encodeState(s), ctx)?.live?.name).toBe('Cañon City, \u6771\u4eac');
  });
});

describe('unknown and corrupt input', () => {
  const enc = (o: unknown) => `v1=${btoa(JSON.stringify(o)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')}`;

  it('ignores a hash that is not ours, empty or corrupt, without throwing', () => {
    for (const h of ['', '#', '#section', '#v2=abc', '#v1=', '#v1=!!!notbase64', '#v1=e30', '#v1=bnVsbA', '#v1=WzEsMl0', `#v1=${'A'.repeat(50_000)}`]) {
      const s = decodeState(h, ctx);
      if (s) expect(s.params).toEqual({});
    }
    expect(decodeState('#v1=!!!notbase64', ctx)).toBeNull();
    expect(decodeState('#v2=eyJwIjp7fX0', ctx)).toBeNull();
    expect(decodeState('', ctx)).toBeNull();
    expect(decodeState(`#v1=${'A'.repeat(50_000)}`, ctx)).toBeNull();
    // Valid base64 but not UTF-8 JSON.
    expect(decodeState('#v1=_-_-', ctx)).toBeNull();
  });

  it('ignores unknown keys and settings, and keeps the rest', () => {
    const s = decodeState(`#${enc({ p: { 'penalties.flood.weight': 0.3, 'nope.nothing': 5, __proto__: { x: 1 }, constructor: 1 }, zzz: 1, f: 'no_such_profile', l: 'rainbow', u: 'x' })}`, ctx)!;
    expect(s.params).toEqual({ 'penalties.flood.weight': 0.3 });
    expect(s.profile).toBeUndefined();
    expect(s.layer).toBeUndefined();
    expect(s.level).toBeUndefined();
    expect(({} as Record<string, unknown>).x).toBeUndefined(); // no prototype pollution
  });

  it('drops values of the wrong type or an unknown choice', () => {
    const s = decodeState(`#${enc({ p: {
      plan: 'moon', maxStories: 'tall', calibrateCensus: true /* removed when residents came from the Census: old links still open */, 'network.generator': 'teleport', 'growth.model': 'gravity',
      'penalties.flood.weight': null, 'clean.bearing': 'north', excludedCenters: 'a1', targetResidents: NaN,
    } })}`, ctx)!;
    expect(s.params).toEqual({ 'growth.model': 'gravity' });
  });

  it('clamps numbers to the control\u2019s range, and rounds whole-number controls', () => {
    const s = decodeState(`#${enc({ p: {
      'penalties.flood.weight': 7, 'penalties.flood.buffer': -50, maxStories: 99.6, 'network.budgetKm': 100_000,
      'network.beta': 0, 'clean.bearing': 200, 'clean.jobsPerHome': null, targetResidents: 1e12, 'growth.seeds': 0.2,
      'exposure.noise': 1e9, 'profile.transit': 0,
    }, c: [-5000, 99_999_999, 725, 120, 1e9] })}`, ctx)!;
    expect(s.params).toEqual({
      'penalties.flood.weight': 1, 'penalties.flood.buffer': 0, maxStories: 10, 'network.budgetKm': 300, 'network.beta': 1,
      'clean.bearing': 45, 'clean.jobsPerHome': null, targetResidents: ctx.targetMax, 'growth.seeds': 1, 'exposure.noise': 80, 'profile.transit': 0.6,
    });
    expect(s.camera).toEqual({ x: 0, y: ctx.height, bearing: 5, tilt: 80, distance: 20_000 * 2.2 });
  });

  it('limits lists, and keeps only well-formed center ids and seeds', () => {
    const ids = Array.from({ length: 200 }, (_, i) => `a${i}`);
    const seeds = Array.from({ length: 40 }, (_, i) => ({ x: i * 1e6, y: -3, core: i === 0 }));
    const s = decodeState(`#${enc({ p: { excludedCenters: ['a1', 'a1', '<script>', 3, 'c9'], 'growth.manual': [...seeds, 'x', null] } })}`, ctx)!;
    expect(s.params.excludedCenters).toEqual(['a1', 'c9']);
    const manual = s.params['growth.manual'] as { x: number; y: number }[];
    expect(manual.length).toBe(16);
    expect(manual.every((m) => m.x >= 0 && m.x <= ctx.width && m.y === 0)).toBe(true);
    expect(cleanIds(ids)).toBe(64);
  });

  it('ignores a malformed camera or live recipe', () => {
    const s = decodeState(`#${enc({ c: [1, 2, 3], b: ['x', 5, 'n'] })}`, ctx)!;
    expect(s.camera).toBeUndefined();
    expect(s.live).toBeUndefined();
    expect(decodeState(`#${enc({ b: ['r', -4, 'n'] })}`, ctx)!.live).toBeUndefined();
    expect(decodeState(`#${enc({ c: [1, 2, 3, 4, 'x'] })}`, ctx)!.camera).toBeUndefined();
  });

  it('accepts every profile the app has', () => {
    for (const k of Object.keys(PROFILES)) expect(decodeState(encodeState({ params: {}, profile: k, layer: 'sectors' }), ctx)?.profile ?? DEFAULT_PROFILE).toBe(k);
  });
});

function cleanIds(ids: string[]): number {
  const s = decodeState(`#v1=${btoa(JSON.stringify({ p: { excludedCenters: ids } })).replace(/=+$/, '')}`, ctx)!;
  return (s.params.excludedCenters as string[]).length;
}

describe('applying a state', () => {
  it('writes into the existing nested objects, so controls that hold them see the change', () => {
    const p = defaults();
    const flood = p.penalties.flood, net = p.network;
    applyParams(p, { 'penalties.flood.weight': 0.1, 'network.generator': 'slime', 'growth.manual': [{ x: 1, y: 2, core: true }] });
    expect(p.penalties.flood).toBe(flood);
    expect(p.network).toBe(net);
    expect(flood.weight).toBe(0.1);
    expect(net.generator).toBe('slime');
    expect(p.growth.manual).toHaveLength(1);
  });

  it('treats a growth plan without hand-placed seeds as the default', () => {
    const p = defaults();
    p.growth.manual = [];
    expect(diffParams(p, defaults())).toEqual({});
    p.growth.manual = null;
    expect(diffParams(p, defaults())).toEqual({});
  });
});

describe('live cities', () => {
  it('reads the place back out of a live slug', () => {
    expect(recipeOfSlug('live-r112345', 'Golden')).toEqual({ osmType: 'relation', osmId: 112345, name: 'Golden' });
    expect(recipeOfSlug('live-w9')?.osmType).toBe('way');
    expect(recipeOfSlug('boulder')).toBeNull();
    expect(recipeOfSlug('live-rabc')).toBeNull();
    expect(recipeOfSlug('live-r1; drop')).toBeNull();
  });
});

describe('camera', () => {
  it('counts a move only beyond what a link keeps', () => {
    const a = { x: 100, y: 100, bearing: 359.8, tilt: 40, distance: 5000 };
    expect(cameraMoved(a, { ...a, x: 105, bearing: 0.1 })).toBe(false);
    expect(cameraMoved(a, { ...a, bearing: 3 })).toBe(true);
    expect(cameraMoved(a, { ...a, distance: 5100 })).toBe(true);
  });
});

describe('centers edited by hand (#162)', () => {
  const enc = (o: unknown) => `v1=${btoa(JSON.stringify(o)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')}`;
  it('round trips the centers placed by hand, the tier choices and the dropped centers', () => {
    const p = defaults();
    p.addedCenters = [{ x: 1000.5, y: 2000, tier: 'town' }, { x: 5000, y: 6000.3, tier: 'core' }];
    p.centerTiers = { a3: 'core', c1204: 'neighborhood', n77: 'town' };
    p.excludedCenters = ['a1', 'n12'];
    const state: ShareState = { params: diffParams(p, defaults()) };
    expect(Object.keys(state.params).sort()).toEqual(['addedCenters', 'centerTiers', 'excludedCenters']);
    const back = decodeState(`#${encodeState(state)}`, ctx);
    expect(back).toEqual(state);
    const applied = defaults();
    applyParams(applied, back!.params);
    expect(applied.addedCenters).toEqual(p.addedCenters);
    expect(applied.centerTiers).toEqual(p.centerTiers);
    expect(applied.excludedCenters).toEqual(p.excludedCenters);
    expect(diffParams(applied, defaults())).toEqual(state.params);
  });

  it('adds nothing to a link with no edits', () => {
    expect(diffParams(defaults(), defaults())).toEqual({});
  });

  it('clamps and filters what a link carries', () => {
    const raw = {
      p: {
        addedCenters: [{ x: -5, y: 99999, tier: 'town' }, { x: 1, y: 2, tier: 'castle' }, { x: 'a', y: 1, tier: 'core' }, null, ...Array(30).fill({ x: 10, y: 10, tier: 'core' })],
        centerTiers: { a1: 'core', 'x9': 'town', c2: 'castle', n5: 'neighborhood' },
      },
    };
    const s = decodeState(`#${enc(raw)}`, ctx)!;
    const added = s.params.addedCenters as { x: number; y: number; tier: string }[];
    expect(added[0]).toEqual({ x: 0, y: ctx.height, tier: 'town' });
    expect(added.length).toBe(13); // only the first 16 entries are read, and 3 of them are not centers
    expect(s.params.centerTiers).toEqual({ a1: 'core', n5: 'neighborhood' });
    expect(decodeState(`#${enc({ p: { addedCenters: 'x', centerTiers: [1] } })}`, ctx)!.params).toEqual({});
  });

  it('keeps hand-placed growth seeds in growth.manual, so a link from before still opens with them', () => {
    // A link as #92 wrote it: no addedCenters, no centerTiers.
    const old = { p: { plan: 'growth', 'growth.manual': [{ x: 1000, y: 2000, core: true }, { x: 5000, y: 6000, core: false }], excludedCenters: ['a2'] } };
    const s = decodeState(`#${enc(old)}`, ctx)!;
    const applied = defaults();
    applyParams(applied, s.params);
    expect(applied.plan).toBe('growth');
    expect(applied.growth.manual).toEqual(old.p['growth.manual']);
    expect(applied.excludedCenters).toEqual(['a2']);
    expect(applied.addedCenters).toEqual([]);
    expect(applied.centerTiers).toEqual({});
  });
});
