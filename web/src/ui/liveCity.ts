/**
 * "Load another US city": a place search, a build in a Web Worker with progress, and the list of cities
 * already built in this browser (kept in IndexedDB), each with a way to remove it.
 */
import { MAX_SPAN_KM, spanKm } from '../live/build';
import type { CityMeta } from '../live/bundle';
import { type BuildJob, startBuild } from '../live/client';
import { type PlaceHit, searchPlaces } from '../live/sources';
import { listLive, removeLive, saveLive } from '../live/store';
import { el, fmt } from './dom';
import { HELP } from './help';
import { tpl } from './units';

export function liveHref(slug: string): string {
  const url = new URL(location.href);
  url.searchParams.set('city', slug);
  url.hash = ''; // a shared view's settings belong to the city it was shared for
  return url.toString();
}

export function openLiveDialog(onOpen: (slug: string) => void): void {
  const input = el('input', { type: 'search', class: 'live-input', placeholder: 'City and state, e.g. Golden, Colorado', 'aria-label': 'Search for a US city' });
  const searchBtn = el('button', { type: 'button', class: 'live-btn primary' }, 'Search');
  const results = el('div', { class: 'live-results' });
  const status = el('div', { class: 'live-status', role: 'status', 'aria-live': 'polite' });
  const bar = el('progress', { class: 'live-bar', max: '1', value: '0' });
  bar.hidden = true;
  const cancel = el('button', { type: 'button', class: 'live-btn' }, 'Cancel');
  cancel.hidden = true;
  const cached = el('div', { class: 'live-cached' });
  const close = el('button', { type: 'button', class: 'live-close', 'aria-label': 'Close' }, '\u00d7');
  const dialog = el('div', { class: 'live-dialog panel', role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Load another US city' },
    close,
    el('h2', {}, 'Load another US city'),
    el('p', { class: 'live-intro' }, tpl(HELP['city.live'].text)),
    el('div', { class: 'live-row' }, input, searchBtn),
    results, el('div', { class: 'live-row' }, bar, cancel), status, cached);
  const overlay = el('div', { class: 'live-overlay' }, dialog);
  let job: BuildJob | null = null;
  const shut = () => { job?.cancel(); overlay.remove(); document.removeEventListener('keydown', onKey); };
  const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') shut(); };
  close.addEventListener('click', shut);
  overlay.addEventListener('mousedown', (e) => { if (e.target === overlay) shut(); });
  document.addEventListener('keydown', onKey);

  const setBusy = (busy: boolean) => {
    bar.hidden = cancel.hidden = !busy;
    searchBtn.disabled = input.disabled = busy;
    for (const b of dialog.querySelectorAll<HTMLButtonElement>('.live-results button, .live-cached button')) b.disabled = busy;
  };

  const build = async (hit: PlaceHit) => {
    setBusy(true);
    bar.value = 0;
    status.textContent = `Building ${hit.name}\u2026`;
    status.classList.remove('error');
    job = startBuild(hit, (message, fraction) => { bar.value = fraction; status.textContent = `${hit.name}: ${message}`; });
    cancel.onclick = () => job?.cancel();
    try {
      const { city, seconds } = await job.result;
      status.textContent = `Built ${hit.name} in ${Math.round(seconds)} s. Saving\u2026`;
      await saveLive(city);
      onOpen(city.slug);
    } catch (err) {
      status.classList.add('error');
      status.textContent = err instanceof Error && err.message === 'Cancelled' ? 'Cancelled.' : `Could not build ${hit.name}: ${err instanceof Error ? err.message : err}`;
      setBusy(false);
    } finally {
      job = null;
    }
  };

  const renderHits = (hits: PlaceHit[]) => {
    results.replaceChildren();
    if (!hits.length) { status.textContent = 'No city boundary found. Try the city and state.'; return; }
    for (const h of hits) {
      const km = spanKm(h);
      const big = km > MAX_SPAN_KM;
      const go = el('button', { type: 'button', class: 'live-btn' }, big ? 'Too large' : 'Build');
      go.disabled = big;
      if (!big) go.addEventListener('click', () => void build(h));
      results.append(el('div', { class: 'live-hit' },
        el('div', { class: 'live-hit-name' }, h.displayName),
        el('div', { class: 'live-hit-meta' }, `About ${fmt.dist(km)} across`),
        go));
    }
  };

  const search = async () => {
    const q = input.value.trim();
    if (!q) return;
    status.classList.remove('error');
    status.textContent = 'Searching\u2026';
    results.replaceChildren();
    try {
      renderHits(await searchPlaces(q));
      if (results.childElementCount) status.textContent = 'Choose a city to build.';
    } catch (err) {
      status.classList.add('error');
      status.textContent = err instanceof Error ? err.message : String(err);
    }
  };
  searchBtn.addEventListener('click', () => void search());
  input.addEventListener('keydown', (e) => { if (e.key === 'Enter') void search(); });

  const renderCached = async () => {
    const rows = await listLive();
    cached.replaceChildren();
    if (!rows.length) return;
    cached.append(el('h3', {}, 'Built in this browser'));
    for (const c of rows) cached.append(cachedRow(c, onOpen, renderCached));
  };
  void renderCached();
  document.body.append(overlay);
  input.focus();
}

function cachedRow(c: CityMeta, open: (slug: string) => void, refresh: () => void): HTMLElement {
  const openBtn = el('button', { type: 'button', class: 'live-btn' }, 'Open');
  openBtn.addEventListener('click', () => open(c.slug));
  const rm = el('button', { type: 'button', class: 'live-btn danger' }, 'Remove');
  rm.addEventListener('click', async () => { await removeLive(c.slug); refresh(); });
  const mb = Math.max(0.1, c.bytes / 1e6).toFixed(1);
  return el('div', { class: 'live-hit' },
    el('div', { class: 'live-hit-name' }, `${c.name}${c.state ? `, ${c.state}` : ''}`),
    el('div', { class: 'live-hit-meta' }, `${c.population.toLocaleString('en-US')} residents (OSM estimate), ${mb} MB, built ${c.built}`),
    openBtn, rm);
}
