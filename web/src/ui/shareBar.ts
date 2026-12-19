/**
 * "Copy link", "Export JSON" and "Export CSV" (issue #92), in the header under the level switch.
 * The link and the files are built by the app (main.ts); this module is the buttons and their feedback.
 */
import { el } from './dom';

export interface ShareHost {
  /** The link to this view. */
  link(): string;
  /** A note to show after copying (a live city's link works differently), or null. */
  note(): string | null;
  /** Download the plan as a file; false when there is no result yet. */
  download(kind: 'json' | 'csv'): boolean;
}

/** Copy text; true when the clipboard took it. */
export async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    // No clipboard permission (or an insecure page): fall back to selecting a hidden field.
    const ta = el('textarea', { 'aria-hidden': 'true', tabindex: '-1' });
    ta.value = text;
    ta.style.cssText = 'position:fixed;left:-9999px;top:0;opacity:0';
    document.body.append(ta);
    ta.select();
    let ok = false;
    try { ok = document.execCommand('copy'); } catch { /* blocked */ }
    ta.remove();
    return ok;
  }
}

export function shareBar(host: ShareHost): HTMLElement {
  const status = el('div', { class: 'share-status', role: 'status', 'aria-live': 'polite' });
  let timer = 0;
  const say = (text: string, error = false, ms = 4000) => {
    status.textContent = text;
    status.classList.toggle('warn', error);
    window.clearTimeout(timer);
    if (ms) timer = window.setTimeout(() => { status.textContent = ''; status.classList.remove('warn'); }, ms);
  };

  const copy = el('button', { type: 'button', class: 'link', 'data-share': 'copy' }, 'Copy link');
  copy.title = 'Copy a link to this view: the city, plan, settings and camera.';
  copy.addEventListener('click', async () => {
    const url = host.link();
    const ok = await copyText(url);
    const note = host.note();
    if (ok) say(note ? `Link copied. ${note}` : 'Link copied.', false, note ? 9000 : 2500);
    else {
      // Show the link so it can be copied by hand.
      const box = el('input', { type: 'text', class: 'share-url', readonly: 'readonly', 'aria-label': 'Link to this view' });
      box.value = url;
      status.replaceChildren(el('span', {}, 'Copy this link: '), box);
      box.select();
    }
  });

  const exportBtn = (kind: 'json' | 'csv', label: string, tip: string) => {
    const b = el('button', { type: 'button', class: 'link', 'data-export': kind }, label);
    b.title = tip;
    b.addEventListener('click', () => say(host.download(kind) ? `Downloaded ${kind.toUpperCase()}.` : 'The plan is still being computed. Try again in a moment.', false, 2500));
    return b;
  };

  return el('div', { class: 'share-bar' },
    el('div', { class: 'share-row' }, copy,
      exportBtn('json', 'Export JSON', 'Download the city, settings, metrics (today and the plan) and each transit network\u2019s summary. SI units, named in every key.'),
      exportBtn('csv', 'Export CSV', 'Download the metrics table: today, the plan and the change, with the unit in each header. SI units.')),
    status);
}

/** Save text as a file through the browser's download (a temporary link). */
export function downloadText(name: string, mime: string, text: string): void {
  const url = URL.createObjectURL(new Blob([text], { type: `${mime};charset=utf-8` }));
  const a = el('a', { href: url, download: name });
  a.style.display = 'none';
  document.body.append(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}
