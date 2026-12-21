/**
 * Background playlist runner. One running playlist per tab; state in storage.session so
 * it survives service-worker restarts. Every operation runs through one queue, so
 * overlapping events (an `ended` and a navigation, say) can't both advance.
 *
 * Moving to an entry: blackout the current page, bump `gen`, navigate the tab to the
 * entry URL plus a `#wtv:` hash (start time + title: see hash.ts). The new page's frames
 * say hello; the runner answers with the entry (title, ad program) if the
 * page is that entry. The top frame keeps its blackout up until something plays.
 *
 * End of an entry, whichever comes first:
 *   - a frame reports `ended` (the `ended` event, or playback reaching the last 0.25 s);
 *   - the tab navigates off the entry after a frame reported `near-end` (last 20 s:
 *     YouTube autoplay / end screens can pre-empt `ended`).
 * Navigating off the entry *before* near-end is the user doing something else: the
 * runner detaches and waits for Resume instead of hijacking the tab.
 *
 * An entry with an end time (`end=` / `dur=`) reports `ended` when the media reaches it.
 *
 * Gone: a frame that sees the site's `unavailable` role reports `gone`. The entry is
 * marked gone in the media library, the tab shows "Unavailable: <title>" for 3 s (in TV
 * mode or kept maximized: no notice, the next entry straight away), and
 * the runner moves on.
 *
 * Media library (media-library/): `playing` records the play (status ok, last played);
 * frames report what they learn about the entry (PL_INFO: title, creator, duration,
 * thumbnail), always filed under the runner's own entry URL, never one a page names.
 *
 * Volume: an entry plays at its `vol=`, else the level the viewer last set for the media
 * (library; first for built-ins, whose text can't change). A ↑ / ↓ during the entry
 * (PL_INFO { volume }) goes to the library, the run, and the playlist's text as `vol=`.
 *
 * Order (order.ts): entries play in `order`, which is shuffled once at start when
 * shuffling, so Previous retraces it. Looping: past the last entry, a new lap starts
 * (reshuffled when shuffling); otherwise the run finishes.
 *
 * Pages and posts (`view=read` / `scroll` / `card`): a read / scroll entry is its own
 * page, shown by the content script there (page-show/), which reports `ended` when it's
 * done; the hash says so (`v=`), so the page doesn't wait for a video. A card entry
 * plays on the extension's card page, which says hello like a page, asks for the post
 * (PL_POST), and reports `ended` when its time is up. Where the post comes from
 * (posts/source.ts), decided as the entry starts:
 *   - `page`: the site has post selectors (and Wtv has access to it). The tab goes to
 *     the post's own page first (`v=card`, behind the blackout), whose content script
 *     reads the post with them and sends it (PL_PAGE_POST); then on to the card page.
 *     A post with an embedded player (the `postEmbed` role) stays on its page instead:
 *     the content script frames the card page over it and lifts the player into a slot
 *     beside the post (posts/embed.ts); the framed card page talks to the runner as usual.
 *     The page is the user's own session, so it works signed in. Its address may change
 *     while it's read (SPAs tidy their URLs); that doesn't count as leaving.
 *   - `api`: straight to the card page; the post is fetched here through the site's
 *     adapter (posts/), anonymously. Also the fallback when reading the page failed.
 *
 * Where it plays (StartTarget): a new tab (the playlists page, the explorer), or for the page
 * API (api/controller.ts) a popup window of its own, or that page's earlier player tab.
 *
 * One URL (openUrl, the page API's `open()`): a run of one entry in no playlist. The caller
 * has checked that Wtv is enabled on its site, but a page there can still redirect anywhere,
 * so until it has played, landing on a page off the enabled sites closes the tab
 * (offEnabledSites). After that, leaving is the viewer's doing: detached, as usual.
 *
 * The playlist is snapshotted when it starts; edits apply the next time it's played.
 * Starting one also records when it last played, for the explorer's order (explore.ts).
 *
 * Pruned entries (prune.ts) are skipped as the run moves on, whenever they were pruned,
 * except by the Pruned playlist itself. An entry it's told to play (▶ on it, Resume) plays
 * anyway. Pruning the playing entry moves on to the next; Previous can still go back to
 * one pruned in this run (`prunedHere`), so a slip can be undone with its 🗑.
 *
 * Moved entries (movePlaying, the page API's `move()`): the playing entry goes to another
 * playlist and out of its own, and plays on. The run skips it from then on, both ways, and
 * remembers where it went (`moved`), so its volume, a prune or another move finds it there.
 *
 * Toasts (showToast): pruning or restoring the playing entry, or the page API assigning
 * it, is confirmed over the entry. A prune moves on, so its toast goes with the next
 * entry (`toast`, for that gen), said as that page starts.
 */
