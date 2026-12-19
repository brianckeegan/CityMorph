/**
 * A link to a city that was built in someone else's browser (issue #92). Live cities are cached in the
 * builder's IndexedDB, so here the city is missing. The link names the OpenStreetMap place, so this
 * offers to build it (the same build as "Load another US city") and then reloads the same link.
 */
import { MAX_SPAN_KM, spanKm } from '../live/build';
import { startBuild, type BuildJob } from '../live/client';
import { lookupPlace } from '../live/sources';
import { saveLive } from '../live/store';
import type { LiveRecipe } from '../share';
import { el, fmt } from './dom';

export function offerLiveBuild(recipe: LiveRecipe, onDone: () => void, onDecline: () => void): void {
  const name = recipe.name || 'this city';
  const status = el('div', { class: 'live-status', role: 'status', 'aria-live': 'polite' });
  const bar = el('progress', { class: 'live-bar', max: '1', value: '0' });
  bar.hidden = true;
  const build = el('button', { type: 'button', class: 'live-btn primary' }, recipe.name ? `Build ${recipe.name}` : 'Build this city');
  const decline = el('button', { type: 'button', class: 'live-btn' }, 'Open Boulder instead');
  const dialog = el('div', { class: 'live-dialog panel', role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Build the shared city' },
    el('h2', {}, `${name} is not in this browser`),
    el('p', { class: 'live-intro' },
      `This link shows ${name}, a city built from OpenStreetMap in the browser of the person who shared it. Those cities are kept in each browser, so it has to be built here before the view can open. It takes a minute or two and needs the network. The shared settings, plan and camera are applied once it is built.`),
    el('div', { class: 'live-row' }, build, decline), bar, status);
  const overlay = el('div', { class: 'live-overlay' }, dialog);
  document.body.append(overlay);

  let job: BuildJob | null = null;
  decline.addEventListener('click', () => { job?.cancel(); overlay.remove(); onDecline(); });
  build.addEventListener('click', async () => {
    build.disabled = true;
    bar.hidden = false;
    status.classList.remove('error');
    status.textContent = 'Looking up the city limits\u2026';
    try {
      const place = await lookupPlace(recipe.osmType, recipe.osmId);
      if (!place) throw new Error('OpenStreetMap has no boundary for this place.');
      const span = spanKm(place);
      if (span > MAX_SPAN_KM) throw new Error(`The city is about ${fmt.dist(span)} across; the in-browser build takes cities up to ${fmt.dist(MAX_SPAN_KM)}.`);
      job = startBuild(place, (message, fraction) => { bar.value = fraction; status.textContent = `${place.name}: ${message}`; });
      const { city } = await job.result;
      status.textContent = 'Saving\u2026';
      await saveLive(city);
      overlay.remove();
      onDone();
    } catch (err) {
      status.classList.add('error');
      status.textContent = err instanceof Error && err.message === 'Cancelled' ? 'Cancelled.' : `Could not build ${name}: ${err instanceof Error ? err.message : err}`;
      build.disabled = false;
      bar.hidden = true;
    } finally {
      job = null;
    }
  });
}
