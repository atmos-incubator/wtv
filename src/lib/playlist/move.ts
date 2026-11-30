/**
 * Moving an entry to another playlist (the playlists page's Move menu), pure parts: which
 * playlists to offer (the ones moved to lately first, then all of them by name), the
 * recent list (KEYS.moveTargets, local; not in backups), and the move itself on two texts.
 *
 * An entry moves as its lines: its own line (title and options) and its own `[ads]` /
 * `[show]` blocks, the lines withoutEntries removes with it.
 */
import {
  compilePlaylist,
  entryLines,
  parsePlaylist,
  serializePlaylist,
  withEntryLinesAdded,
  withoutEntries,
  type PlaylistEntry,
} from './format';
import { pruneKey } from './prune';

/** Playlists moved to lately, offered first. */
export const MAX_RECENT_TARGETS = 5;

export function parseRecentTargets(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const ids = raw.filter((id): id is string => typeof id === 'string' && id !== '');
  return [...new Set(ids)].slice(0, MAX_RECENT_TARGETS);
}

/** `id` first, then the others it had. */
export function withRecentTarget(recent: readonly string[], id: string): string[] {
  return [id, ...recent.filter((r) => r !== id)].slice(0, MAX_RECENT_TARGETS);
}

/**
 * The playlists an entry of `currentId` can move to: those picked lately (most recent first),
 * and all of them by name. The current one is in neither; a recent one is in both.
 */
export function moveTargets<T extends { id: string; name: string }>(
  playlists: readonly T[],
  recent: readonly string[],
  currentId: string | null,
): { recent: T[]; all: T[] } {
  const others = playlists.filter((p) => p.id !== currentId);
  const byId = new Map(others.map((p) => [p.id, p]));
  return {
    recent: recent.flatMap((id) => byId.get(id) ?? []),
    all: [...others].sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base', numeric: true })),
  };
}

/** A playlist already has it: the same video, from the same start to the same end. */
export function hasSameEntry(
  entries: readonly PlaylistEntry[],
  entry: Pick<PlaylistEntry, 'url' | 'startS' | 'endS'>,
): boolean {
  const key = pruneKey(entry.url);
  return entries.some((e) => pruneKey(e.url) === key && e.startS === entry.startS && e.endS === entry.endS);
}

export interface MovedEntry {
  /** The source text without the entry (as it was, when copying). */
  from: string;
  /** The target text with it (as it was, when it already had it). */
  to: string;
  /** False: the target already had it, so nothing was added there. */
  added: boolean;
  entry: PlaylistEntry;
}

/**
 * Move entry `index` (counting entries, not lines) of `fromText` into `toText`; `copy`
 * leaves the source as it is. Null if there's no such entry, or it isn't `url` (the text
 * changed since the entry was shown).
 */
export function moveEntry(fromText: string, toText: string, index: number, url: string, copy = false): MovedEntry | null {
  const from = parsePlaylist(fromText);
  const entry = compilePlaylist(from).entries[index];
  const lines = entryLines(from, index);
  if (!entry || entry.url !== url || lines.length === 0) return null;
  const to = parsePlaylist(toText);
  const added = !hasSameEntry(compilePlaylist(to).entries, entry);
  return {
    from: copy ? fromText : serializePlaylist(withoutEntries(from, new Set([index]))),
    to: added ? serializePlaylist(withEntryLinesAdded(to, lines)) : toText,
    added,
    entry,
  };
}
