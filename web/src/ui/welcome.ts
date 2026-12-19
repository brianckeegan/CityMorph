/**
 * The welcome (issue #78): a modal that asks for an experience level, with a sentence on each. Beginner
 * is preselected. On the first visit Esc picks Beginner; when reopened from the header, Esc closes it
 * and keeps the current level.
 */
import { el } from './dom';
import { LEVELS, LEVEL_INFO, type Level } from './levels';

let open: HTMLElement | null = null;

export function openWelcome(opts: { current: Level; first: boolean; onChoose: (l: Level) => void }): void {
  if (open) return;
  const opener = document.activeElement as HTMLElement | null;
  let picked: Level = opts.current;
  const radios = LEVELS.map((l) => {
    const input = el('input', { type: 'radio', name: 'welcome-level', value: l, id: `welcome-${l}` });
    input.checked = l === picked;
    input.addEventListener('change', () => { picked = l; start.textContent = label(); });
    const card = el('label', { class: 'welcome-level', for: input.id },
      input, el('span', { class: 'welcome-level-name' }, LEVEL_INFO[l].label), el('span', { class: 'welcome-level-blurb' }, LEVEL_INFO[l].blurb));
    return { input, card };
  });
  const label = () => (opts.first ? `Start with ${LEVEL_INFO[picked].label}` : `Use ${LEVEL_INFO[picked].label}`);
  const start = el('button', { type: 'button', class: 'live-btn primary welcome-start' }, label());
  const dialog = el('div', {
    class: 'panel welcome', role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'welcome-title', 'aria-describedby': 'welcome-intro',
  },
    el('h2', { id: 'welcome-title' }, opts.first ? 'Welcome to City Morph' : 'Choose your level'),
    el('p', { id: 'welcome-intro', class: 'live-intro' },
      'City Morph shows how a city could be repaired: where new homes go, how people get around, and what it does to the land. '
      + 'Choose how much you want to see. You can change this any time from the header, and your plan never changes when you do.'),
    el('div', { class: 'welcome-levels', role: 'radiogroup', 'aria-label': 'Experience level' }, ...radios.map((r) => r.card)),
    el('div', { class: 'welcome-actions' }, start));
  const overlay = el('div', { class: 'live-overlay welcome-overlay' }, dialog);
  document.body.append(overlay);
  open = overlay;

  const close = (choose: Level | null) => {
    document.removeEventListener('keydown', keys, true);
    overlay.remove();
    open = null;
    if (opener && document.contains(opener)) opener.focus({ preventScroll: true });
    if (choose) opts.onChoose(choose);
  };
  const keys = (e: KeyboardEvent) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      close(opts.first ? 'beginner' : null);
    } else if (e.key === 'Tab') {
      // Keep focus inside the dialog: the radios (one stop) and the button.
      const stops = [radios.find((r) => r.input.checked)!.input, start];
      const at = stops.indexOf(document.activeElement as HTMLInputElement);
      const nextStop = stops[(at + (e.shiftKey ? stops.length - 1 : 1)) % stops.length];
      if (!dialog.contains(document.activeElement) || at === -1 || (e.shiftKey && at === 0) || (!e.shiftKey && at === stops.length - 1)) {
        e.preventDefault();
        nextStop.focus();
      }
    }
  };
  document.addEventListener('keydown', keys, true);
  start.addEventListener('click', () => close(picked));
  radios.find((r) => r.input.checked)!.input.focus();
}
