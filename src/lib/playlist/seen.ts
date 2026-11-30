/**
 * What each of your playlists had when the playlists page last showed it, so the sidebar
 * can badge the entries added since (by the context menu, the popup, the page API, a Move
 * from another playlist…). Pure, over a store kept in KEYS.playlistSeen (local; not in
 * backups).
 *
 * Entries are kept as short hashes of their keys (`pruneKey`: the spellings of one video
 * are one entry), not as URLs, so a playlist of thousands stays small to store.
 */
import { cyrb53 } from '../hash';
import { pruneKey } from './prune';

/** Playlist id → the hashed keys of its entries when last shown. */
export type SeenStore = Record<string, string[]>;

export function entryHash(url: string): string {
  return cyrb53(pruneKey(url) || url);
}

/** null: never stored (the first run, when everything there is counts as seen). */
export function parseSeen(raw: unknown): SeenStore | null {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return null;
  const out: SeenStore = {};
  for (const [id, keys] of Object.entries(raw)) {
    if (Array.isArray(keys)) out[id] = keys.filter((k): k is string => typeof k === 'string');
  }
  return out;
}

/** The hashes (entryHash) of the entries not there when the playlist was last shown: all of them if it never was. */
export function newEntries(seen: readonly string[] | undefined, urls: readonly string[]): Set<string> {
  const had = new Set(seen);
  return new Set(urls.map(entryHash).filter((k) => !had.has(k)));
}

/** The playlist as shown now. */
export function withSeen(store: SeenStore, id: string, urls: readonly string[]): SeenStore {
  return { ...store, [id]: [...new Set(urls.map(entryHash))] };
}

/** Only the playlists in `ids` (the others were deleted); the same object if nothing went. */
export function onlySeen(store: SeenStore, ids: ReadonlySet<string>): SeenStore {
  const gone = Object.keys(store).filter((id) => !ids.has(id));
  if (gone.length === 0) return store;
  return Object.fromEntries(Object.entries(store).filter(([id]) => ids.has(id)));
}
