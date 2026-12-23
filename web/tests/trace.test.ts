// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { loadSpec, settingLeaves, DATA_NAMES } from '../scripts/spec/build';
import { mitigatedCells } from '../src/sim/mitigate';
import { todayMetrics } from '../src/sim/metrics';
import { runSimulation } from '../src/sim/model';
import { defaultParams } from '../src/sim/presets';
import type { CellData, Metrics, Params } from '../src/types';
import { ControlPanel } from '../src/ui/controls';
import { hideTip } from '../src/ui/dom';
import { setLevel } from '../src/ui/levels';
import { MetricsPanel } from '../src/ui/metrics';
import { shownInPlan } from '../src/ui/plans';
import { settingsBehind, traceBlock } from '../src/ui/trace';
import { loadBundle } from './bundle';

/** The app follows the specification: every control moves settings it describes, and every figure says what it depends on (#188). */
const spec = loadSpec();
const leaves = (p: Params): Map<string, string> => {
  const out = new Map<string, string>();
  for (const k of settingLeaves().keys()) out.set(k, JSON.stringify(k.split('.').reduce((o, part) => (o as Record<string, unknown> | undefined)?.[part], p as unknown) ?? null));
  return out;
};

beforeEach(() => localStorage.clear());
afterEach(() => { hideTip(); document.body.innerHTML = ''; setLevel('beginner'); });

describe('controls and the specification', () => {
  it('every control moves at least one setting, and every setting said to have a control is moved by one', () => {
    const d = loadBundle('boulder');
    const base = () => defaultParams(d.manifest.blueLine, d.manifest.baseline.population);
    setLevel('advanced'); // Beginner hides the part of a slider below zero
    const moved = new Set<string>(), idle: string[] = [];
    // Each control is moved in a panel of its own, from the defaults, in every plan: some act only on a plan that shows them.
    const count = (() => { const c = new ControlPanel(base(), d.manifest, () => {}, () => {}); return c.root.querySelectorAll('input, select').length; })();
    const buttons = (root: ParentNode) => [...root.querySelectorAll<HTMLButtonElement>('button[role=radio]')];
    const attempt = (act: (root: HTMLElement) => string) => {
      const p = base();
      p.mitigation.reduction = 0.5; p.retreat.flood = p.retreat.fire = p.retreat.nuisance = 0.5; p.water.on = p.street.on = p.access.on = p.rightsize.on = true;
      const c = new ControlPanel(p, d.manifest, () => {}, () => {});
      document.body.replaceChildren(c.root); // a checkbox tells no one it changed until it is on the page
      const before = leaves(p), name = act(c.root), after = leaves(p);
      const hit = [...before.keys()].filter((k) => before.get(k) !== after.get(k));
      for (const k of hit) moved.add(k);
      return { name, hit };
    };
    for (const end of ['max', 'min'] as const) for (let k = 0; k < count; k++) {
      const r = attempt((root) => {
        const e = root.querySelectorAll<HTMLInputElement | HTMLSelectElement>('input, select')[k];
        if (e instanceof HTMLSelectElement) { e.selectedIndex = e.selectedIndex ? 0 : e.options.length - 1; e.dispatchEvent(new Event('change')); }
        else if (e.type === 'checkbox') e.click();
        else { e.value = Number(e.value) === Number(e[end]) ? e[end === 'max' ? 'min' : 'max'] : e[end]; e.dispatchEvent(new Event('input')); }
        return `${e.id || e.type} ${e.closest('.slider, .toggle, label, .feature')?.textContent?.slice(0, 60) ?? ''}`;
      });
      if (!r.hit.length && end === 'max') idle.push(r.name);
    }
    // One slider sets the buffer of the nuisance chosen above it.
    const kinds = attempt((root) => String(root.querySelector<HTMLSelectElement>('#nuisance-kind')!.options.length)).name;
    for (let k = 0; k < Number(kinds); k++) attempt((root) => {
      const pick = root.querySelector<HTMLSelectElement>('#nuisance-kind')!;
      pick.selectedIndex = k;
      pick.dispatchEvent(new Event('change'));
      const s = [...root.querySelectorAll('.slider')].find((e) => /buffer/i.test(e.querySelector('label')!.textContent!) && e.closest('.feature') === pick.closest('.feature'))!.querySelector('input')!;
      s.value = s.max;
      s.dispatchEvent(new Event('input'));
      return '';
    });
    const n = attempt((root) => String(buttons(root).length)).name;
    for (let k = 0; k < Number(n); k++) attempt((root) => { buttons(root)[k].click(); return ''; });
    // Two choose what the next click or slider applies to, not a setting.
    expect(idle.filter((v) => !/^nuisance-kind|Edit centers on map/.test(v))).toEqual([]);
    const unmoved = spec.settings.filter((s) => s.control && !moved.has(s.id)).map((s) => s.id);
    // Centers placed by hand come from the map, not the panel, and Boulder has no seaport to choose.
    expect(unmoved).toEqual(['addedCenters', 'exposure.nuisance.port']);
  }, 60_000);

  it.each(['repair', 'clean', 'growth'] as const)('every slider, list and switch shown in the %s plan was measured to change it', (plan) => {
    const d = loadBundle('boulder');
    setLevel('advanced');
    const acts = new Set(spec.effects.rows.filter((r) => r.plan === plan && r.changes.length).map((r) => r.setting));
    const rowed = new Set(spec.effects.rows.map((r) => r.setting));
    const make = () => {
      const p = defaultParams(d.manifest.blueLine, d.manifest.baseline.population);
      p.plan = plan; p.mitigation.reduction = 0.5; p.retreat.flood = p.retreat.fire = p.retreat.nuisance = 0.5; p.water.on = p.street.on = p.access.on = p.rightsize.on = true;
      const c = new ControlPanel(p, d.manifest, () => {}, () => {});
      document.body.replaceChildren(c.root);
      return { p, all: [...c.root.querySelectorAll<HTMLInputElement | HTMLSelectElement>('input, select')] };
    };
    const idle: string[] = [];
    const total = make().all.length;
    for (let k = 0; k < total; k++) {
      const { p, all } = make(), e = all[k];
      if (!shownInPlan(e, plan)) continue;
      const before = leaves(p);
      if (e instanceof HTMLSelectElement) { e.selectedIndex = e.selectedIndex ? 0 : e.options.length - 1; e.dispatchEvent(new Event('change')); }
      else if (e.type === 'checkbox') e.click();
      else { e.value = Number(e.value) === Number(e.max) ? e.min : e.max; e.dispatchEvent(new Event('input')); }
      const after = leaves(p), hit = [...before.keys()].filter((s) => before.get(s) !== after.get(s));
      if (hit.length && !hit.some((s) => acts.has(s) || !rowed.has(s))) idle.push(hit.join());
    }
    // The runs are averaged outside the measurement, and the slider that gathers new buildings changes only the drawing. In a new city the 15-minute switch
    // carries a note that it changes nothing, and street space acts only on the superblock pattern, which its note says.
    const noted = ['growth.runs', 'concentration', ...(plan === 'repair' ? [] : ['access.on', 'street.on', 'street.reclaim'])];
    expect(idle.filter((s) => !noted.includes(s))).toEqual([]);
  }, 60_000);
});