import { browser } from 'wxt/browser';
import { browserAreas } from '../browser-storage';
import { isWebUrl } from '../permissions';
import { KEYS } from '../storage';
import { setMaximized, setTvMode, watchingFullView } from '../view/controller';
import { compilePlaylist, isPageView, parsePlaylist, type PlaylistEntry, type ViewMode } from './format';
import { withEntryVolume } from './volume-edit';
import { withWtvHash } from './hash';
import { sameEntryUrl } from './match';
import { findPlaying, moveEntry, savedPlace, withMovedOut, type MovedOut, type SavedPlace } from './move';
import { nextLap, reshuffle, startOrder, validOrder } from './order';
import {
  PL_APPLY,
  PL_COMMAND,
  PL_HELLO,
  PL_INFO,
  PL_MEDIA,
  PL_PAGE_POST,
  PL_POST,
  PL_RUNS,
  PL_STATE,
  OPENED_PLAYLIST_ID,
  parsePlaylistRequest,
  type EntryInfo,
  type MediaEvent,
  type MediaInfo,
  type PlaylistApply,
  type PostResult,
  type RunnerSummary,
  type RunSummary,
  type StepOp,
  type Toast,
  PL_TOAST,
} from './messages';
import { parsePlays, withPlay } from './explore';
import { getBuiltinPlaylist } from './builtin-bundle';
import { getAnyPlaylist, listSourcePlaylists } from './lookup';
import {
  PRUNED_PLAYLIST_ID,
  entryLine,
  findEntry,
  isPruned,
  loadPruned,
  pruneEntry,
  restoreEntry,
  skipPruned,
  type PrunedEntry,
} from './prune';
import { renderEntry } from './format';
import { getPlaylist, savePlaylist } from './store';
import { getRecord } from '../media-library/db';
import { libraryKey } from '../media-library/record';
import { updateMedia } from '../media-library/service';
import { cardDurationS, findPostAdapter, postTitle } from '../posts/adapters';
import { fetchPost } from '../posts/fetch';
import { embedCardDurationS } from '../posts/embed-layout';
import { cardSource, type CardSource } from '../posts/source';
import { originPatternsFor } from './match';
import { BUNDLED_SITES } from '../sites/bundled';
import { isEnabledUrl } from '../sites/enabled';
import { loadOverrideStore } from '../sites/override-store';
import type { ProgramItem } from '../overlay/program';

interface RunEntry {
  url: string;
  title: string | null;
  startS: number | null;
  /** Missing in runs started before end times existed. */
  endS?: number | null;
  ads: ProgramItem[] | null;
  /** Missing in runs started before views existed: video. */
  view?: ViewMode;
  show?: ProgramItem[] | null;
  /** Missing in runs started before page views: the default. */
  speed?: number | null;
  /** `vol=`, 0–1 (kept up to date with ↑ / ↓ during the run). Missing in older runs: none. */
  volume?: number | null;
}

export interface RunnerState {
  playlistId: string;
  name: string;
  /** In playlist order. */
  entries: RunEntry[];
  /** Entry indexes in play order (missing in runs started before shuffle: in order). */
  order?: number[];
  /** Position in the play order. */
  index: number;
  shuffle?: boolean;
  loop?: boolean;
  /** Laps started so far, from 1. */
  lap?: number;
  gen: number;
  /** navigating: waiting for the entry's page. playing: on it. detached: user went elsewhere. */
  phase: 'navigating' | 'playing' | 'detached';
  /** The entry's URL as the tab actually shows it (after redirects). */
  currentUrl: string | null;
  nearEnd: boolean;
  /** openUrl(): until its entry (this gen) has played, the tab may only be on enabled sites. */
  guarded?: boolean;
  /** A `view=card` entry (this gen): where its post comes from, and what its page said. */
  card?: { source: CardSource; result: PostResult | null; inPage?: boolean } | null;
  /** Entries (playlist order) pruned during this run: Previous may go back to them. */
  prunedHere?: number[];
  /** Entries (playlist order) moved to another playlist during this run (movePlaying): skipped. */
  moved?: MovedOut;
  /** Said as the entry of this gen starts (a prune moved on to it). */
  toast?: (Toast & { gen: number }) | null;
}

type RunnerStore = Record<string, RunnerState>;

export const PLAYLIST_COMMANDS = { next: 'next', previous: 'previous' } as const;

/** How long "Unavailable: <title>" shows before the next entry. */
const GONE_DWELL_MS = 3000;

let queue: Promise<unknown> = Promise.resolve();
function serial<T>(task: () => Promise<T>): Promise<T> {
  const next = queue.then(task);
  queue = next.catch((err: unknown) => console.error('[wtv] playlist runner:', err));
  return next;
}

async function load(): Promise<RunnerStore> {
  const raw = (await browser.storage.session.get(KEYS.runner))[KEYS.runner];
  return typeof raw === 'object' && raw !== null ? (raw as RunnerStore) : {};
}

async function put(tabId: number, state: RunnerState | null): Promise<void> {
  const store = await load();
  if (state) store[tabId] = state;
  else delete store[tabId];
  await browser.storage.session.set({ [KEYS.runner]: store });
}

/** The play order (validated) and the entry at `position` in it. */
function playOrder(state: RunnerState): number[] {
  return validOrder(state.order, state.entries.length);
}

function entryAt(state: RunnerState, position = state.index): RunEntry | undefined {
  const i = playOrder(state)[position];
  return i === undefined ? undefined : state.entries[i];
}

function displayTitle(entry: RunEntry): string {
  if (entry.title) return entry.title;
  try {
    return new URL(entry.url).hostname;
  } catch {
    return entry.url;
  }
}

async function toTop(tabId: number, msg: PlaylistApply): Promise<void> {
  await browser.tabs.sendMessage(tabId, msg, { frameId: 0 }).catch(() => undefined);
}

function withoutHash(url: string): string {
  return url.split('#')[0] ?? url;
}

