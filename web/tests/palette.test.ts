// @vitest-environment jsdom
// The app's color rule (#109, #133): red means removal or loss only; green means new development.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  CHANGE_RAMP, DOMAIN_COLORS, FOOTPRINT_RAMP, HAZARD_FIRE_RAMP, HAZARD_FLOOD, HAZARD_NUISANCE, LOSS_RAMP, NEW_GREEN, PENALTY_RAMP,
  PARKING_RGB, GREENWAY_RGB, SECTOR_COLORS, SITING_RAMP, SUIT_RAMP, TIER_COLORS, WATER, ZONE_COLORS, GENERATOR_COLORS,
  ACCESS_RAMP, FREQUENT_NEUTRAL, TRANSIT_NEUTRAL, TRANSIT_ROUTE_COLORS, frequentColor, STREET_CALM_RGB, STREET_FILTER, STREET_PERIMETER, STREET_RECLAIM_RGB, TIER_RGB,
} from '../src/scene/palette';
import { WATER_NET } from '../src/scene/overlays';
import { USE_SHADE } from '../src/scene/landUse';
import { PROFILE_CARDS } from '../src/ui/scenarios';
import { defaultMapMode } from '../src/ui/levels';

type RGB = [number, number, number];
const hexRgb = (h: string): RGB => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16)) as RGB;
const rgbHex = (c: RGB) => '#' + c.map((v) => Math.round(Math.min(255, Math.max(0, v))).toString(16).padStart(2, '0')).join('');

/** Hue (degrees), saturation and lightness (0-1) of an sRGB color. */
function hsl([r, g, b]: RGB): { h: number; s: number; l: number } {
  const R = r / 255, G = g / 255, B = b / 255;
  const mx = Math.max(R, G, B), mn = Math.min(R, G, B), d = mx - mn, l = (mx + mn) / 2;
  if (d === 0) return { h: 0, s: 0, l };
  const s = d / (1 - Math.abs(2 * l - 1));
  const h = mx === R ? ((G - B) / d + 6) % 6 : mx === G ? (B - R) / d + 2 : (R - G) / d + 4;
  return { h: h * 60, s, l };
}

/** Red family: vermilion through crimson and maroon (hue under 20 or over 330 degrees), clearly colored, not near white or black. */
export function isRedFamily(c: RGB): boolean {
  const { h, s, l } = hsl(c);
  return s > 0.25 && l > 0.1 && l < 0.92 && (h < 20 || h > 330);
}

// OKLab dE and the Machado color-vision-deficiency transforms, as in the dataviz validator.
const lin = (v: number) => { const c = v / 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; };
function oklab(c: RGB): RGB {
  const [r, g, b] = c.map(lin);
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return [0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s, 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s];
}
const dE = (a: RGB, b: RGB) => 100 * Math.hypot(...oklab(a).map((v, i) => v - oklab(b)[i]));
const MACHADO: Record<'protan' | 'deutan', number[][]> = {
  protan: [[0.152286, 1.052583, -0.204868], [0.114503, 0.786281, 0.099216], [-0.003882, -0.048116, 1.051998]],
  deutan: [[0.367322, 0.860646, -0.227968], [0.280085, 0.672501, 0.047413], [-0.01182, 0.04294, 0.968881]],
};
const toSrgb = (v: number) => 255 * (v <= 0.0031308 ? 12.92 * v : 1.055 * Math.max(v, 0) ** (1 / 2.4) - 0.055);
function simulate(c: RGB, kind: 'protan' | 'deutan'): RGB {
  const l = c.map(lin), M = MACHADO[kind];
  return M.map((row) => toSrgb(Math.min(1, Math.max(0, row[0] * l[0] + row[1] * l[1] + row[2] * l[2])))) as RGB;
}

const ordered = (r: Record<number, string>) => Object.keys(r).map(Number).sort((a, b) => a - b).map((k) => hexRgb(r[k]));

