/**
 * Private playlists and the page API. Pure.
 *
 * A playlist of yours marked private (StoredPlaylist.private, a switch on the playlists page)
 * doesn't exist as far as `window.wtv` is concerned: not listed, not found by name or id, and
 * never named. The `apiPrivatePlaylists` setting (Wtv popup) lets pages have them all,
 * without touching the playlists' own switches. Nothing else in Wtv treats them differently.
 */
import type { StoredPlaylist } from '../playlist/store';

/** The ids of your playlists that pages can't know about. */
export function hiddenPlaylistIds(
  own: readonly Pick<StoredPlaylist, 'id' | 'private'>[],
  includePrivate: boolean,
): ReadonlySet<string> {
  return new Set(includePrivate ? [] : own.filter((p) => p.private === true).map((p) => p.id));
}

/** A playlist as a page may see it named: null if it's hidden. */
export function unlessHidden<T extends { id: string }>(playlist: T | null, hidden: ReadonlySet<string>): T | null {
  return playlist && !hidden.has(playlist.id) ? playlist : null;
}