/**
 * Which entries (playlist order) to pass over going `dir`: moved to another playlist, or
 * pruned (but not in the Pruned playlist); null: none.
 */
async function skipTest(state: RunnerState, dir: 1 | -1): Promise<((entry: number) => boolean) | null> {
  const moved = state.moved ?? {};
  const store = state.playlistId === PRUNED_PLAYLIST_ID ? {} : await loadPruned(browserAreas().local).catch(() => ({}));
  if (Object.keys(store).length === 0 && Object.keys(moved).length === 0) return null;
  const here = new Set(dir === -1 ? (state.prunedHere ?? []) : []);
  return (i) => i in moved || (!here.has(i) && isPruned(store, state.entries[i]?.url ?? ''));
}

async function finish(tabId: number, state: RunnerState, why = 'finished'): Promise<void> {
  console.info(`[wtv] playlist "${state.name}" ${why} in tab ${tabId}`);
  await put(tabId, null);
  await toTop(tabId, { type: PL_APPLY, op: 'release' });
}

/**
 * Move to the entry at `index` in the play order. `dir`: the way the run is going, past
 * pruned and moved entries (1: on, -1: back); 0: that entry, whatever it is.
 */
async function goTo(tabId: number, state: RunnerState, index: number, dir: 1 | -1 | 0 = 1, toast: Toast | null = null): Promise<void> {
  const skip = dir === 0 ? null : await skipTest(state, dir);
  let from = state;
  let position = index;
  if (skip) {
    position = skipPruned(playOrder(state), position, dir === -1 ? -1 : 1, skip);
    // Nothing to go back to: this one again.
    if (position < 0) position = state.index;
  }
  if (position >= state.entries.length) {
    if (!state.loop) return finish(tabId, state);
    const lap = (state.lap ?? 1) + 1;
    console.info(`[wtv] playlist "${state.name}" looping in tab ${tabId}: lap ${lap}`);
    from = { ...state, order: nextLap(playOrder(state), state.shuffle ?? false), lap };
    position = skip ? skipPruned(playOrder(from), 0, 1, skip) : 0;
    if (position >= state.entries.length) return finish(tabId, state, 'stopped (every entry is pruned or moved)');
  }
  position = Math.max(0, position);
  const next: RunnerState = {
    ...from,
    index: position,
    gen: state.gen + 1,
    phase: 'navigating',
    currentUrl: null,
    nearEnd: false,
    guarded: state.playlistId === OPENED_PLAYLIST_ID,
    card: null,
    toast: toast ? { ...toast, gen: state.gen + 1 } : null,
  };
  const entry = entryAt(next)!;
  if (entry.view === 'card') next.card = { source: await postSource(entry.url), result: null };
  await put(tabId, next);
  // Go dark on the page we're leaving, so its end screen / autoplay never shows.
  // `gen`: a new move, so a new loading picture (not the one the page was still showing).
  await toTop(tabId, { type: PL_APPLY, op: 'blackout', title: displayTitle(entry), notice: false, gen: next.gen });
  await browser.tabs.update(tabId, { url: entryPageUrl(entry, next.gen, next.card?.source ?? null) });
}

/** A card entry: its page when the site has post selectors and Wtv may run there, else the API. */
async function postSource(url: string): Promise<CardSource> {
  const overrides = await loadOverrideStore(browserAreas().local).catch(() => ({}));
  if (cardSource(url, BUNDLED_SITES, overrides) !== 'page') return 'api';
  const origins = originPatternsFor([url]);
  const allowed = origins.length > 0 && (await browser.permissions.contains({ origins }).catch(() => false));
  return allowed ? 'page' : 'api';
}

/**
 * Where the tab goes for an entry. Posts from the API: the card page (`gen` makes each
 * visit a new page). Otherwise the entry itself, with a #wtv: hash that lets the new page
 * black out (and know its start / end time, or that it's a page show, or a post to read)
 * before it paints, without waiting for the hello round trip.
 */
function entryPageUrl(entry: RunEntry, gen: number, source: CardSource | null): string {
  if (entry.view === 'card' && source !== 'page') return cardPageUrl(gen);
  const view = entry.view && (isPageView(entry.view) || entry.view === 'card') ? entry.view : null;
  return withWtvHash(entry.url, { t: entry.startS, end: entry.endS ?? null, title: entry.title, view, gen });
}

const cardPageUrl = (gen: number) => browser.runtime.getURL(`/card.html?gen=${gen}`);

function sameHost(a: string, b: string | undefined): boolean {
  try {
    return b !== undefined && new URL(a).hostname === new URL(b).hostname;
  } catch {
    return false;
  }
}

/** Where a playlist plays. Default: a new tab in the current window. */
export interface StartTarget {
  /** Play in this tab instead (a page's earlier player window), if it's still open. */
  tabId?: number | null;
  /** A new popup window: no tabs, toolbar or bookmarks bar. */
  popup?: { width?: number; height?: number; left?: number; top?: number; focused: boolean } | null;
}

