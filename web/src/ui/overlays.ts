/**
 * The settings panel's Overlays section: alternative repair frameworks that stack on the seven steps (issues #126-#129). Each
 * overlay is a card with its own switch (shown at every level) and its other controls (Intermediate and above). Any
 * overlay module may call `overlaysSection(root)`: the first call creates the section, the rest find it.
 */
import { el } from './dom';
import { lv } from './levels';

const SECTION = 'overlays-section';

/** The body of the Overlays section in the controls panel, created on first use. */
export function overlaysSection(root: HTMLElement): HTMLElement {
  const found = root.querySelector<HTMLElement>(`:scope > details.${SECTION} > .step-body`);
  if (found) return found;
  const body = el('div', { class: 'step-body' });
  const det = el('details', { class: `step ${SECTION}` },
    el('summary', {}, el('span', { class: 'step-num' }, '+'), el('span', { class: 'step-title' }, 'Overlays')),
    el('p', { class: 'intro' }, 'Frameworks you can stack on the seven steps. Each switches on alone or with any of the others, and with all of them off the plan is the seven steps as before.'),
    body);
  lv('overlays', det);
  root.append(det);
  return body;
}

/**
 * One overlay's card: a head (its switch) shown at every level, and a `more` area for the rest of its controls, shown from
 * Intermediate up.
 */
export function overlayCard(id: string, head: HTMLElement, ...more: (Node | null)[]): { root: HTMLElement; more: HTMLElement } {
  const rest = el('div', { class: 'overlay-more' }, ...more);
  rest.dataset.level = 'intermediate';
  const root = el('div', { class: 'feature overlay-card', 'data-overlay': id }, head, rest);
  return { root, more: rest };
}
