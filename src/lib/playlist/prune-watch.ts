/**
 * Whether an entry is pruned, now and whenever that changes (pruned or brought back
 * anywhere: its 🗑, the playlists page, the page API). For the 🗑 over a playing entry, in
 * the entry's page (content script) and on the card page.
 */
import { browser } from 'wxt/browser';
import { KEYS } from '../storage';
import { isPruned, parsePruned } from './prune';

/** Calls `cb` with the current state, then on every change. Returns a stop function. */
export function watchPruned(url: string, cb: (pruned: boolean) => void): () => void {
  let stopped = false;
  let last: boolean | null = null;
  const tell = (pruned: boolean) => {
    if (stopped || pruned === last) return;
    last = pruned;
    cb(pruned);
  };
  const onChanged = (changes: Record<string, { newValue?: unknown }>, area: string) => {
    if (area === 'local' && KEYS.pruned in changes) tell(isPruned(parsePruned(changes[KEYS.pruned]!.newValue), url));
  };
  browser.storage.onChanged.addListener(onChanged);
  // storage.local directly: content scripts have no session area to wrap (browserAreas).
  browser.storage.local.get(KEYS.pruned).then(
    (got) => tell(isPruned(parsePruned(got[KEYS.pruned]), url)),
    () => tell(false),
  );
  return () => {
    stopped = true;
    browser.storage.onChanged.removeListener(onChanged);
  };
}