/** The tab the playlist will play in. */
async function openPlayer(target: StartTarget): Promise<number> {
  if (target.tabId !== undefined && target.tabId !== null) {
    const tab = await browser.tabs.get(target.tabId).catch(() => null);
    if (tab?.id !== undefined) {
      if (target.popup?.focused) {
        await browser.windows.update(tab.windowId, { focused: true }).catch(() => undefined);
        await browser.tabs.update(tab.id, { active: true }).catch(() => undefined);
      }
      return tab.id;
    }
  }
  if (target.popup) {
    const { focused, ...bounds } = target.popup;
    const win = await browser.windows.create({ type: 'popup', url: 'about:blank', focused, ...bounds });
    const id = win?.tabs?.[0]?.id;
    if (id === undefined) throw new Error('could not open a window');
    return id;
  }
  const tab = await browser.tabs.create({ url: 'about:blank', active: true });
  if (tab.id === undefined) throw new Error('could not open a tab');
  return tab.id;
}

/** `maximize`: keep each entry's video maximized (true), or stop (false); missing: as the tab is. */
type StartOptions = { tv: boolean; shuffle: boolean; loop: boolean; maximize?: boolean };

async function start(
  playlistId: string,
  from: number | null,
  options: StartOptions,
  target: StartTarget = {},
): Promise<number> {
  const playlist = await getAnyPlaylist(browserAreas().local, playlistId);
  if (!playlist) throw new Error(`no playlist ${playlistId}`);
  const { entries } = compilePlaylist(parsePlaylist(playlist.text));
  if (entries.length === 0) throw new Error(`playlist "${playlist.name}" has no entries`);
  if (playlistId !== PRUNED_PLAYLIST_ID) {
    const pruned = await loadPruned(browserAreas().local).catch(() => ({}));
    if (entries.every((e) => isPruned(pruned, e.url))) throw new Error(`every entry in "${playlist.name}" is pruned`);
  }

  const tabId = await begin({ id: playlistId, name: playlist.name }, entries, from, options, target);
  await recordPlay(playlistId).catch((err: unknown) => console.warn('[wtv] could not record the play:', err));
  return tabId;
}

/** Play entries in a tab of their own (or the target's). */
async function begin(
  playlist: { id: string; name: string },
  entries: readonly PlaylistEntry[],
  from: number | null,
  options: StartOptions,
  target: StartTarget,
): Promise<number> {
  // Open the tab first and save the state before navigating, so the first page's hello
  // finds it.
  const tabId = await openPlayer(target);
  // A tab that played something before: its pages' late events carry older gens.
  const previous = (await load())[tabId];
  const { order, index } = startOrder(entries.length, from, options.shuffle);
  const state: RunnerState = {
    playlistId: playlist.id,
    name: playlist.name,
    entries: entries.map(({ url, title, startS, endS, ads, view, show, speed, volume }) => ({
      url,
      title,
      startS,
      endS,
      ads,
      view,
      show,
      speed,
      volume,
    })),
    order,
    index,
    shuffle: options.shuffle,
    loop: options.loop,
    lap: 1,
    gen: previous?.gen ?? 0,
    phase: 'navigating',
    currentUrl: null,
    nearEnd: false,
  };
  await put(tabId, state);
  if (options.tv) await setTvMode(tabId, true);
  // Before the first page: it maximizes once its video is up (VIEW_READY), like every next one.
  if (options.maximize !== undefined) await setMaximized(tabId, options.maximize);
  // An entry's own ▶ plays it, pruned or not; from the top, pruned ones are passed over.
  await goTo(tabId, state, index, from === null ? 1 : 0);
  return tabId;
}

/** Start a playlist (queued with everything else the runner does). Resolves to its tab. */
export function startPlaylist(
  playlistId: string,
  from: number | null,
  options: StartOptions,
  target: StartTarget = {},
): Promise<number> {
  return serial(() => start(playlistId, from, options, target));
}

/**
 * Play one URL, in no playlist. Only for a URL the caller has checked (isEnabledUrl): this
 * watches where it leads, not where it starts.
 */
export function openUrl(url: string, title: string | null, options: Omit<StartOptions, 'shuffle'>, target: StartTarget = {}): Promise<number> {
  const { entries } = compilePlaylist(parsePlaylist(renderEntry(url, title)));
  return serial(() => begin({ id: OPENED_PLAYLIST_ID, name: 'Opened link' }, entries, 0, { ...options, shuffle: false }, target));
}

/** Next / previous / stop / resume / reshuffle in a tab (queued). */
export function stepPlaylist(tabId: number, op: StepOp): Promise<void> {
  return serial(() => step(tabId, op));
}

/** The entry playing in a tab, and where it's saved. */
export interface PlayingEntry {
  url: string;
  title: string | null;
  startS: number | null;
  endS: number | null;
  place: SavedPlace;
}

export function playingEntry(tabId: number): Promise<PlayingEntry | null> {
  return serial(async () => {
    const state = (await load())[tabId];
    const index = state && playOrder(state)[state.index];
    const entry = state && entryAt(state);
    if (!entry || index === undefined) return null;
    const { url, title, startS, endS = null } = entry;
    return { url, title, startS, endS, place: savedPlace(state.playlistId, index, state.moved) };
  });
}

export interface MovedPlaying {
  playlist: { id: string; name: string };
  /** The playlist it was in; null: none (openUrl). */
  from: { id: string; name: string } | null;
  url: string;
  title: string | null;
  /** False: the target already had it. */
  added: boolean;
  /** False: its own playlist can't be changed (a built-in, the Pruned playlist), or it was in none. */
  removed: boolean;
}

