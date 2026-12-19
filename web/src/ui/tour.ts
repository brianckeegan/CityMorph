/**
 * The guided-tour engine (issue #78). A tour dims the page and spotlights one element at a time with a
 * callout beside it (a bottom sheet on a phone). The page stays usable under the dim, so a step can wait
 * for the action it describes. Steps are data (tours.ts); this file only runs them.
 *
 * - Next, Back and Skip are buttons; Esc closes; the arrow keys work while the callout has focus.
 * - A step whose element is hidden at the current level, or not on screen, is skipped.
 * - Each level's tour is recorded as seen under `citymorph.tour.<level>` when it starts.
 * - The callout is a labeled dialog that takes focus and names the highlighted element.
 */
import { type Level, type TourTarget, LEVEL_INFO, markTourSeen, rank, getLevel } from './levels';
import type { PanelKey } from './panels';
import { TOURS, type TourStep } from './tours';
import { el } from './dom';

export interface TourHost {
  /** Open a collapsed dock panel. */
  openPanel(key: PanelKey): void;
}

const PHONE = '(max-width: 820px)';
const GAP = 14;
const MARGIN = 12;

let active: { close: () => void } | null = null;

export const tourActive = (): boolean => active !== null;

/** Elements a step points at: tagged with its id, and not hidden by a higher level. */
export function targetsOf(id: TourTarget, level: Level = getLevel(), root: ParentNode = document): HTMLElement[] {
  const all = [...root.querySelectorAll<HTMLElement>(`[data-tour="${id}"]`)];
  return all.filter((e) => {
    for (let n: HTMLElement | null = e; n; n = n.parentElement) {
      const need = n.dataset.level as Level | undefined;
      if (need && rank(need) > rank(level)) return false;
    }
    return true;
  });
}

/** Whether an element can be seen once its collapsed `details` parents are open: no `display: none` above it. */
function showable(e: HTMLElement): boolean {
  for (let n: HTMLElement | null = e; n; n = n.parentElement) {
    if (getComputedStyle(n).display === 'none') return false;
  }
  return true;
}

function openAncestors(e: HTMLElement): void {
  for (let n = e.parentElement; n; n = n.parentElement) if (n instanceof HTMLDetailsElement && !n.open) n.open = true;
}

function onScreen(e: HTMLElement): DOMRect | null {
  const r = e.getBoundingClientRect();
  return r.width > 0 && r.height > 0 ? r : null;
}

/** A short spoken name for the highlighted element. */
function nameOf(e: HTMLElement, fallback: string): string {
  const label = e.getAttribute('aria-label')
    ?? e.querySelector('.panel-title, .field-label, summary, .hero-label, label')?.textContent
    ?? e.querySelector('button, select')?.getAttribute('aria-label');
  return (label ?? fallback).trim();
}

/** The steps of a level's tour whose target can be shown right now. */
export function usableSteps(level: Level, root: ParentNode = document): TourStep[] {
  return TOURS[level].filter((s) => targetsOf(s.target, level, root).some(showable));
}

