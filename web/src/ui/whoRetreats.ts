import type { SimResult, WhoGroup, WhoRetreats } from '../types';
import { el, explainBlock, fmt, infoButton } from './dom';
import { HELP } from './help';

/** Dollars in thousands, for the income band ("$94K"). */
const money = (v: number) => (v >= 1000 ? `$${Math.round(v / 1000)}K` : `$${Math.round(v)}`);

/** The median with the middle half of the block-group medians beside it, or a dash where no income is known. */
export function incomeText(g: WhoGroup): string {
  if (!(g.incomeMedian > 0)) return '\u2013';
  const lo = money(g.incomeLow), hi = money(g.incomeHigh);
  return lo === hi ? money(g.incomeMedian) : `${money(g.incomeMedian)} (${lo}\u2013${hi})`;
}

/** The median on one line and the middle half under it, so a narrow panel does not clip it. */
function incomeCell(g: WhoGroup): HTMLElement {
  const text = incomeText(g);
  const [median, band] = text.split(' (');
  return el('td', { class: 'who-income' }, median, band ? el('br') : '', band ? el('span', { class: 'muted' }, `(${band}`) : '');
}

interface Row { label: string; group: WhoGroup; kind: 'city' | 'moved' | 'left' }

/** The rows to show: the whole city, each retreat that moved anyone (and all together when more than one did), then who is left exposed. */
export function whoRows(w: WhoRetreats): Row[] {
  const rows: Row[] = [];
  if (w.city) rows.push({ label: 'Whole city today', group: w.city, kind: 'city' });
  const section = (set: WhoRetreats['moved'], kind: 'moved' | 'left', names: [string, string, string], all: string) => {
    const parts = ([['flood', names[0]], ['fire', names[1]], ['nuisance', names[2]]] as const)
      .flatMap(([k, label]) => (set[k] ? [{ label, group: set[k]!, kind }] : []));
    rows.push(...parts);
    if (parts.length > 1 && set.any) rows.push({ label: all, group: set.any, kind });
  };
  section(w.moved, 'moved', ['Moved by flood retreat', 'Moved by wildfire retreat', 'Moved by nuisance retreat'], 'All residents moved');
  section(w.left, 'left', ['Left in flood zones', 'Left on wildfire land', 'Left near nuisances'], 'All residents left exposed');
  return rows;
}

/**
 * Who retreats (issue #153), for the metrics panel: the renter share, the cost-burdened share and the income band (the detached-home share is in the result but not shown)
 * of the residents each managed retreat moves and of those left exposed, each beside the whole city. Block-group
 * estimates spread to cells, so only shares and bands over many residents are shown. Empty when the plan has no
 * such figures (another plan, or a bundle without the ACS fields).
 */
export function whoBlock(r: SimResult): HTMLElement[] {
  const w = r.who;
  if (r.plan !== 'repair' || !w) return [];
  const rows = whoRows(w);
  if (!rows.length) return [];
  const moved = rows.some((x) => x.kind === 'moved');
  const info = infoButton(HELP.whoRetreats, 'who retreats');
  const body = rows.map((x) => {
    const tr = el('tr', { class: `who-${x.kind}` },
      el('th', { scope: 'row' }, x.label),
      el('td', {}, fmt.pct(x.group.renterShare)),
      el('td', {}, fmt.pct(x.group.burdenedShare)),
      incomeCell(x.group));
    tr.title = `${fmt.int(x.group.residents)} residents`;
    return tr;
  });
  const table = el('table', { class: 'risks who-stats' },
    el('thead', {}, el('tr', {}, el('th', {}, ''), el('th', {}, 'Renters'), el('th', { title: 'Share of renters paying 30% or more of income on rent' }, 'Burdened'), el('th', {}, 'Income'))),
    el('tbody', {}, ...body));
  return [
    el('div', { class: 'section-label label-with-info' }, 'Who retreats', info),
    explainBlock(HELP.whoRetreats),
    table,
    el('p', { class: 'muted who-note' }, moved
      ? 'Renters are a share of households; burdened means paying 30% or more of income on rent, as a share of renters; income is the median. Block-group estimates (ACS 2019\u20132023) spread to cells.'
      : 'No one moves, so only who is left exposed is shown. Block-group estimates (ACS 2019\u20132023) spread to cells.'),
  ];
}
