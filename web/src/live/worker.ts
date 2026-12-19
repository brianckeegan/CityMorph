/// <reference lib="webworker" />
/** Builds a city off the main thread and posts back progress, then the finished bundle. */
import { buildCity } from './build';
import { toStored, type StoredCity } from './bundle';
import { renderToBlob } from './image';
import type { PlaceHit } from './sources';

/** `mirror` is the Overpass mirror that last answered (workers have no localStorage, so the page remembers it). */
export type BuildRequest = { type: 'build'; place: PlaceHit; mirror?: string | null };
export type BuildReply =
  | { type: 'progress'; message: string; fraction: number }
  | { type: 'mirror'; url: string }
  | { type: 'done'; city: StoredCity; seconds: number }
  | { type: 'error'; message: string };

async function decodeTile(url: string): Promise<Uint8ClampedArray | null> {
  const res = await fetch(url);
  if (res.status === 404 || res.status === 403) return null; // no tile there (open ocean)
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const bmp = await createImageBitmap(await res.blob(), { colorSpaceConversion: 'none', premultiplyAlpha: 'none' });
  const canvas = new OffscreenCanvas(256, 256);
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
  ctx.drawImage(bmp, 0, 0);
  return ctx.getImageData(0, 0, 256, 256).data;
}

self.onmessage = async (e: MessageEvent<BuildRequest>) => {
  if (e.data.type !== 'build') return;
  const post = (m: BuildReply) => (self as unknown as Worker).postMessage(m);
  const t0 = performance.now();
  try {
    const built = await buildCity(e.data.place, (message, fraction) => post({ type: 'progress', message, fraction }), {
      decodeTile,
      overpass: { preferred: e.data.mirror ?? null, onSuccess: (url) => post({ type: 'mirror', url }) },
    });
    const basemap = await renderToBlob(built.basemap);
    post({ type: 'done', city: toStored(built, basemap), seconds: (performance.now() - t0) / 1000 });
  } catch (err) {
    post({ type: 'error', message: err instanceof Error ? err.message : String(err) });
  }
};
