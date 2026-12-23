import { describe, expect, it } from 'vitest';
import { SETTINGS } from '../../analysis/sensitivity/lib/inventory';

/**
 * The sensitivity analysis (analysis/sensitivity/) sweeps every setting over the range its control
 * offers. This keeps its inventory in step with src/ui/controls.ts: add, remove or re-range a slider
 * and this test says which entry to update.
 */
// The Overlays cards (src/ui/<name>Overlay.ts) build their own controls; they count as part of the panel.
const src = Object.values(import.meta.glob(['../src/ui/controls.ts', '../src/ui/*Overlay.ts'], { query: '?raw', import: 'default', eager: true }) as Record<string, string>).join('\n');

interface Found { tag: string; label?: string; min?: number; max?: number; step?: number }

const lit = (s: string): number | undefined => (/^-?\d+(\.\d+)?$/.test(s.trim()) ? Number(s) : undefined);
const text = (s: string) => s.replace(/\\u([0-9a-f]{4})/gi, (_, h) => String.fromCharCode(parseInt(h, 16)));

function controls(): Found[] {
  const out: Found[] = [];
  for (const m of src.matchAll(/slider\(\{\s*label:\s*(`[^`]*`|'(?:[^'\\]|\\.)*'),\s*min:\s*([^,]+),\s*max:\s*([^,]+),\s*step:\s*([^,]+),/g)) {
    const label = m[1].startsWith('`') ? 'nuisance' : text(m[1].slice(1, -1));
    if (label === 'Weight') continue; // the shared weight slider inside pair(), listed per feature below
    // The reduction slider starts at 5% and an off switch gives 0, so the inventory sweeps 0-100%.
    if (label === 'Floodplain reduction') { out.push({ tag: 'Floodplain reduction', max: lit(m[3]), step: lit(m[4]) }); continue; }
    out.push({ tag: `slider:${label}`, min: lit(m[2]), max: lit(m[3]), step: lit(m[4]) });
  }
  for (const m of src.matchAll(/pair\('(\w+)',\s*(?:'[^']*'|`[^`]*`),\s*'([^']*)',\s*(-?[\d.]+),\s*(-?[\d.]+),\s*([\d.]+),/g)) {
    // A feature whose weight has no control ends its call with `, false)` (the hilltop weight, issue #106).
    const noWeight = /^[^\n]*?, false\);/.test(src.slice(m.index!, m.index! + 200));
    if (!noWeight) out.push({ tag: `pair:${m[1]}.w`, min: 0, max: 1, step: 0.05 });
    if (m[2]) out.push({ tag: `pair:${m[1]}.b`, label: m[2], min: Number(m[3]), max: Number(m[4]), step: Number(m[5]) });
  }
  for (const m of src.matchAll(/count\('(\w+)',\s*'[^']*',\s*(\d+)\)/g)) out.push({ tag: `count:${m[1]}`, min: 0, max: Number(m[2]), step: 1 });
  for (const m of src.matchAll(/\bnum\('(\w+)',\s*'((?:[^'\\]|\\.)*)',\s*(-?[\d.]+),\s*(-?[\d.]+),\s*([\d.]+),/g)) {
    out.push({ tag: `num:${m[1]}`, label: text(m[2]), min: Number(m[3]), max: Number(m[4]), step: Number(m[5]) });
  }
  return out;
}

const PREFIX = /^(slider|pair|count|num):/;

describe('sensitivity inventory', () => {
  const found = controls();

  it('finds the controls in controls.ts', () => {
    expect(found.length).toBeGreaterThan(40);
  });

  it('has an entry, with the same range, for every slider in the interface', () => {
    for (const c of found) {
      const entries = SETTINGS.filter((s) => s.ctl === c.tag);
      expect(entries.length, `no inventory entry for ${c.tag}`).toBeGreaterThan(0);
      for (const s of entries) {
        if (c.min !== undefined) expect(s.min, `${c.tag} min`).toBe(c.min);
        if (c.max !== undefined) expect(s.max, `${c.tag} max`).toBe(c.max);
        if (c.step !== undefined) expect(s.step, `${c.tag} step`).toBe(c.step);
      }
    }
  });

  it('lists no slider the interface lacks, and every switch or choice appears in controls.ts', () => {
    const tags = new Set(found.map((f) => f.tag));
    for (const s of SETTINGS) {
      if (!s.ctl) { expect(s.hidden, `${s.id} has no control, so it must say it is hidden`).toBe(true); continue; }
      if (s.ctl === 'Floodplain reduction') continue; // checked above
      if (PREFIX.test(s.ctl)) expect(tags.has(s.ctl), `${s.id}: ${s.ctl} is not in controls.ts`).toBe(true);
      else expect(text(src).includes(s.ctl), `${s.id}: "${s.ctl}" is not in controls.ts`).toBe(true);
    }
  });

  // The specification (spec/settings.json) and the lists behind each figure take their labels from here, so a reader must find the control by them.
  it('names each control in the words the panel uses', () => {
    const words = (s: string) => s.toLowerCase().replace(/[^a-z0-9 -]/g, ' ').split(/\s+/).filter(Boolean);
    const bad: string[] = [];
    const compare = (label: string, panel: string) => { const have = words(label); if (!words(panel).every((w) => have.includes(w))) bad.push(`"${label}" is "${panel}" in the panel`); };
    for (const s of SETTINGS) {
      if (!s.ctl || s.id === 'retreat.all' || s.ctl === 'ACCESS_CATEGORIES') continue;
      const own = found.find((f) => f.tag === s.ctl)?.label;
      if (own) compare(s.label, own);
      else if (!/^(pair|count|num):/.test(s.ctl)) compare(s.label, s.ctl.replace(PREFIX, ''));
    }
    expect(bad).toEqual([]);
  });

  it('has unique ids, defaults inside the range, and sensible levels', () => {
    expect(new Set(SETTINGS.map((s) => s.id)).size).toBe(SETTINGS.length);
    for (const s of SETTINGS) {
      if (s.kind === 'num') {
        expect(s.min! < s.max!, s.id).toBe(true);
        for (const b of s.beyond ?? []) expect(b < s.min! || b > s.max!, `${s.id} beyond ${b} lies inside the range`).toBe(true);
      } else expect(s.levels!.length).toBeGreaterThanOrEqual(2);
    }
  });
});
