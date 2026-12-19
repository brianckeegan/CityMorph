import type { StoredCity } from './bundle';
import type { PlaceHit } from './sources';
import type { BuildReply } from './worker';

export interface BuildJob {
  result: Promise<{ city: StoredCity; seconds: number }>;
  cancel: () => void;
}

/** Start a build in a Web Worker. `onProgress` gets a message and the fraction done (0-1). */
export function startBuild(place: PlaceHit, onProgress: (message: string, fraction: number) => void): BuildJob {
  const worker = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' });
  let fail: (e: Error) => void = () => {};
  const result = new Promise<{ city: StoredCity; seconds: number }>((resolve, reject) => {
    fail = reject;
    worker.onmessage = (e: MessageEvent<BuildReply>) => {
      const m = e.data;
      if (m.type === 'progress') onProgress(m.message, m.fraction);
      else if (m.type === 'done') { worker.terminate(); resolve({ city: m.city, seconds: m.seconds }); }
      else { worker.terminate(); reject(new Error(m.message)); }
    };
    worker.onerror = (e) => { worker.terminate(); reject(new Error(e.message || 'The build stopped unexpectedly.')); };
    worker.postMessage({ type: 'build', place });
  });
  return { result, cancel: () => { worker.terminate(); fail(new Error('Cancelled')); } };
}
