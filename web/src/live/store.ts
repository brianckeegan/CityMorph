/** Browser-built cities, kept in IndexedDB: the bundle itself and a small index for the picker. */
import { type CityMeta, type StoredCity, metaOf } from './bundle';

// Compatibility: the database keeps its pre-rename name (#47), so cities built before the rename stay
// cached; IndexedDB has no rename, and copying every bundle on first load isn't worth it.
const DB = 'civicmorph-live';
const CITY = 'city';
const META = 'meta';

function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB, 1);
    req.onupgradeneeded = () => {
      req.result.createObjectStore(CITY);
      req.result.createObjectStore(META);
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

function wrap<T>(r: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
}

function done(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error);
  });
}

export const isLiveSlug = (slug: string) => slug.startsWith('live-');

export async function listLive(): Promise<CityMeta[]> {
  try {
    const db = await open();
    const rows = await wrap(db.transaction(META).objectStore(META).getAll() as IDBRequest<CityMeta[]>);
    db.close();
    return rows.sort((a, b) => a.name.localeCompare(b.name));
  } catch {
    return []; // private browsing or storage blocked: no cached cities
  }
}

export async function saveLive(city: StoredCity): Promise<void> {
  const db = await open();
  const tx = db.transaction([CITY, META], 'readwrite');
  tx.objectStore(CITY).put(city, city.slug);
  tx.objectStore(META).put(metaOf(city), city.slug);
  await done(tx);
  db.close();
}

export async function loadLive(slug: string): Promise<StoredCity | undefined> {
  const db = await open();
  const row = await wrap(db.transaction(CITY).objectStore(CITY).get(slug) as IDBRequest<StoredCity | undefined>);
  db.close();
  return row;
}

export async function removeLive(slug: string): Promise<void> {
  const db = await open();
  const tx = db.transaction([CITY, META], 'readwrite');
  tx.objectStore(CITY).delete(slug);
  tx.objectStore(META).delete(slug);
  await done(tx);
  db.close();
}
