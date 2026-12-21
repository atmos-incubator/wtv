/**
 * Which playlist `wtv.play("meditation")` means. Pure.
 *
 *   1. An id, exactly (`builtin-cats`, or a saved playlist's id).
 *   2. A name, ignoring case and extra spaces. Your own playlists first: a built-in's copy
 *      keeps its name, and the copy is the one you've changed. Two of your own (or two
 *      built-ins) with that name: an error that lists their ids.
 *   3. A built-in's file name (`cats` for `builtin-cats`).
 *
 * `wtv.assign()` and `wtv.move()` add to one of your own (resolveOwnPlaylist): the same, and failing that,
 * the first whose name has the query in it as a keyword; none: `missing`, so it makes one.
 * `wtv.add()` takes your own by id or exact name only (resolveOwnExact): no keywords, so
 * "Jazz" makes a "Jazz" rather than filling "Jazz fusion".
 */
import { BUILTIN_PREFIX } from '../playlist/builtin';

export interface PlaylistRef {
  id: string;
  name: string;
  builtin: boolean;
}

export type Resolved = { ok: true; id: string } | { ok: false; error: string };
/** `missing`: no playlist of yours is named anything like it (resolveOwnPlaylist). */
export type ResolvedOwn = { ok: true; id: string } | { ok: false; error: string; missing?: true };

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

/**
 * One of your own playlists (`playlists`: yours only, in name order), for `wtv.assign()` and `wtv.move()`:
 * by id or name as resolvePlaylist does, else the first whose name starts with the query,
 * else the first that has it anywhere, else the first with every word of it (case and
 * spacing ignored throughout). Two of yours with exactly that name is still an error.
 */
export function resolveOwnPlaylist(query: unknown, playlists: readonly PlaylistRef[], method = 'assign'): ResolvedOwn {
  if (typeof query !== 'string' || query.trim() === '') return { ok: false, error: `${method}() needs a playlist name or id` };
  const exact = resolvePlaylist(query, playlists);
  if (exact.ok || !exact.error.startsWith('no playlist named')) return exact;
  const q = normalizeName(query);
  const words = q.split(' ');
  const names = playlists.map((p) => ({ id: p.id, name: normalizeName(p.name) }));
  const match =
    names.find((p) => p.name.startsWith(q)) ??
    names.find((p) => p.name.includes(q)) ??
    names.find((p) => words.every((w) => p.name.includes(w)));
  return match
    ? { ok: true, id: match.id }
    : { ok: false, error: `none of your playlists is named like "${query.trim()}"`, missing: true };
}

/**
 * One of your own playlists (`playlists`: yours only) by id, or by name ignoring case and
 * extra spaces, for `wtv.add()`. None: `missing`, so it makes one. Two with the name: an error.
 */
export function resolveOwnExact(query: string, playlists: readonly PlaylistRef[]): ResolvedOwn {
  const byId = playlists.find((p) => p.id === query);
  if (byId) return { ok: true, id: byId.id };
  const name = normalizeName(query);
  const named = playlists.filter((p) => normalizeName(p.name) === name);
  if (named.length === 1) return { ok: true, id: named[0]!.id };
  if (named.length > 1) {
    return { ok: false, error: `${named.length} playlists are named "${query.trim()}"; add by its id: ${named.map((p) => p.id).join(', ')}` };
  }
  return { ok: false, error: `none of your playlists is named "${query.trim()}"`, missing: true };
}
