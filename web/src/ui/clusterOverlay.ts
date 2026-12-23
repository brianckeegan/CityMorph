/**
 * The clustering overlay's card in the settings panel's Overlays section (issue #163). It has no switch: the pull slider
 * runs from spread out (-1) through "as today" (0, the overlay does nothing) to clustered on transit (+1), at every
 * level. From Intermediate it adds how strongly the pull follows transit and the note that reports where the new floor
 * went; Advanced adds the reach.
 */
import { CLUSTER_RANGE, DEFAULT_CLUSTER } from '../sim/presets';
import { FREQUENT_REACH } from '../sim/frequent';
import type { ClusterStats, Params } from '../types';
import { type Slider, el, fmt, slider } from './dom';
import { HELP } from './help';
import { lv } from './levels';
import { bindText, tpl } from './units';

export interface ClusterCard {
  root: HTMLElement;
  sliders: Record<string, Slider>;
  /** Repaint from the settings (after a profile, a link or a saved plan sets them). */
  paint: () => void;
  /** The line under the card, from the latest result. */
  note: (c: ClusterStats | undefined) => void;
}

/** What the pull slider reads at a value: "As today", or how far toward either end. */
export function pullLabel(v: number): string {
  return v === 0 ? 'As today' : v < 0 ? `Spread out ${fmt.pct(-v)}` : `Clustered ${fmt.pct(v)}`;
}

/** "12 nodes, with 60% of the new floor; the largest holds 28%. 67% of new homes within 400 m of frequent transit. Gini 0.95." */
export function clusterNote(c: ClusterStats): string {
  const near = c.basis === 'planned' ? 'a planned stop' : c.basis === 'frequent' ? 'frequent transit' : 'a bus stop';
  if (!(c.floor > 0)) return 'No new floor to place.';
  const held = c.nodes === 0 ? 'No node: all the new floor is spread thinly. '
    : c.nodes === 1 ? `1 node, with ${fmt.pct(c.nodeShare)} of the new floor. `
    : `${c.nodes} nodes, with ${fmt.pct(c.nodeShare)} of the new floor; the largest holds ${fmt.pct(c.largestShare)}. `;
  return held
    + `${fmt.pct(c.nearTransit)} of new homes are within ${fmt.len(FREQUENT_REACH)} of ${near}. `
    + `Concentration across neighborhoods: ${c.gini.toFixed(2)} (0 even, 1 all in one).`;
}

export function clusterCard(p: Params, change: () => void): ClusterCard {
  const sliders: Record<string, Slider> = {};
  const c = p.cluster;
  const R = CLUSTER_RANGE;
  const box = el('div', { class: 'feature overlay-card', 'data-overlay': 'cluster' }, el('div', { class: 'feature-name' }, 'Clustering'));
  const pull = slider({ label: 'Spread out or cluster new development', min: R.pull.min, max: R.pull.max, step: R.pull.step, value: c.pull, bipolar: true,
    format: pullLabel, help: HELP['overlay.cluster'], onInput: (v) => { c.pull = v; paint(); change(); } });
  const ends = el('div', { class: 'slider-ends', 'aria-hidden': 'true' }, el('span', {}, 'Spread out'), el('span', {}, 'As today'), el('span', {}, 'Clustered on transit'));
  const transit = slider({ label: 'Follow transit', min: R.transit.min, max: R.transit.max, step: R.transit.step, value: c.transit,
    format: (v) => (v <= 0 ? 'Any new density' : v >= 1 ? 'Only on routes and stops' : fmt.pct(v)), help: HELP['cluster.transit'],
    onInput: (v) => { c.transit = v; change(); } });
  const reach = slider({ label: 'Reach of the pull', min: R.reach.min, max: R.reach.max, step: R.reach.step, value: c.reach, kind: 'length',
    format: fmt.len, help: HELP['cluster.reach'], onInput: (v) => { c.reach = v; change(); } });
  sliders['cluster.pull'] = pull;
  sliders['cluster.transit'] = transit;
  sliders['cluster.reach'] = reach;
  const idle = el('p', { class: 'hint' }, 'No effect while a repair builds out the zoning: every site fills, so there is nothing to gather or spread.');
  const note = el('p', { class: 'hint cluster-note', role: 'status' });
  const tradeoff = el('p', { class: 'hint' });
  bindText(tradeoff, () => tpl('Clustering supports frequent transit and walkable main streets but concentrates change in fewer neighborhoods. Spreading out spreads change thinly but cannot support frequent service on its own.'));
  lv('cluster.pull', pull.root);
  lv('cluster.pull', ends);
  lv('cluster.pull', idle);
  lv('cluster.transit', transit.root);
  lv('cluster.note', note);
  lv('cluster.note', tradeoff);
  lv('cluster.reach', reach.root);
  box.append(pull.root, ends, idle, transit.root, reach.root, note, tradeoff);

  function paint(): void {
    pull.set(c.pull);
    transit.set(c.transit);
    reach.set(c.reach);
    const none = p.plan === 'repair' && p.growthMode === 'buildout';
    idle.hidden = !none;
    pull.root.classList.toggle('disabled', none);
    transit.root.classList.toggle('muted', none || c.pull === 0);
    reach.root.classList.toggle('muted', none || c.pull === 0);
  }
  paint();
  return {
    root: box, sliders, paint,
    note: (s) => { note.textContent = s ? clusterNote(s) : ''; note.hidden = !s; },
  };
}

/** The defaults, for the settings reference. */
export const CLUSTER_DEFAULT = DEFAULT_CLUSTER;