describe('color rule: no red outside removal and loss', () => {
  const named: Record<string, RGB[]> = {
    zones: ordered(ZONE_COLORS),
    sectors: ordered(SECTOR_COLORS),
    domains: ordered(DOMAIN_COLORS),
    'center tiers': Object.values(TIER_COLORS).map(hexRgb),
    'new-building green': [hexRgb(NEW_GREEN)],
    'change ramp (added)': CHANGE_RAMP,
    'new-building shades': (Object.values(USE_SHADE) as number[]).map((k) => hexRgb(NEW_GREEN).map((v) => Math.min(255, v * k)) as RGB),
    'penalty ramp': PENALTY_RAMP,
    'suitability ramp': SUIT_RAMP,
    'siting ramp': SITING_RAMP,
    'footprint ramp': FOOTPRINT_RAMP,
    'wildfire ramp': HAZARD_FIRE_RAMP,
    'flood and nuisance': [...Object.values(HAZARD_FLOOD), HAZARD_NUISANCE],
    'greenway, parking, water': [GREENWAY_RGB, PARKING_RGB, hexRgb(WATER)],
    'transit lines': Object.values(GENERATOR_COLORS).map(hexRgb),
    'transit route colors (#158)': [...TRANSIT_ROUTE_COLORS, TRANSIT_NEUTRAL].map(hexRgb),
    // Today's frequent transit (#159): every agency color, red ones included, comes out of the mapping without a red.
    'frequent transit lines': [FREQUENT_NEUTRAL, ...[
      '#ff0000', '#e31837', '#c8102e', '#d62828', '#b22222', '#ff4500', '#800000', '#dc143c', '#e60012', '#cc3366', '#ee0079',
      '#0070c0', '#00a651', '#ffd100', '#f58220', '#6f2da8', '#00a3e0', '#222222', '#ffffff', '',
    ].map((c) => frequentColor(c || null))].map(hexRgb),
    // The overlays (#126-#129). Right-sizing's transform tier (3) is where residents leave, so it is not checked here.
    'access ramp': ACCESS_RAMP,
    'water network': [WATER_NET.corridor, ...WATER_NET.line, WATER_NET.storage],
    'street space': [STREET_CALM_RGB, STREET_RECLAIM_RGB, hexRgb(STREET_FILTER),
      STREET_PERIMETER.match(/\d+/g)!.slice(0, 3).map(Number) as RGB],
    'right-sizing stabilize and reinvent': [TIER_RGB[1], TIER_RGB[2]],
  };
  for (const [name, colors] of Object.entries(named))
    it(`${name} has no red-family color`, () => {
      const bad = colors.filter(isRedFamily).map(rgbHex);
      expect(bad, `red-family colors in ${name}`).toEqual([]);
    });

  it('the loss ramp is the red one (the detector sees red where red belongs)', () => {
    expect(LOSS_RAMP.slice(1).every(isRedFamily)).toBe(true);
    expect(isRedFamily(hexRgb('#c0392f'))).toBe(true); // the old T5
    expect(isRedFamily(hexRgb('#7a2348'))).toBe(true); // the old T6 (maroon)
  });

  it('the added green is green, and the zone and sector open-land olive is a different green', () => {
    const add = hsl(hexRgb(NEW_GREEN)), olive = hsl(hexRgb(ZONE_COLORS[1]));
    expect(add.h).toBeGreaterThan(140);
    expect(add.h).toBeLessThan(175);
    expect(Math.abs(add.h - olive.h)).toBeGreaterThan(40);
    expect(dE(hexRgb(NEW_GREEN), hexRgb(ZONE_COLORS[1]))).toBeGreaterThan(10);
  });

  it('no color in the scenario card art is red, except the removal ghosts (the loss red)', () => {
    const loss = rgbHex(LOSS_RAMP[2]);
    for (const card of Object.values(PROFILE_CARDS)) {
      const colors = [...card.art.matchAll(/#[0-9a-fA-F]{6}\b/g)].map((m) => m[0].toLowerCase());
      for (const c of colors) if (c !== loss) expect(isRedFamily(hexRgb(c)), `${card.id} ${c}`).toBe(false);
      // A card that draws the loss red draws it as dashed ghosts (removal), never as a solid block.
      if (colors.includes(loss)) expect(card.art).toMatch(/stroke="#d24626"[^>]*stroke-dasharray/);
    }
  });

  it('every card draws new building in the green family', () => {
    for (const card of Object.values(PROFILE_CARDS)) expect(card.art, card.id).toMatch(/#2a9670|#0a5c47|#8fd0a6/);
  });

  it('center markers (tier dots, labels and seeds in style.css) are the tier colors and never red', () => {
    const css = readFileSync(resolve(process.cwd(), 'src/style.css'), 'utf8');
    for (const tier of ['core', 'town', 'neighborhood'] as const) {
      const rule = css.match(new RegExp(`\\.tier-${tier} \\.dot, \\.tier-${tier} \\.cl-dot \\{ background: (#[0-9a-f]{6})`))?.[1];
      expect(rule, tier).toBe(TIER_COLORS[tier]);
    }
    const seed = css.match(/\.seed-marker\.core \.sm-dot \{ background: (#[0-9a-f]{6})/)?.[1];
    expect(seed).toBeTruthy();
    expect(isRedFamily(hexRgb(seed!))).toBe(false);
  });

  it('the UI accent and brand colors are not red', () => {
    const css = readFileSync(resolve(process.cwd(), 'src/style.css'), 'utf8');
    expect(isRedFamily(hexRgb(css.match(/--accent: (#[0-9a-f]{6})/)![1]))).toBe(false);
    for (const c of css.match(/\.brand-mark \{[^}]*\}/)![0].match(/#[0-9a-f]{6}/g)!) expect(isRedFamily(hexRgb(c)), c).toBe(false);
  });
});

describe('zone and sector ramps stay legible (the dataviz validator thresholds)', () => {
  const adjacent = (name: string, colors: RGB[]) => {
    it(`${name}: adjacent classes clear normal-vision dE 15 and CVD dE 13`, () => {
      for (let i = 0; i + 1 < colors.length; i++) {
        const a = colors[i], b = colors[i + 1];
        expect(dE(a, b), `${rgbHex(a)} / ${rgbHex(b)} normal`).toBeGreaterThanOrEqual(15);
        for (const kind of ['protan', 'deutan'] as const)
          expect(dE(simulate(a, kind), simulate(b, kind)), `${rgbHex(a)} / ${rgbHex(b)} ${kind}`).toBeGreaterThanOrEqual(13);
      }
    });
  };
  adjacent('zones', ordered(ZONE_COLORS));
  adjacent('sectors', ordered(SECTOR_COLORS));
});

describe('transit route colors (#158) stay apart', () => {
  // Six hues and a neutral cannot all be far apart for every viewer, so the bar is dE 10 (the zone ramps' is 13 to 15,
  // for neighbors only), and each route also carries its label.
  const colors = [...TRANSIT_ROUTE_COLORS, TRANSIT_NEUTRAL].map(hexRgb);
  it('every pair clears dE 10 for normal vision, protanopia and deuteranopia', () => {
    for (let i = 0; i < colors.length; i++) for (let j = i + 1; j < colors.length; j++) {
      expect(dE(colors[i], colors[j]), `${rgbHex(colors[i])} / ${rgbHex(colors[j])} normal`).toBeGreaterThanOrEqual(10);
      for (const kind of ['protan', 'deutan'] as const)
        expect(dE(simulate(colors[i], kind), simulate(colors[j], kind)), `${rgbHex(colors[i])} / ${rgbHex(colors[j])} ${kind}`).toBeGreaterThanOrEqual(10);
    }
  });
  it('the neutral is apart from today\u2019s frequent-transit gray', () => {
    expect(dE(hexRgb(TRANSIT_NEUTRAL), hexRgb(FREQUENT_NEUTRAL))).toBeGreaterThan(10);
  });
});

describe('default map', () => {
  it('Beginner opens on the change map (green added, red removed); the other levels on the zones', () => {
    expect(defaultMapMode('beginner')).toBe('change');
    expect(defaultMapMode('intermediate')).toBe('zones');
    expect(defaultMapMode('advanced')).toBe('zones');
  });
});
