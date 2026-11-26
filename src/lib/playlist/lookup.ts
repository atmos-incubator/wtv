/**
 * Any playlist by id: a built-in, the Pruned playlist (made from the pruned entries as it's
 * asked for), or one of your own.
 */
import type { KVArea } from '../storage';
import { BUILTIN_PLAYLISTS, getBuiltinPlaylist } from './builtin-bundle';
import { PRUNED_PLAYLIST_ID, PRUNED_PLAYLIST_NAME, loadPruned, prunedPlaylistText } from './prune';
import { getPlaylist, listPlaylists } from './store';

export interface AnyPlaylist {
  id: string;
  name: string;
  text: string;
  /** A built-in or the Pruned playlist: its text isn't yours to change. */
  readOnly: boolean;
}

export async function prunedPlaylist(area: KVArea): Promise<AnyPlaylist> {
  return { id: PRUNED_PLAYLIST_ID, name: PRUNED_PLAYLIST_NAME, text: prunedPlaylistText(await loadPruned(area)), readOnly: true };
}

export async function getAnyPlaylist(area: KVArea, id: string): Promise<AnyPlaylist | null> {
  const builtin = getBuiltinPlaylist(id);
  if (builtin) return { id, name: builtin.name, text: builtin.text, readOnly: true };
  if (id === PRUNED_PLAYLIST_ID) return prunedPlaylist(area);
  const own = await getPlaylist(area, id);
  return own ? { id, name: own.name, text: own.text, readOnly: false } : null;
}

/** Your own (by name), then the built-ins: where a pruned URL is looked up. */
export async function listSourcePlaylists(area: KVArea): Promise<AnyPlaylist[]> {
  return [
    ...(await listPlaylists(area)).map((p) => ({ id: p.id, name: p.name, text: p.text, readOnly: false })),
    ...BUILTIN_PLAYLISTS.map((p) => ({ id: p.id, name: p.name, text: p.text, readOnly: true })),
  ];
}