/**
 * Move the playing entry, as its lines (title, options, its own `[ads]` / `[show]` blocks),
 * to one of your playlists (`id`), or a new one named `name`. It plays on. Queued with the
 * volume writes, which change the same texts. Saved there first, then removed here, so a
 * failure in between can't lose it.
 */
export function movePlaying(tabId: number, target: { id: string } | { name: string }): Promise<MovedPlaying> {
  return serial(async () => {
    const local = browserAreas().local;
    const state = (await load())[tabId];
    const index = state && playOrder(state)[state.index];
    const entry = state && entryAt(state);
    if (!entry || index === undefined) throw new Error('nothing is playing');

    const place = savedPlace(state.playlistId, index, state.moved);
    const opened = place.playlistId === OPENED_PLAYLIST_ID;
    const source = opened
      ? { id: place.playlistId, name: state.name, text: renderEntry(entry.url, entry.title), readOnly: true }
      : await getAnyPlaylist(local, place.playlistId);
    const entries = source ? compilePlaylist(parsePlaylist(source.text)).entries : [];
    const at = findPlaying(entries, place.index, { url: entry.url, startS: entry.startS, endS: entry.endS ?? null });
    if (!source || at === -1) throw new Error(`the playing entry isn’t in ${source ? `"${source.name}"` : 'its playlist'} any more`);

    const to = 'id' in target ? await getPlaylist(local, target.id) : null;
    if ('id' in target && !to) throw new Error(`no playlist ${target.id}`);
    if (to?.id === source.id) throw new Error(`the playing entry is already in "${to.name}"`);
    const moved = moveEntry(source.text, to?.text ?? '', at, entries[at]!.url, source.readOnly);
    if (!moved) throw new Error(`could not move ${entry.url}`);

    const saved =
      to && !moved.added ? to : await savePlaylist(local, { id: to?.id, name: to?.name ?? ('name' in target ? target.name : ''), text: moved.to });
    if (!source.readOnly) {
      await savePlaylist(local, { id: source.id, name: source.name, text: moved.from });
      const now = withMovedOut(state.moved, state.playlistId, index, { playlistId: saved.id, index: moved.toIndex });
      await put(tabId, { ...state, moved: now });
    }
    console.info(`[wtv] ${source.readOnly ? 'copied' : 'moved'} ${entry.url} to "${saved.name}"`);
    return {
      playlist: { id: saved.id, name: saved.name },
      from: opened ? null : { id: source.id, name: source.name },
      url: moved.entry.url,
      title: moved.entry.title,
      added: moved.added,
      removed: !source.readOnly,
    };
  });
}

/** What's playing in a tab, if anything. */
export function runnerSummary(tabId: number): Promise<RunnerSummary | null> {
  return serial(() => summary(tabId));
}

async function recordPlay(playlistId: string): Promise<void> {
  const local = browserAreas().local;
  const plays = parsePlays((await local.get(KEYS.playlistPlays))[KEYS.playlistPlays]);
  await local.set({ [KEYS.playlistPlays]: withPlay(plays, playlistId, Date.now()) });
}

async function step(tabId: number, op: StepOp): Promise<void> {
  const state = (await load())[tabId];
  if (!state) return;
  switch (op) {
    case 'next':
      return goTo(tabId, state, state.index + 1, 1);
    case 'previous':
      return goTo(tabId, state, state.index - 1, -1);
    case 'resume':
      return goTo(tabId, state, state.index, 0);
    case 'prune': {
      const index = playOrder(state)[state.index];
      const entry = entryAt(state);
      if (index === undefined || !entry) return;
      await pruneEntry(browserAreas().local, await prunedEntry(state, index, entry));
      console.info(`[wtv] pruned ${entry.url}`);
      const next = { ...state, prunedHere: [...new Set([...(state.prunedHere ?? []), index])] };
      await put(tabId, next);
      const toast = prunedToast(await entryName(entry));
      if (state.phase === 'detached') return showToast(tabId, toast);
      return goTo(tabId, next, state.index + 1, 1, toast);
    }
    case 'unprune': {
      const entry = entryAt(state);
      if (!entry || !(await restoreEntry(browserAreas().local, entry.url))) return;
      console.info(`[wtv] restored ${entry.url}`);
      showToast(tabId, restoredToast(await entryName(entry)));
      return;
    }
    case 'reshuffle': {
      // The current entry keeps playing; what comes after it is new.
      if (!state.shuffle) return;
      const play = reshuffle({ order: playOrder(state), index: state.index });
      await put(tabId, { ...state, ...play });
      return;
    }
    case 'stop':
      await put(tabId, null);
      await toTop(tabId, { type: PL_APPLY, op: 'release' });
      return;
  }
}

/** What to call an entry in a toast: its title, else the library's, else its site. */
async function entryName(entry: RunEntry): Promise<string> {
  if (entry.title) return entry.title;
  const key = libraryKey(entry.url);
  const known = key ? await getRecord(key).catch(() => null) : null;
  return known?.title ?? displayTitle(entry);
}

export const prunedToast = (name: string): Toast => ({
  tone: 'prune',
  text: `Pruned “${name}”`,
  detail: 'Skipped in every playlist from now on',
});

export const restoredToast = (name: string): Toast => ({
  tone: 'restore',
  text: `Restored “${name}”`,
  detail: 'It plays again in every playlist',
});

/**
 * A confirmation over the entry playing in the tab: its page, or the card page. Not waited
 * for: it's only a confirmation, and a page that's busy (a long task, a dialog) would hold
 * up whatever it confirms.
 */
