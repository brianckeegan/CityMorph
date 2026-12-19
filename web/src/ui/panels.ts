import { attachTip, el } from './dom';

export type PanelKey = 'controls' | 'metrics' | 'legend' | 'toolbar' | 'view';

const STORE = 'civicmorph.panels';
const NARROW = '(max-width: 820px)';

interface Item { panel: HTMLElement; chip: HTMLButtonElement; min: HTMLButtonElement; title: string }

/**
 * The floating panels' minimize state. Each panel collapses to a chip on its edge and back, singly
 * or all at once (the H key); the layout is kept in localStorage across reloads. A collapsed panel
 * is `hidden`, so it leaves the tab order; `body.collapsed-<key>` lets the layout make room.
 */
export class PanelDock {
  private collapsed: Partial<Record<PanelKey, boolean>>;
  private items = new Map<PanelKey, Item>();
  /** Called after any panel opens or closes. */
  onChange: () => void = () => {};

  constructor(private host: HTMLElement) {
    let saved: Partial<Record<PanelKey, boolean>> | null = null;
    try {
      saved = JSON.parse(localStorage.getItem(STORE) ?? 'null');
    } catch {
      saved = null;
    }
    // On a narrow screen the map comes first: dashboard and legend start collapsed.
    const narrow = window.matchMedia?.(NARROW).matches ?? false;
    this.collapsed = saved ?? { metrics: narrow, legend: narrow };
    document.addEventListener('keydown', (e) => {
      if (e.key.toLowerCase() !== 'h' || e.ctrlKey || e.metaKey || e.altKey || e.repeat) return;
      const t = e.target as HTMLElement | null;
      if (t?.closest('select, textarea, [contenteditable], input:not([type=range]):not([type=checkbox])')) return;
      e.preventDefault();
      this.toggleAll();
    });
  }

  /** Register a panel; returns its minimize button, for the caller to place in the panel's header. */
  add(key: PanelKey, panel: HTMLElement, title: string): HTMLButtonElement {
    panel.id ||= `panel-${key}`;
    const min = el('button', {
      type: 'button', class: 'min-btn', 'aria-controls': panel.id, 'aria-expanded': 'true', 'aria-label': `Minimize ${title}`,
    }, el('span', { 'aria-hidden': 'true' }, '\u2013'));
    attachTip(min, { text: `Minimize ${title.toLowerCase()}. Press H to hide or show every panel.` });
    const chip = el('button', {
      type: 'button', class: `panel-chip chip-${key}`, 'aria-controls': panel.id, 'aria-expanded': 'false',
    }, el('span', { class: 'chip-icon', 'aria-hidden': 'true' }, '+'), title);
    chip.hidden = true;
    min.addEventListener('click', () => this.set(key, true, true));
    chip.addEventListener('click', () => this.set(key, false, true));
    this.host.append(chip);
    this.items.set(key, { panel, chip, min, title });
    this.apply(key, false);
    return min;
  }

  isOpen(key: PanelKey): boolean {
    return this.items.has(key) && !this.collapsed[key];
  }

  get allCollapsed(): boolean {
    return [...this.items.keys()].every((k) => this.collapsed[k]);
  }

  set(key: PanelKey, collapsed: boolean, moveFocus = false): void {
    this.collapsed[key] = collapsed;
    this.apply(key, moveFocus);
    this.save();
    this.onChange();
  }

  /** Hide every panel, or show them all again if they are all hidden. */
  toggleAll(): void {
    const collapse = !this.allCollapsed;
    for (const k of this.items.keys()) {
      this.collapsed[k] = collapse;
      this.apply(k, false);
    }
    this.save();
    this.onChange();
  }

  private apply(key: PanelKey, moveFocus: boolean): void {
    const it = this.items.get(key);
    if (!it) return;
    const c = !!this.collapsed[key];
    const hadFocus = it.panel.contains(document.activeElement);
    it.panel.hidden = c;
    it.chip.hidden = !c;
    document.body.classList.toggle(`collapsed-${key}`, c);
    // Keep keyboard focus on the control that now stands for the panel.
    if (moveFocus || hadFocus) (c ? it.chip : it.min).focus();
  }

  private save(): void {
    try {
      localStorage.setItem(STORE, JSON.stringify(this.collapsed));
    } catch {
      // Private mode or storage full: the layout just won't persist.
    }
  }
}
