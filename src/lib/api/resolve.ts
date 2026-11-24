/**
 * Which playlist `wtv.play("meditation")` means. Pure.
 *
 *   1. An id, exactly (`builtin-cats`, or a saved playlist's id).
 *   2. A name, ignoring case and extra spaces. Your own playlists first: a built-in's copy
 *      keeps its name, and the copy is the one you've changed. Two of your own (or two
 *      built-ins) with that name: an error that lists their ids.
 *   3. A built-in's file name (`cats` for `builtin-cats`).
 */
import { BUILTIN_PREFIX } from '../playlist/builtin';

export interface PlaylistRef {
  id: string;
  name: string;
  builtin: boolean;
}

export type Resolved = { ok: true; id: string } | { ok: false; error: string };

export function normalizeName(name: string): string {
  return name.trim().replace(/\s+/g, ' ').toLowerCase();
}

export function resolvePlaylist(query: unknown, playlists: readonly PlaylistRef[]): Resolved {
  if (typeof query !== 'string' || query.trim() === '') return { ok: false, error: 'play() needs a playlist name or id' };
  const byId = playlists.find((p) => p.id === query);
  if (byId) return { ok: true, id: byId.id };

  const name = normalizeName(query);
  const named = playlists.filter((p) => normalizeName(p.name) === name);
  for (const group of [named.filter((p) => !p.builtin), named.filter((p) => p.builtin)]) {
    if (group.length === 1) return { ok: true, id: group[0]!.id };
    if (group.length > 1) {
      return {
        ok: false,
        error: `${group.length} playlists are named "${query.trim()}"; play one by its id: ${group.map((p) => p.id).join(', ')}`,
      };
    }
  }

  const stem = playlists.find((p) => p.builtin && p.id === `${BUILTIN_PREFIX}${name}`);
  if (stem) return { ok: true, id: stem.id };
  return { ok: false, error: `no playlist named "${query.trim()}"` };
}
