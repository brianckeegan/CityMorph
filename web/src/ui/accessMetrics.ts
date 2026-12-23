/**
 * The 15-minute city figures in the metrics panel (issue #129): the share of residents who reach every chosen function
 * within the travel time (a headline meter, from Beginner), then each function and the land that lacks it (Intermediate).
 * Shown with the overlay off too: it only reads the plan.
 */
import type { AccessCategory, AccessResult, SimResult } from '../types';
import { ACCESS_CATEGORIES, ACCESS_LABELS } from '../sim/overlays/access';
import { attachTip, el, explainBlock, fmt, infoButton } from './dom';
import { HELP, type Help } from './help';
import { lv } from './levels';

/** `after` is null for a function the plan has no source for: the meter says so rather than showing 0%. */
function meter(label: string, help: Help, after: number | null, before: number, more: () => Node | null, extra?: string): HTMLElement {
  const bar = el('div', { class: 'meter-track' },
    el('div', { class: 'meter-fill', style: `width:${((after ?? 0) * 100).toFixed(1)}%` }),
    el('div', { class: 'meter-tick', style: `left:${(before * 100).toFixed(1)}%` }));
  const info = infoButton(help, label, more);
  const m = el('div', { class: 'meter' },
    el('div', { class: 'meter-head' }, el('span', { class: 'label-with-info' }, label, info),
      el('span', { class: 'meter-val' }, after === null ? 'not modeled' : fmt.pct(after), el('span', { class: 'muted' }, ` (today ${fmt.pct(before)})`))),
    bar, extra ? el('div', { class: 'muted gap-note' }, extra) : '', explainBlock(help));
  attachTip(m, help, info);
  return m;
}

/** How many hubs the overlay added, and how many of them get no new floor area: their services are assumed to open in what stands there. */
export function hubNote(hubs: AccessResult['hubs']): string {
  const bare = hubs.filter((h) => h.unbuilt).length;
  const added = `${hubs.length} access hub${hubs.length === 1 ? '' : 's'} added, assumed to open.`;
  if (!bare) return added;
  return `${added} ${bare} of them get${bare === 1 ? 's' : ''} no new floor area nearby.`;
}

/** The nodes for the panel, or none when the result has no access figures. */
export function accessBlock(r: SimResult, more: () => Node | null = () => null): HTMLElement[] {
  const a = r.access;
  if (!a) return [];
  const all = a.categories.length === ACCESS_CATEGORIES.length ? 'all six' : `all ${a.categories.length} chosen`;
  const head = lv('metrics.fifteen', el('div', { class: 'section-label' }, `Everyday needs within ${a.minutes} minutes${a.mode === 'bike' ? ' by bicycle' : ''}`));
  const headline = lv('metrics.fifteen', meter(`Reach ${all}`, HELP.accessAll, a.unplaced?.length ? null : a.proposed.all, a.today.all, more));
  const rows = a.categories.map((c: AccessCategory) => {
    const gap = a.proposed.missingHa[c];
    if (a.unplaced?.includes(c)) return meter(ACCESS_LABELS[c], HELP.accessCategory, null, a.today.byCategory[c], more, 'this plan does not place any');
    return meter(ACCESS_LABELS[c], HELP.accessCategory, a.proposed.byCategory[c], a.today.byCategory[c], more,
      gap >= 0.5 ? `${fmt.area(gap)} of homes\u2019 land without` : 'no gap');
  });
  const detail = lv('metrics.fifteenMore', el('div', { class: 'fifteen-more' }, ...rows,
    a.hubs.length ? el('p', { class: 'muted' }, hubNote(a.hubs)) : '',
    r.plan === 'repair' ? '' : el('p', { class: 'muted' }, 'Counts what this plan lays out: its homes and open land, the schools and hospitals it keeps, and a full mix of uses at every center.')));
  return [head, headline, detail];
}
