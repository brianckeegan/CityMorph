/**
 * Settings kept in localStorage, and their migration from the project's old name (issue #47).
 * Imported first by main.ts, so every module that reads a setting sees the new key.
 */

/** Settings keys moved from `civicmorph.*` to `citymorph.*`. */
const MIGRATED = ['explain', 'panels', 'view', 'units', 'overpass.mirror'];

/**
 * Compatibility migration for the rename from CivicMorph to City Morph: copy each old
 * `civicmorph.*` setting to its `citymorph.*` key once (unless one is already set), then delete
 * the old key, so people keep their panel layout, view and units. Safe to run on every load.
 */
export function migrateStorage(store: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>): void {
  for (const k of MIGRATED) {
    const old = `civicmorph.${k}`; // the pre-rename key, read only to migrate it
    const value = store.getItem(old);
    if (value === null) continue;
    if (store.getItem(`citymorph.${k}`) === null) store.setItem(`citymorph.${k}`, value);
    store.removeItem(old);
  }
}

try {
  migrateStorage(localStorage);
} catch {
  /* no storage (private mode, a worker or tests): nothing to migrate */
}
