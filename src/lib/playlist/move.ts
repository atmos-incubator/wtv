/**
 * Moving an entry to another playlist (the playlists page's Move menu, and the page API's
 * `move()` for the playing one, runner.ts movePlaying), pure parts: which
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
  entry: SameEntry,
): boolean {
  return sameEntryIndex(entries, entry) !== -1;
}

type SameEntry = Pick<PlaylistEntry, 'url' | 'startS' | 'endS'>;

/** The first entry that's the same video from the same start to the same end; -1: none. */
function sameEntryIndex(entries: readonly PlaylistEntry[], entry: SameEntry): number {
  const key = pruneKey(entry.url);
  return entries.findIndex((e) => pruneKey(e.url) === key && e.startS === entry.startS && e.endS === entry.endS);
}

/**
 * Where a playing entry is in its playlist's text now: at `index`, unless the text changed
 * since it started, else the first that's the same. By start and end too, not only the URL:
 * another part of the same video is another entry. -1: not there any more.
 */
export function findPlaying(entries: readonly PlaylistEntry[], index: number, entry: SameEntry): number {
  const at = entries[index];
  return at && hasSameEntry([at], entry) ? index : sameEntryIndex(entries, entry);
}

/** Where an entry of a run is saved: a playlist, and which entry of it (from 0). */
export interface SavedPlace {
  playlistId: string;
  index: number;
}

/** Entries moved out of a run's playlist while it played (index in the run → where to). */
export type MovedOut = Record<string, SavedPlace>;

/**
 * Where entry `index` of a run of `playlistId` is saved now: where it was moved to, else in
 * the run's playlist, less the entries before it that were moved out.
 */
export function savedPlace(playlistId: string, index: number, moved: MovedOut = {}): SavedPlace {
  const to = moved[index];
  if (to) return to;
  return { playlistId, index: index - Object.keys(moved).filter((i) => Number(i) < index).length };
}

/** `moved` after entry `index` went to `place`. Back in the run's own playlist: not moved out any more. */
export function withMovedOut(moved: MovedOut = {}, playlistId: string, index: number, place: SavedPlace): MovedOut {
  const { [index]: _was, ...rest } = moved;
  return place.playlistId === playlistId ? rest : { ...rest, [index]: place };
}

export interface MovedEntry {
  /** The source text without the entry (as it was, when copying). */
  from: string;
  /** The target text with it (as it was, when it already had it). */
  to: string;
  /** False: the target already had it, so nothing was added there. */
  added: boolean;
  /** Which entry of the target it is now (the one it already had, if so). */
  toIndex: number;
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
  const there = sameEntryIndex(compilePlaylist(to).entries, entry);
  const added = there === -1;
  return {
    from: copy ? fromText : serializePlaylist(withoutEntries(from, new Set([index]))),
    to: added ? serializePlaylist(withEntryLinesAdded(to, lines)) : toText,
    added,
    // Added at the top.
    toIndex: added ? 0 : there,
    entry,
  };
}
