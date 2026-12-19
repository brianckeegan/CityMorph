/**
 * The 15-minute city figures in the metrics panel (issue #129): the share of residents who reach every chosen function
 * within the travel time (a headline meter, from Beginner), then each function and the land that lacks it (Intermediate).
 * Shown with the overlay off too: it only reads the plan.
 */
import type { AccessCategory, SimResult } from '../types';
import { ACCESS_CATEGORIES, ACCESS_LABELS } from '../sim/overlays/access';
import { attachTip, el, explainBlock, fmt, infoButton } from './dom';
import { HELP, type Help } from './help';
import { lv } from './levels';

function meter(label: string, help: Help, after: number, before: number, extra?: string): HTMLElement {
  const bar = el('div', { class: 'meter-track' },
    el('div', { class: 'meter-fill', style: `width:${(after * 100).toFixed(1)}%` }),
    el('div', { class: 'meter-tick', style: `left:${(before * 100).toFixed(1)}%` }));
  const info = infoButton(help, label);
  const m = el('div', { class: 'meter' },
    el('div', { class: 'meter-head' }, el('span', { class: 'label-with-info' }, label, info),
      el('span', { class: 'meter-val' }, fmt.pct(after), el('span', { class: 'muted' }, ` (today ${fmt.pct(before)})`))),
    bar, extra ? el('div', { class: 'muted gap-note' }, extra) : '', explainBlock(help));
  attachTip(m, help, info);
  return m;
}

/** The nodes for the panel, or none when the result has no access figures. */
export function accessBlock(r: SimResult): HTMLElement[] {
  const a = r.access;
  if (!a) return [];
  const all = a.categories.length === ACCESS_CATEGORIES.length ? 'all six' : `all ${a.categories.length} chosen`;
  const head = lv('metrics.fifteen', el('div', { class: 'section-label' }, `Everyday needs within ${a.minutes} minutes${a.mode === 'bike' ? ' by bicycle' : ''}`));
  const headline = lv('metrics.fifteen', meter(`Reach ${all}`, HELP.accessAll, a.proposed.all, a.today.all));
  const rows = a.categories.map((c: AccessCategory) => {
    const gap = a.proposed.missingHa[c];
    return meter(ACCESS_LABELS[c], HELP.accessCategory, a.proposed.byCategory[c], a.today.byCategory[c],
      gap >= 0.5 ? `${fmt.area(gap)} of homes\u2019 land without` : 'no gap');
  });
  const detail = lv('metrics.fifteenMore', el('div', { class: 'fifteen-more' }, ...rows,
    a.hubs.length ? el('p', { class: 'muted' }, `${a.hubs.length} access hub${a.hubs.length === 1 ? '' : 's'} added by the overlay.`) : ''));
  return [head, headline, detail];
}
