/**
 * Pruned entries: ones the viewer took out of play (the 🗑 over a playing entry, the
 * playlists page, `wtv.prune()`), in every playlist at once, without touching any
 * playlist's text. Pure, plus the store over any KVArea (KEYS.pruned, local).
 *
 * Keyed like the media library (`libraryKey`): the spellings of one video are one entry,
 * and a start time doesn't make it another, so pruning one clip of a video prunes every
 * clip of it.
 *
 *   - The runner skips them (`skipPruned`), except the entry it was told to play.
 *   - The playlists page strikes their lines through and offers Restore.
 *   - The Pruned playlist (PRUNED_PLAYLIST_ID, read-only) is made from the store, newest
 *     first, each entry as the line it had where it was pruned (its options too).
 */
import { libraryKey } from '../media-library/record';
import { KEYS, type KVArea } from '../storage';
import { compilePlaylist, parseLine, parsePlaylist, renderEntry } from './format';
import { locateEntry } from './volume-edit';

export const PRUNED_PLAYLIST_ID = 'wtv-pruned';
export const PRUNED_PLAYLIST_NAME = 'Pruned';
/** Oldest go first past this. */
const MAX_PRUNED = 5000;
const MAX_LINE = 2000;
const MAX_NAME = 80;

export interface PrunedEntry {
  url: string;
  title: string | null;
  /** The entry's line where it was pruned (URL, title, options): the Pruned playlist plays it so. */
  line: string;
  /** The playlist it was pruned from; null: not from one (by URL, through the page API). */
  from: { id: string; name: string } | null;
  prunedAt: number;
}

/** By `pruneKey(url)`. */
export type PrunedStore = Record<string, PrunedEntry>;

export const pruneKey = libraryKey;

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/** A single entry line, else one made from the URL and title. */
function cleanLine(line: unknown, url: string, title: string | null): string {
  const text = typeof line === 'string' ? line.trim() : '';
  if (text && text.length <= MAX_LINE && !/[\r\n]/.test(text) && parseLine(text).kind === 'entry') return text;
  return renderEntry(url, title);
}

export function parsePruned(raw: unknown): PrunedStore {
  const out: PrunedStore = {};
  if (!isObj(raw)) return out;
  for (const r of Object.values(raw)) {
    if (!isObj(r) || typeof r.url !== 'string' || typeof r.prunedAt !== 'number') continue;
    const key = pruneKey(r.url);
    if (!key) continue;
    const title = typeof r.title === 'string' && r.title ? r.title : null;
    const from =
      isObj(r.from) && typeof r.from.id === 'string' && typeof r.from.name === 'string'
        ? { id: r.from.id, name: r.from.name.replace(/\s+/g, ' ').slice(0, MAX_NAME) }
        : null;
    out[key] = { url: r.url, title, line: cleanLine(r.line, r.url, title), from, prunedAt: r.prunedAt };
  }
  return out;
}

export function isPruned(store: PrunedStore, url: string): boolean {
  const key = pruneKey(url);
  return key !== null && key in store;
}

export function prunedRecord(store: PrunedStore, url: string): PrunedEntry | null {
  const key = pruneKey(url);
  return (key !== null && store[key]) || null;
}

/** Newest first. */
export function prunedList(store: PrunedStore): PrunedEntry[] {
  return Object.values(store).sort((a, b) => b.prunedAt - a.prunedAt);
}

/** Added (or pruned again: it moves to the top). Null: not a URL Wtv can play. */
export function withPruned(store: PrunedStore, entry: PrunedEntry): PrunedStore | null {
  const key = pruneKey(entry.url);
  if (!key) return null;
  const next: PrunedStore = { ...store, [key]: { ...entry, line: cleanLine(entry.line, entry.url, entry.title) } };
  const keys = Object.keys(next);
  if (keys.length > MAX_PRUNED) {
    const oldest = keys.sort((a, b) => next[a]!.prunedAt - next[b]!.prunedAt).slice(0, keys.length - MAX_PRUNED);
    for (const k of oldest) delete next[k];
  }
  return next;
}

export function withoutPruned(store: PrunedStore, url: string): PrunedStore {
  const key = pruneKey(url);
  if (key === null || !(key in store)) return store;
  const next = { ...store };
  delete next[key];
  return next;
}

/** The Pruned playlist's text: every pruned entry, newest first, with where it came from. */
export function prunedPlaylistText(store: PrunedStore): string {
  const list = prunedList(store);
  const head = [
    '# Entries you pruned (🗑), newest first. Every playlist skips them.',
    '# Restore one here, or with the 🗑 while it plays, to play it again.',
  ];
  if (list.length === 0) return `${head.join('\n')}\n\n# Nothing pruned yet.\n`;
  const body = list.flatMap((p) => {
    const d = new Date(p.prunedAt);
    const day = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    return ['', `# ${p.from ? `from ${p.from.name}, ` : ''}${day}`, p.line];
  });
  return `${[...head, ...body].join('\n')}\n`;
}

/** The entry's line in `text` (at `index`, else the only one with its URL); null if it isn't there. */
export function entryLine(text: string, index: number, url: string): string | null {
  const doc = parsePlaylist(text);
  const entries = compilePlaylist(doc).entries;
  const at = locateEntry(entries, index, url);
  const line = at < 0 ? undefined : doc.lines[entries[at]!.line];
  return line?.kind === 'entry' ? line.raw.trim() : null;
}

/** The first playlist with an entry for `url` (same video, `pruneKey`), and that entry. */
export function findEntry(
  playlists: readonly { id: string; name: string; text: string }[],
  url: string,
): { line: string; title: string | null; from: { id: string; name: string } } | null {
  const key = pruneKey(url);
  if (!key) return null;
  for (const p of playlists) {
    const doc = parsePlaylist(p.text);
    const entry = compilePlaylist(doc).entries.find((e) => pruneKey(e.url) === key);
    const line = entry && doc.lines[entry.line];
    if (entry && line?.kind === 'entry') return { line: line.raw.trim(), title: entry.title, from: { id: p.id, name: p.name } };
  }
  return null;
}

/**
 * From `position` in the play `order`, stepping by `dir`, the first entry that isn't
 * pruned: its position, or -1 / `order.length` past either end.
 */
export function skipPruned(order: readonly number[], position: number, dir: 1 | -1, pruned: (entry: number) => boolean): number {
  let p = position;
  while (p >= 0 && p < order.length && pruned(order[p]!)) p += dir;
  return p;
}

// --- store ---------------------------------------------------------------------------

export async function loadPruned(area: KVArea): Promise<PrunedStore> {
  return parsePruned((await area.get(KEYS.pruned))[KEYS.pruned]);
}

/** Prune an entry. False: not a URL Wtv plays. */
export async function pruneEntry(area: KVArea, entry: PrunedEntry): Promise<boolean> {
  const next = withPruned(await loadPruned(area), entry);
  if (!next) return false;
  await area.set({ [KEYS.pruned]: next });
  return true;
}

/** Bring it back. False: it wasn't pruned. */
export async function restoreEntry(area: KVArea, url: string): Promise<boolean> {
  const store = await loadPruned(area);
  const next = withoutPruned(store, url);
  if (next === store) return false;
  await area.set({ [KEYS.pruned]: next });
  return true;
}