describe('what a figure depends on', () => {
  it('names data that really moves it: scrambling any field it does not name leaves today\u2019s figure alone', () => {
    const named = new Map(spec.outputs.filter((o) => o.id.startsWith('metric:')).map((o) => [o.id.slice(7), new Set(o.data!.map((f) => DATA_NAMES[f]))]));
    const plain = (f: string) => DATA_NAMES[f] ?? DATA_NAMES[f.replace(/_max$/, '_min')];
    for (const slug of ['boulder', 'tempe']) {
      const d = loadBundle(slug), p = defaultParams(d.manifest.blueLine, d.manifest.baseline.population);
      const today = (x: CellData) => todayMetrics(mitigatedCells(x, p), p) as unknown as Record<string, number>;
      const base = today(d);
      for (const [f, a] of Object.entries(d.fields as unknown as Record<string, Float32Array>)) {
        if (!ArrayBuffer.isView(a) || f === 'city') continue;
        const mixed = a.slice();
        for (let i = 0; i < a.length; i++) mixed[i] = a[(i * 7919) % a.length];
        const now = today({ ...d, fields: { ...d.fields, [f]: mixed } });
        for (const [m, names] of named) if (Math.abs((now[m] ?? 0) - (base[m] ?? 0)) > 1e-6 * Math.abs(base[m] ?? 0) + 1e-9)
          expect(names.has(plain(f)), `${m} depends on ${f}, which spec/outputs.json does not say`).toBe(true);
      }
    }
  }, 60_000);

  it('every figure in the panel can be traced, from its own button', () => {
    const d = loadBundle('boulder'), p = defaultParams(d.manifest.blueLine, d.manifest.baseline.population);
    p.water.on = true;
    p.mitigation.reduction = 0.5;
    const panel = new MetricsPanel('');
    panel.changedSettings = () => new Set(['profile.intensity', 'network.beta']);
    document.body.append(panel.root);
    panel.update(runSimulation(d, p));
    setLevel('advanced');
    const about = (label: string) => panel.root.querySelector<HTMLButtonElement>(`button.info[aria-label="About ${label}"]`)!;
    about('Homes').click();
    const tip = document.getElementById('cm-tip')!;
    expect(tip.textContent).toContain('Measured from: residents by block.');
    expect(tip.textContent).toContain('You changed: Intensity.');
    expect(tip.textContent).toMatch(/\d+ settings can change it in this plan/);
    // Every one of the panel's own figures has a trace, and the figure's help comes with it.
    for (const sel of ['.tile', '.meters .meter', '.fifteen .meter', '.risks:not(.water-stats) tbody tr', '.water-stats tbody tr']) for (const row of panel.root.querySelectorAll(sel)) {
      const b = row.querySelector<HTMLButtonElement>('button.info');
      if (!b || row.closest('.who-retreats, .compare-block')) continue;
      b.click();
      expect(tip.querySelector('.trace'), row.textContent!.slice(0, 40)).not.toBeNull();
      b.click();
    }
    // At Beginner the explanation stays short.
    setLevel('beginner');
    about('Homes').click();
    expect(tip.querySelector('.trace')).toBeNull();
  });

  it('covers every figure of the specification', () => {
    const keys = Object.keys(runSimulation(loadBundle('boulder'), defaultParams(1800, 100_000)).proposed) as (keyof Metrics)[];
    for (const k of keys) expect(traceBlock(`metric:${k}`, 'repair', new Set()), k).not.toBeNull();
    expect(settingsBehind('metric:walkShedShare', 'repair').get('Step 5')!.map((v) => v.label)).toContain('Height limit');
    // One control for three counts is named once.
    expect(settingsBehind('metric:walkShedShare', 'repair').get('Step 3')!.filter((v) => v.label === 'Number of centers')).toHaveLength(1);
  });
});
