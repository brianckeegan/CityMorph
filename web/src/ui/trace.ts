/**
 * What a figure in the metrics panel depends on (issue #188): the data it is measured from today, and the settings that change it in the
 * plan on the map. Both come from the model specification (spec/): `npm run docs:spec` writes trace.json, where "changes" was measured by
 * moving each setting and comparing the results.
 */
import type { PlanMode } from '../types';
import { el } from './dom';
import trace from './trace.json';

interface Figure { data: string[]; repair: number[]; clean: number[]; growth: number[] }
const FIGURES = trace.figures as Record<string, Figure>;
const SETTINGS = trace.settings as [id: string, label: string, place: string][];

/** Places in the panel, in the order the panel has them. */
const PLACES = ['Plan', 'Growth model', 'Step 2', 'Step 3', 'Step 4', 'Step 5', 'Step 6', 'Overlays'];

/** The settings that change a figure in a plan, by place in the panel. Settings with one control between them count once. */
export function settingsBehind(figure: string, plan: PlanMode): Map<string, { label: string; ids: string[] }[]> {
  const out = new Map<string, { label: string; ids: string[] }[]>(PLACES.map((p) => [p, []]));
  for (const k of FIGURES[figure]?.[plan] ?? []) {
    const [id, label, place] = SETTINGS[k], list = out.get(place)!;
    const same = list.find((v) => v.label === label);
    if (same) same.ids.push(id); else list.push({ label, ids: [id] });
  }
  for (const [p, list] of out) if (!list.length) out.delete(p);
  return out;
}

/** The block for a figure's explanation, or null for one the specification does not trace. `changed`: settings away from their defaults, named first. */
export function traceBlock(figure: string, plan: PlanMode, changed: ReadonlySet<string>): HTMLElement | null {
  const f = FIGURES[figure];
  if (!f) return null;
  const groups = settingsBehind(figure, plan);
  const count = [...groups.values()].reduce((a, v) => a + v.length, 0);
  const yours = [...groups.values()].flat().filter((v) => v.ids.some((id) => changed.has(id))).map((v) => v.label);
  const line = (head: string, text: string) => el('div', {}, el('span', { class: 'trace-place' }, `${head}: `), text);
  return el('div', { class: 'trace' },
    f.data.length ? line('Measured from', `${f.data.join(', ')}.`) : null,
    count && yours.length ? line('You changed', `${yours.join('; ')}.`) : null,
    el('div', { class: 'trace-head' }, count ? `${count} setting${count === 1 ? '' : 's'} can change it in this plan` : 'No setting changed it when each was tried alone in this plan.'),
    ...[...groups].map(([place, list]) => line(place, list.map((v) => v.label).join('; '))));
}