/** Start the tour for `level`. Replaces a tour already running. */
export function startTour(level: Level, host: TourHost, onEnd: () => void = () => {}): void {
  active?.close();
  markTourSeen(level);
  // Open the panels the tour points into before deciding which steps are on screen.
  for (const s of TOURS[level]) if (s.panel && targetsOf(s.target, level).length) host.openPanel(s.panel);
  const steps = usableSteps(level);
  if (!steps.length) return onEnd();

  const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
  const phone = window.matchMedia?.(PHONE);
  const opener = document.activeElement as HTMLElement | null;

  const spot = el('div', { class: 'tour-spot', 'aria-hidden': 'true' });
  const count = el('div', { class: 'tour-count' });
  const title = el('h2', { id: 'tour-title', class: 'tour-title' });
  const text = el('p', { id: 'tour-text', class: 'tour-text' });
  const tryIt = el('p', { class: 'tour-try' });
  const named = el('span', { class: 'sr-only' });
  const skip = el('button', { type: 'button', class: 'tour-skip' }, 'Skip tour');
  const back = el('button', { type: 'button', class: 'tour-btn' }, 'Back');
  const next = el('button', { type: 'button', class: 'tour-btn primary' }, 'Next');
  const callout = el('div', {
    class: 'tour-callout', role: 'dialog', 'aria-modal': 'false', 'aria-labelledby': 'tour-title', 'aria-describedby': 'tour-text', tabindex: '-1',
  }, count, title, text, tryIt, named, el('div', { class: 'tour-actions' }, skip, el('span', { class: 'spacer' }), back, next));
  document.body.append(spot, callout);
  document.body.classList.add('touring');
  if (reduced) callout.classList.add('still'), spot.classList.add('still');

  let i = 0;
  let target: HTMLElement | null = null;
  let frame = 0;
  let unlisten: () => void = () => {};
  let advance = 0;
  let last = '';

  const find = (s: TourStep): HTMLElement | null => targetsOf(s.target, level).find(showable) ?? null;

  /** Position the spotlight on the target and the callout beside it, every frame (the page may scroll or resize). */
  const track = () => {
    frame = requestAnimationFrame(track);
    if (!target) return;
    const r = onScreen(target);
    if (!r) return;
    const key = `${r.left},${r.top},${r.width},${r.height},${innerWidth},${innerHeight},${callout.offsetHeight}`;
    if (key === last) return;
    last = key;
    const full = r.width > innerWidth * 0.9 && r.height > innerHeight * 0.8;
    spot.classList.toggle('full', full);
    const pad = full ? 0 : 6;
    Object.assign(spot.style, { left: `${r.left - pad}px`, top: `${r.top - pad}px`, width: `${r.width + pad * 2}px`, height: `${r.height + pad * 2}px` });
    placeCallout(r, full);
  };

  const placeCallout = (r: DOMRect, full: boolean) => {
    const sheet = phone?.matches ?? false;
    callout.classList.toggle('sheet', sheet);
    if (sheet) {
      // A bottom sheet, moved to the top when the target sits in the lower half so it never covers it.
      const top = r.top + r.height / 2 > innerHeight * 0.45 && !full;
      callout.classList.toggle('top', top);
      callout.style.left = callout.style.top = '';
      return;
    }
    callout.classList.remove('top');
    const w = callout.offsetWidth, h = callout.offsetHeight;
    const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(v, hi));
    const fits = (x: number, y: number) => x >= MARGIN && y >= MARGIN && x + w <= innerWidth - MARGIN && y + h <= innerHeight - MARGIN;
    const midX = clamp(r.left + r.width / 2 - w / 2, MARGIN, innerWidth - w - MARGIN);
    const midY = clamp(r.top + r.height / 2 - h / 2, MARGIN, innerHeight - h - MARGIN);
    const options: [number, number][] = full ? [] : [
      [r.right + GAP, midY], [r.left - GAP - w, midY], [midX, r.bottom + GAP], [midX, r.top - GAP - h],
    ];
    const pick = options.find(([x, y]) => fits(x, y)) ?? [midX, innerHeight - h - 24];
    callout.style.left = `${pick[0]}px`;
    callout.style.top = `${pick[1]}px`;
  };

  const show = (dir: 1 | -1) => {
    unlisten();
    window.clearTimeout(advance);
    // Find the next step (in the direction of travel) whose element is still on screen.
    let found: HTMLElement | null = null;
    while (i >= 0 && i < steps.length) {
      const s = steps[i];
      const e = find(s);
      if (e) {
        if (s.panel) host.openPanel(s.panel);
        openAncestors(e);
        if (onScreen(e)) { found = e; break; }
      }
      i += dir;
    }
    if (!found) {
      if (dir === -1) { i = 0; return show(1); }
      return end();
    }
    const step = steps[i];
    target = found;
    last = '';
    const here = steps.slice(0, i + 1).filter((s) => find(s)).length;
    const total = steps.filter((s) => find(s)).length;
    count.textContent = `${LEVEL_INFO[level].label} tour \u00b7 step ${here} of ${total}`;
    title.textContent = step.title;
    text.textContent = step.text;
    tryIt.textContent = step.advanceOn?.hint ?? '';
    tryIt.hidden = !step.advanceOn;
    named.textContent = `Highlighting: ${nameOf(found, step.target)}.`;
    back.disabled = !steps.slice(0, i).some((s) => find(s));
    const lastOne = !steps.slice(i + 1).some((s) => find(s));
    next.textContent = lastOne ? 'Done' : 'Next';
    if (!(found.id === 'stage')) found.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: reduced ? 'auto' : 'smooth' });
    callout.focus({ preventScroll: true });
    if (step.advanceOn) {
      const { events, within } = step.advanceOn;
      const sel = within ?? '*';
      const handler = (ev: Event) => {
        const t = ev.target as Element | null;
        if (!t || !found!.contains(t) || (within && !t.closest(sel))) return;
        window.clearTimeout(advance);
        advance = window.setTimeout(() => go(1), 650);
      };
      for (const ev of events) document.addEventListener(ev, handler, true);
      unlisten = () => { for (const ev of events) document.removeEventListener(ev, handler, true); };
    }
  };

  const go = (dir: 1 | -1) => {
    if (dir === 1 && !steps.slice(i + 1).some((s) => find(s))) return end();
    i += dir;
    show(dir);
  };

  const keys = (e: KeyboardEvent) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      end();
    } else if ((e.key === 'ArrowRight' || e.key === 'ArrowLeft') && callout.contains(document.activeElement)) {
      e.preventDefault();
      if (e.key === 'ArrowRight') next.click(); else if (!back.disabled) back.click();
    }
  };
  document.addEventListener('keydown', keys, true);

  function end() {
    cancelAnimationFrame(frame);
    window.clearTimeout(advance);
    unlisten();
    document.removeEventListener('keydown', keys, true);
    spot.remove();
    callout.remove();
    document.body.classList.remove('touring');
    active = null;
    if (opener && document.contains(opener) && !opener.hidden) opener.focus({ preventScroll: true });
    onEnd();
  }

  skip.addEventListener('click', end);
  back.addEventListener('click', () => go(-1));
  next.addEventListener('click', () => go(1));
  active = { close: end };
  show(1);
  frame = requestAnimationFrame(track);
}

export function stopTour(): void {
  active?.close();
}