export function showToast(tabId: number, toast: Toast): void {
  void toTop(tabId, { type: PL_APPLY, op: 'toast', toast });
  void browser.runtime.sendMessage({ type: PL_TOAST, tabId, toast }).catch(() => undefined);
}

/**
 * The pruned record for the playing entry: its line in the playlist's text (options and
 * all), from that playlist; from the Pruned playlist or openUrl(), the first playlist that has it.
 */
async function prunedEntry(state: RunnerState, index: number, entry: RunEntry): Promise<PrunedEntry> {
  const local = browserAreas().local;
  const base = { url: entry.url, title: entry.title, prunedAt: Date.now() };
  if (state.playlistId !== PRUNED_PLAYLIST_ID && state.playlistId !== OPENED_PLAYLIST_ID) {
    const place = savedPlace(state.playlistId, index, state.moved);
    const playlist = await getAnyPlaylist(local, place.playlistId);
    const line = playlist ? entryLine(playlist.text, place.index, entry.url) : null;
    return { ...base, line: line ?? renderEntry(entry.url, entry.title), from: { id: place.playlistId, name: playlist?.name ?? state.name } };
  }
  const found = findEntry(await listSourcePlaylists(local), entry.url);
  return { ...base, line: found?.line ?? renderEntry(entry.url, entry.title), from: found?.from ?? null };
}

function onEntry(state: RunnerState, url: string): boolean {
  const entry = entryAt(state);
  if (!entry) return false;
  return sameEntryUrl(url, entry.url) || (state.currentUrl !== null && sameEntryUrl(url, state.currentUrl));
}

async function hello(tabId: number, frameId: number, url: string): Promise<EntryInfo | null> {
  const state = (await load())[tabId];
  if (!state || state.phase === 'detached') return null;
  const entry = entryAt(state);
  if (!entry) return null;

  if (frameId === 0) {
    if (state.phase === 'navigating') {
      await put(tabId, { ...state, phase: 'playing', currentUrl: withoutHash(url) });
    } else if (!onEntry(state, url)) {
      return null;
    }
  }
  return {
    gen: state.gen,
    url: entry.url,
    index: state.index,
    total: state.entries.length,
    playlist: state.name,
    title: entry.title,
    startS: entry.startS,
    endS: entry.endS ?? null,
    ads: entry.ads,
    view: entry.view ?? 'video',
    show: entry.show ?? null,
    speed: entry.speed ?? null,
    volume: await entryVolume(state, entry),
    toast: state.toast && state.toast.gen === state.gen ? { tone: state.toast.tone, text: state.toast.text, detail: state.toast.detail } : null,
  };
}

/** The volume the viewer last set for this media, from the library. */
async function savedVolume(url: string): Promise<number | null> {
  const key = libraryKey(url);
  if (!key) return null;
  return (await getRecord(key).catch(() => null))?.volume ?? null;
}

/**
 * The entry's volume: its `vol=` first (the playlist's own, shared with it), else the
 * library's. A built-in playlist's text can't be changed, so there the viewer's level (the
 * library's) comes first.
 */
async function entryVolume(state: RunnerState, entry: RunEntry): Promise<number | null> {
  const own = entry.volume ?? null;
  if (own !== null && !getBuiltinPlaylist(state.playlistId)) return own;
  return (await savedVolume(entry.url)) ?? own;
}

/**
 * The viewer set the volume while the entry played: keep it with the run, and write it
 * into the playlist's text as `vol=` (your own playlists; a built-in's is kept by the
 * library only). The entry is found at its index in the saved text, if that's still the
 * same URL, else as the one entry with that URL (locateEntry); otherwise (edited since) it's left.
 */
async function rememberVolume(tabId: number, state: RunnerState, volume: number): Promise<void> {
  const index = playOrder(state)[state.index];
  const entry = index === undefined ? undefined : state.entries[index];
  if (index === undefined || !entry) return;
  const entries = state.entries.map((e, i) => (i === index ? { ...e, volume } : e));
  await put(tabId, { ...state, entries });

  const place = savedPlace(state.playlistId, index, state.moved);
  if (getBuiltinPlaylist(place.playlistId)) return;
  const local = browserAreas().local;
  const playlist = await getPlaylist(local, place.playlistId);
  if (!playlist) return;
  const text = withEntryVolume(playlist.text, place.index, entry.url, volume);
  if (text === null) {
    console.info(`[wtv] "${playlist.name}" changed since it started; the volume for ${entry.url} isn't written to it`);
    return;
  }
  if (text === playlist.text) return;
  // An open playlists page with unsaved edits carries this into them (volume-edit.ts carryVolumes).
  await savePlaylist(local, { id: playlist.id, name: playlist.name, text });
  console.info(`[wtv] "${playlist.name}": ${entry.url} at vol=${Math.round(volume * 100)}`);
}

/**
 * The post's page read it (`page` source): keep what it said and move on to the card
 * page. Same gen: the card page belongs to this entry. `inPage` (it has an embedded
 * player): the page frames the card page itself, so the tab stays.
 */
async function pagePost(tabId: number, frameId: number, gen: number, result: PostResult, inPage: boolean): Promise<void> {
  const state = (await load())[tabId];
  if (frameId !== 0 || !state || state.gen !== gen || state.phase === 'detached') return;
  if (entryAt(state)?.view !== 'card' || state.card?.source !== 'page' || state.card.result) return;
  if (!result.ok) console.info(`[wtv] couldn't read the post from its page: ${result.error}`);
  // Gone, watching in TV mode or maximized: no card page to say so, straight on.
  if (!result.ok && result.gone && (await watchingFullView(tabId).catch(() => false))) {
    const entry = entryAt(state);
    if (entry) await updateMedia({ url: entry.url, status: 'gone' });
    await goTo(tabId, state, state.index + 1);
    return;
  }
  if (inPage && result.ok) {
    await put(tabId, { ...state, card: { source: 'page', result, inPage: true } });
    return;
  }
  await put(tabId, { ...state, phase: 'navigating', currentUrl: null, card: { source: 'page', result } });
  await browser.tabs.update(tabId, { url: cardPageUrl(gen) });
}

/**
 * The card page asks for its post. Not queued: the fetch can take seconds. Read from
 * its page if it was; otherwise (or if that failed and the site has an adapter) fetched.
 */
async function post(tabId: number, gen: number): Promise<PostResult> {
  const state = (await load())[tabId];
  const entry = state && state.gen === gen ? entryAt(state) : undefined;
  if (!entry || entry.view !== 'card') return { ok: false, gone: false, error: 'not a post entry any more' };
  const fromPage = state?.card?.result ?? null;
  const result =
    fromPage && (fromPage.ok || fromPage.gone || !findPostAdapter(entry.url)) ? fromPage : await fetchPost(entry.url);
  if (result.ok) {
    void updateMedia({
      url: entry.url,
      title: postTitle(result.post),
      creator: result.post.author,
      // Its first picture, as the entry's thumbnail (the page's og:image is often the site's).
      ...(result.post.images[0] ? { thumbnailUrl: result.post.images[0] } : {}),
      durationS: entry.endS ?? (state?.card?.inPage ? embedCardDurationS(result.post) : cardDurationS(result.post)),
    });
  }
  return result;
}

async function media(tabId: number, frameId: number, gen: number, event: MediaEvent): Promise<void> {
  const state = (await load())[tabId];
  if (!state || state.gen !== gen || state.phase === 'detached') return;
  const entry = entryAt(state);
  switch (event) {
    case 'playing':
      if (state.guarded) await put(tabId, { ...state, guarded: false });
      // The top frame lifts its own blackout; a player in a child frame needs us to.
      if (frameId !== 0) await toTop(tabId, { type: PL_APPLY, op: 'lift' });
      if (entry) void updateMedia({ url: entry.url, status: 'ok', lastPlayedAt: Date.now() });
      return;
    case 'gone': {
      if (!entry) return;
      console.info(`[wtv] playlist entry ${state.index + 1} is unavailable: ${entry.url}`);
      await updateMedia({ url: entry.url, status: 'gone' });
      // Watching in TV mode or maximized: no notice, straight on (the loading pictures stay up).
      if (await watchingFullView(tabId).catch(() => false)) {
        const now = (await load())[tabId];
        if (now && now.gen === gen && now.phase !== 'detached') await goTo(tabId, now, now.index + 1);
        return;
      }
      const key = libraryKey(entry.url);
      const known = key ? await getRecord(key).catch(() => null) : null;
      const title = entry.title ?? known?.title ?? displayTitle(entry);
      await toTop(tabId, { type: PL_APPLY, op: 'blackout', title: `Unavailable: ${title}`, notice: true, gen });
      setTimeout(() => {
        void serial(async () => {
          const now = (await load())[tabId];
          if (now && now.gen === gen && now.phase !== 'detached') await goTo(tabId, now, now.index + 1);
        });
      }, GONE_DWELL_MS);
      return;
    }
    case 'blocked':
      // An embedded player was refused autoplay: the top frame's blackout should offer
      // Start right away rather than waiting.
      if (frameId !== 0) await toTop(tabId, { type: PL_APPLY, op: 'blocked' });
      return;
    case 'near-end':
      if (!state.nearEnd) await put(tabId, { ...state, nearEnd: true });
      return;
    case 'ended':
      return goTo(tabId, state, state.index + 1);
  }
}

async function info(tabId: number, gen: number, report: MediaInfo): Promise<void> {
  const state = (await load())[tabId];
  if (!state || state.gen !== gen || state.phase === 'detached') return;
  const entry = entryAt(state);
  if (!entry) return;
  await updateMedia({ url: entry.url, ...report });
  if (report.volume !== undefined) await rememberVolume(tabId, state, report.volume);
}

/**
 * The tab shows a page on a site Wtv isn't enabled on. Chrome leaves `url` out for a page
 * Wtv has no access to; `pendingUrl` is the entry itself, still on its way.
 */
async function offEnabledSites(tabId: number): Promise<boolean> {
  const tab = await browser.tabs.get(tabId).catch(() => null);
  if (!tab) return false;
  if (tab.url === undefined) return tab.pendingUrl === undefined;
  return isWebUrl(tab.url) && !(await isEnabledUrl(tab.url));
}

async function tabUpdated(tabId: number, url: string | undefined, complete: boolean): Promise<void> {
  const state = (await load())[tabId];
  if (!state) return;
  if (state.guarded && (await offEnabledSites(tabId))) {
    console.warn(`[wtv] ${entryAt(state)?.url} led to a site Wtv isn’t enabled on; closing tab ${tabId}`);
    await put(tabId, null);
    await browser.tabs.remove(tabId).catch(() => undefined);
    return;
  }
  if (!url && !complete) return;
  // No Wtv on the entry's site (permission declined): no hello, so take the first web
  // page load as the entry.
  if (complete && state.phase === 'navigating') {
    const tab = await browser.tabs.get(tabId).catch(() => null);
    if (tab?.url && isWebUrl(tab.url)) await put(tabId, { ...state, phase: 'playing', currentUrl: withoutHash(tab.url) });
    return;
  }
  if (!url || state.phase !== 'playing' || onEntry(state, url)) return;
  // A post's page being read for its card: SPAs tidy their address as they load. Same
  // site: still the post (somewhere else is the user leaving).
  // Same while its card shows on it (an embedded player).
  if (state.card?.source === 'page' && (!state.card.result || state.card.inPage) && sameHost(url, entryAt(state)?.url)) return;
  if (state.nearEnd) {
    await goTo(tabId, state, state.index + 1);
  } else {
    console.info(`[wtv] tab ${tabId} left playlist entry ${state.index + 1}; waiting for Resume`);
    await put(tabId, { ...state, phase: 'detached' });
    await toTop(tabId, { type: PL_APPLY, op: 'release' });
  }
}

async function summary(tabId: number): Promise<RunnerSummary | null> {
  return summarize((await load())[tabId]);
}

export function summarize(state: RunnerState | undefined): RunnerSummary | null {
  const entry = state && entryAt(state);
  if (!state || !entry) return null;
  return {
    playlistId: state.playlistId,
    name: state.name,
    index: state.index,
    entry: playOrder(state)[state.index]!,
    total: state.entries.length,
    title: entry.title,
    url: entry.url,
    detached: state.phase === 'detached',
    shuffle: state.shuffle ?? false,
    loop: state.loop ?? false,
    lap: state.lap ?? 1,
  };
}

async function runs(): Promise<RunSummary[]> {
  const out: RunSummary[] = [];
  for (const [tabId, state] of Object.entries(await load())) {
    const s = summarize(state);
    if (s) out.push({ ...s, tabId: Number(tabId) });
  }
  return out;
}

/** Call synchronously at service-worker startup. */
export function startPlaylistRunner(): void {
  browser.runtime.onMessage.addListener((raw: unknown, sender, sendResponse: (r: unknown) => void) => {
    const msg = parsePlaylistRequest(raw);
    if (!msg) return undefined;
    const senderTab = sender.tab?.id;
    const reply = (task: () => Promise<unknown>) => {
      serial(task).then(sendResponse, (err: unknown) => {
        console.error('[wtv] playlist request failed:', err);
        sendResponse({ error: err instanceof Error ? err.message : String(err) });
      });
      return true;
    };

    switch (msg.type) {
      case PL_HELLO:
        if (senderTab === undefined || !sender.url) return undefined;
        return reply(() => hello(senderTab, sender.frameId ?? 0, sender.url!));
      case PL_MEDIA:
        if (senderTab === undefined) return undefined;
        void serial(() => media(senderTab, sender.frameId ?? 0, msg.gen, msg.event));
        return undefined;
      case PL_POST:
        if (senderTab === undefined) return undefined;
        post(senderTab, msg.gen).then(sendResponse, (err: unknown) =>
          sendResponse({ ok: false, gone: false, error: err instanceof Error ? err.message : String(err) }),
        );
        return true;
      case PL_PAGE_POST:
        if (senderTab === undefined) return undefined;
        void serial(() => pagePost(senderTab, sender.frameId ?? 0, msg.gen, msg.result, msg.inPage));
        return undefined;
      case PL_INFO:
        if (senderTab === undefined) return undefined;
        void serial(() => info(senderTab, msg.gen, msg.info));
        return undefined;
      case PL_STATE: {
        const tabId = senderTab ?? msg.tabId;
        return tabId === null ? undefined : reply(() => summary(tabId));
      }
      case PL_RUNS:
        return reply(runs);
      case PL_COMMAND: {
        if (msg.op === 'start') {
          const { playlistId, index, tv, shuffle, loop } = msg;
          return reply(() => start(playlistId, index, { tv, shuffle, loop }).then(() => true));
        }
        const tabId = senderTab ?? msg.tabId;
        return tabId === null ? undefined : reply(() => step(tabId, msg.op).then(() => true));
      }
    }
    return undefined;
  });

  browser.commands.onCommand.addListener((command, tab) => {
    const tabId = tab?.id;
    if (tabId === undefined) return;
    if (command === PLAYLIST_COMMANDS.next) void serial(() => step(tabId, 'next'));
    else if (command === PLAYLIST_COMMANDS.previous) void serial(() => step(tabId, 'previous'));
  });

  browser.tabs.onUpdated.addListener((tabId, changeInfo) => {
    // `loading` without a URL: somewhere Wtv has no access to (an openUrl() run's guard), or a reload.
    if (changeInfo.url === undefined && changeInfo.status === undefined) return;
    void serial(() => tabUpdated(tabId, changeInfo.url, changeInfo.status === 'complete'));
  });

  browser.tabs.onRemoved.addListener((tabId) => {
    void serial(async () => {
      if ((await load())[tabId]) await put(tabId, null);
    });
  });
}
