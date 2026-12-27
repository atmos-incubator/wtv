/**
 * Background side of the page API (`window.wtv`, see page.ts). Calls come from the relay
 * in the top frame of an API site's page (sites.ts) and drive the playlist runner and the
 * view controller, like the popup's buttons do.
 *
 * `play()` opens a popup window (no tabs, toolbar or bookmarks bar) and starts the
 * playlist there, each entry's video maximized to fill it (`maximize: false` to not); the page's next play() reuses that window while it's open. Every other
 * call goes to the page's player (runs.ts). Popup bounds the viewer sets by moving or
 * resizing the window are remembered for the next one (KEYS.apiWindow).
 *
 * `open(url)` does the same with one URL, in no playlist. Unlike play(), only on a site Wtv
 * is enabled on: the URL is checked as the browser parses it (parseOpenUrl, isEnabledUrl)
 * before a window opens, and the runner closes it if the page redirects off those sites.
 *
 * Site access: Wtv only sees a video end where it has host access, and asking for it
 * needs a click in one of Wtv's own pages, which a page's call isn't. So play() never
 * asks: it reports the sites it lacks (`missingAccess`), which play without end
 * detection (use next()). Pressing Play once on the playlists page grants them.
 *
 * Assigning: `assign(playlist)` adds the playing entry (its line where it plays, so its
 * options too) to one of your own playlists, found by name, else by keyword (resolve.ts).
 * Moving: `move(playlist)` finds the playlist the same way, and takes the entry out of the one
 * it's in too (the runner's movePlaying).
 * Adding: `add(playlist, urls)` adds URLs to your playlist of exactly that name, making it
 * if there's none. All three write one at a time (`serialized`), so calls fired together can't
 * make two playlists of one name, or drop each other's URLs.
 *
 * Private playlists (privacy.ts) don't exist here, unless the popup's setting includes them:
 * every method gets your playlists from ownPlaylists() and names one only if it isn't hidden.
 *
 * Pruning (playlist/prune.ts): `prune()` / `unprune()` act on the playing entry, like its
 * 🗑 (pruning it moves on), or on any URL given; `pruned()` lists them.
 *
 * Events: the runner's state (storage.session) changing for a player tab, or the pruned
 * entries (local) changing whether its entry is one → `state` with the new ApiRunState
 * (null: finished, stopped, or the window closed) to the page.
 */
import { browser } from 'wxt/browser';
import { browserAreas } from '../browser-storage';
import { getRecord } from '../media-library/db';
import { libraryKey } from '../media-library/record';
import { BUILTIN_PLAYLISTS } from '../playlist/builtin-bundle';
import {
  addEntry,
  compilePlaylist,
  type PlaylistEntry,
  parseLine,
  parsePlaylist,
  newEntryLine,
  renderEntry,
  serializePlaylist,
  withEntriesAdded,
  type EntryOption,
  type Line,
} from '../playlist/format';
import { OPENED_PLAYLIST_ID } from '../playlist/messages';
import { getAnyPlaylist, listSourcePlaylists, prunedPlaylist } from '../playlist/lookup';
import { entryAccess } from '../playlist/play';
import { PRUNED_PLAYLIST_NAME, entryLine, findEntry, isPruned, prunedRecord, loadPruned, pruneEntry, pruneKey, prunedList, restoreEntry, type PrunedStore } from '../playlist/prune';
import {
  movePlaying,
  openUrl,
  playingEntry,
  prunedToast,
  restoredToast,
  runnerSummary,
  showToast,
  startPlaylist,
  stepPlaylist,
  summarize,
  type PlayingEntry,
  type StartTarget,
  type RunnerState,
} from '../playlist/runner';
import { hasSameEntry } from '../playlist/move';
import { listPlaylists, savePlaylist, type StoredPlaylist } from '../playlist/store';
import { parseSettings } from '../settings';
import { isEnabledUrl } from '../sites/enabled';
import { loadOverrideStore } from '../sites/override-store';
import { KEYS } from '../storage';
import { playerViewState, setMaximized, setMuted, setPlaying, setTvMode, showVolume, skipBy, togglePlaying } from '../view/controller';
import {
  API_EVENT,
  parseAddArgs,
  parseApiCall,
  parseOpenOptions,
  parseOpenUrl,
  parseAssignOptions,
  parsePlayOptions,
  parseSkipSeconds,
  parseSwitch,
  parseVolumeArg,
  parseWindowBounds,
  steppedVolume,
  type ApiEvent,
  type ApiPlayOptions,
  type ApiAdded,
  type ApiAssigned,
  type ApiCurrent,
  type ApiMoved,
  type ApiPlaylistInfo,
  type ApiPrunedInfo,
  type ApiResult,
  type ApiRunState,
  type ApiState,
  type ApiVolume,
  type WindowBounds,
} from './messages';
import { hiddenPlaylistIds, unlessHidden } from './privacy';
import type { ApiMethod } from './protocol';
import { normalizeName, resolveOwnExact, resolveOwnPlaylist, resolvePlaylist, type PlaylistRef } from './resolve';
import { parseApiRuns, pickPlayer, runState, withoutTab, type ApiRuns } from './runs';
import { isApiSiteUrl, parseApiSites } from './sites';

/** A first popup's size, before the viewer has moved or resized one. */
const DEFAULT_POPUP = { width: 960, height: 600 } as const;

const local = () => browserAreas().local;

async function loadRuns(): Promise<ApiRuns> {
  return parseApiRuns((await browser.storage.session.get(KEYS.apiRuns))[KEYS.apiRuns]);
}

async function saveRuns(runs: ApiRuns): Promise<void> {
  await browser.storage.session.set({ [KEYS.apiRuns]: runs });
}

/** Tabs with a playlist (the runner's store). */
async function playingTabs(): Promise<number[]> {
  const raw = (await browser.storage.session.get(KEYS.runner))[KEYS.runner];
  return typeof raw === 'object' && raw !== null ? Object.keys(raw).map(Number) : [];
}

async function openTabs(ids: readonly number[]): Promise<Set<number>> {
  const open = await Promise.all(ids.map((id) => browser.tabs.get(id).then(() => true, () => false)));
  return new Set(ids.filter((_, i) => open[i]));
}

async function playerFor(controller: number): Promise<number | null> {
  const [runs, playing] = await Promise.all([loadRuns(), playingTabs()]);
  const open = await openTabs([...Object.keys(runs).map(Number), ...playing]);
  return pickPlayer(runs, controller, open, playing);
}

async function requirePlayer(controller: number): Promise<number> {
  const tab = await playerFor(controller);
  if (tab === null) throw new Error('nothing is playing (start a playlist with wtv.play())');
  return tab;
}

/** Your playlists that pages can't know about: the private ones, unless the setting includes them. */
async function loadHidden(): Promise<ReadonlySet<string>> {
  const [own, settings] = await Promise.all([listPlaylists(local()), local().get(KEYS.settings)]);
  return hiddenPlaylistIds(own, parseSettings(settings[KEYS.settings]).apiPrivatePlaylists);
}

/** Your own playlists, as far as pages know. */
async function ownPlaylists(): Promise<StoredPlaylist[]> {
  const [own, hidden] = await Promise.all([listPlaylists(local()), loadHidden()]);
  return own.filter((p) => !hidden.has(p.id));
}

/** Where an entry's line (title, options) is looked up for a page. */
async function sourcePlaylists() {
  const [sources, hidden] = await Promise.all([listSourcePlaylists(local()), loadHidden()]);
  return sources.filter((p) => !hidden.has(p.id));
}

/** Your own, the built-ins, and the Pruned playlist (resolved like a built-in). */
async function allPlaylists(): Promise<(PlaylistRef & { text: string })[]> {
  const own = await ownPlaylists();
  const pruned = await prunedPlaylist(local());
  return [
    ...own.map((p) => ({ id: p.id, name: p.name, builtin: false, text: p.text })),
    ...BUILTIN_PLAYLISTS.map((p) => ({ id: p.id, name: p.name, builtin: true, text: p.text })),
    { id: pruned.id, name: pruned.name, builtin: true, text: pruned.text },
  ];
}

const loadPrunedStore = (): Promise<PrunedStore> => loadPruned(local()).catch(() => ({}));

async function runStateOf(tabId: number): Promise<ApiRunState | null> {
  const summary = await runnerSummary(tabId);
  if (!summary) return null;
  const tab = await browser.tabs.get(tabId).catch(() => null);
  return tab ? runState(summary, tabId, tab.windowId, isPruned(await loadPrunedStore(), summary.url), await loadHidden()) : null;
}

/** Where the page's play() / open() goes: its open player of the same kind, else a new one. */
async function playerTarget(controller: number, options: ApiPlayOptions): Promise<StartTarget> {
  const runs = await loadRuns();
  const popup = options.window === 'popup';
  const reusable = Object.entries(runs)
    .filter(([, r]) => r.controller === controller && r.popup === popup)
    .sort(([, a], [, b]) => b.startedAt - a.startedAt)
    .map(([tab]) => Number(tab));
  const reuse = [...(await openTabs(reusable))][0] ?? null;
  const bounds: WindowBounds = { ...DEFAULT_POPUP, ...parseWindowBounds((await local().get(KEYS.apiWindow))[KEYS.apiWindow]), ...options.bounds };
  return { tabId: reuse, popup: popup ? { ...bounds, focused: options.focused } : null };
}

/** The page controls this player from now on. Its state; null if it's over already. */
async function claimPlayer(controller: number, tabId: number, options: ApiPlayOptions): Promise<ApiRunState | null> {
  const popup = options.window === 'popup';
  await saveRuns({ ...(await loadRuns()), [tabId]: { controller, popup, startedAt: Date.now() } });
  return runStateOf(tabId);
}

/** Plays one URL, if Wtv is enabled on its site (checked before anything opens). */
async function open(controller: number, args: unknown[]): Promise<ApiRunState> {
  const url = parseOpenUrl(args[0]);
  if (url === null) throw new Error('open(url): url must be a plain http(s) address');
  const options = parseOpenOptions(args[1]);
  if (typeof options === 'string') throw new Error(`open(): ${options}`);
  if (!(await isEnabledUrl(url))) {
    throw new Error(`open(url): Wtv isn’t enabled on ${new URL(url).hostname} (Wtv popup there → Enable on this site)`);
  }
  const tabId = await openUrl(
    url,
    await knownTitle(url),
    { tv: options.tv, loop: options.loop ?? false, maximize: options.maximize ?? options.window === 'popup' },
    await playerTarget(controller, options),
  );
  const state = await claimPlayer(controller, tabId, options);
  if (!state) throw new Error(`open(url): ${url} stopped as it started`);
  return state;
}

async function play(controller: number, args: unknown[]): Promise<ApiRunState & { missingAccess: string[] }> {
  const options = parsePlayOptions(args[1]);
  if (typeof options === 'string') throw new Error(`play(): ${options}`);
  const resolved = resolvePlaylist(args[0], await allPlaylists());
  if (!resolved.ok) throw new Error(resolved.error);

  const playlist = await getAnyPlaylist(local(), resolved.id);
  if (!playlist) throw new Error(`no playlist ${resolved.id}`);
  const compiled = compilePlaylist(parsePlaylist(playlist.text));
  if (compiled.entries.length === 0) throw new Error(`"${playlist.name}" has no entries`);
  if (options.index !== null && options.index >= compiled.entries.length) {
    throw new Error(`"${playlist.name}" has ${compiled.entries.length} entries (index is from 0)`);
  }

  const overrides = await loadOverrideStore(local()).catch(() => ({}));
  const { origins } = entryAccess(compiled.entries, overrides);
  const granted = await Promise.all(origins.map((o) => browser.permissions.contains({ origins: [o] }).catch(() => false)));
  const missingAccess = origins.filter((_, i) => !granted[i]);

  const tabId = await startPlaylist(
    resolved.id,
    options.index,
    {
      tv: options.tv,
      shuffle: options.shuffle ?? compiled.shuffle,
      loop: options.loop ?? compiled.loop,
      // A popup is a TV of its own: the video fills it, unless asked not to.
      maximize: options.maximize ?? options.window === 'popup',
    },
    await playerTarget(controller, options),
  );
  const state = await claimPlayer(controller, tabId, options);
  if (!state) throw new Error(`"${playlist.name}" stopped as it started`);
  return { ...state, missingAccess };
}

async function state(controller: number): Promise<ApiState | null> {
  const tab = await playerFor(controller);
  const run = tab === null ? null : await runStateOf(tab);
  if (!run) return null;
  return { ...run, ...(await playerViewState(run.tabId)) };
}

/** The playing entry's title from its playlist line, else the player tab's document title; null when nothing plays. */
async function title(controller: number): Promise<string | null> {
  const tab = await playerFor(controller);
  const run = tab === null ? null : await runStateOf(tab);
  if (!run) return null;
  if (run.title) return run.title;
  // Tab titles need host access to the player's page; without it there's none to give.
  const t = await browser.tabs.get(run.tabId).catch(() => null);
  return t?.title?.trim() || null;
}

/** The playing entry, with what the media library has learned about it; null when nothing plays. */
async function current(controller: number): Promise<ApiCurrent | null> {
  const tab = await playerFor(controller);
  const entry = tab === null ? null : await playingEntry(tab);
  if (!entry) return null;
  const key = libraryKey(entry.url);
  const [record, name, playlist, hidden] = await Promise.all([
    key ? getRecord(key).catch(() => null) : null,
    title(controller),
    entry.place.playlistId === OPENED_PLAYLIST_ID ? null : getAnyPlaylist(local(), entry.place.playlistId),
    loadHidden(),
  ]);
  return {
    url: entry.url,
    title: entry.title ?? record?.title ?? name,
    creator: record?.creator ?? null,
    duration: record?.durationS ?? null,
    live: record?.live ?? false,
    thumbnail: record?.thumbnailUrl ?? null,
    start: entry.startS,
    end: entry.endS,
    playlist: unlessHidden(playlist && { id: playlist.id, name: playlist.name }, hidden),
  };
}

async function playlists(): Promise<ApiPlaylistInfo[]> {
  return (await allPlaylists()).map((p) => ({
    id: p.id,
    name: p.name,
    builtin: p.builtin,
    entries: compilePlaylist(parsePlaylist(p.text)).entries.length,
  }));
}

/**
 * prune() / unprune(): the playing entry (pruning it moves on, like its 🗑), else the one
 * at `url`, which needn't be in any playlist. Resolves to the run's state.
 */
async function setPruned(controller: number, args: unknown[], on: boolean): Promise<ApiRunState | null> {
  const method = on ? 'prune' : 'unprune';
  const url = args[0];
  if (url !== undefined && (typeof url !== 'string' || !pruneKey(url))) throw new Error(`${method}(url): url must be an http(s) address`);
  const tab = url === undefined ? await requirePlayer(controller) : await playerFor(controller);
  const playing = tab === null ? null : await runnerSummary(tab);
  if (tab !== null && playing && (url === undefined || pruneKey(url) === pruneKey(playing.url))) {
    await stepPlaylist(tab, method);
  } else if (typeof url === 'string') {
    // Its line from the first playlist that has it, so the Pruned playlist plays it the same way.
    const found = findEntry(await listSourcePlaylists(local()), url);
    // For the toast: a title from the playlist, the pruned record or the media library.
    const name = found?.title ?? (await knownTitle(url)) ?? url;
    if (on) {
      await pruneEntry(local(), {
        url,
        title: found?.title ?? null,
        line: found?.line ?? renderEntry(url, null),
        from: found?.from ?? null,
        prunedAt: Date.now(),
      });
    }
    const changed = on || (await restoreEntry(local(), url));
    // Confirmed over the player, if there is one, though it's another entry.
    if (tab !== null && changed) showToast(tab, on ? prunedToast(name) : restoredToast(name));
  }
  return tab === null ? null : runStateOf(tab);
}

/** A title Wtv knows for a URL outside any playlist: from the pruned entries or the media library. */
async function knownTitle(url: string, store?: PrunedStore): Promise<string | null> {
  const pruned = prunedRecord(store ?? (await loadPrunedStore()), url)?.title;
  if (pruned) return pruned;
  const key = libraryKey(url);
  return (key ? await getRecord(key).catch(() => null) : null)?.title ?? null;
}

/** A playlist line, if it's an entry. */
function lineOf(raw: string | null) {
  const parsed = raw ? parseLine(raw) : null;
  return parsed?.kind === 'entry' ? parsed : null;
}

/** The entry an added line would make (for its start and end). */
function entryOf(url: string, title: string | null, options: readonly EntryOption[]): PlaylistEntry | undefined {
  return compilePlaylist(parsePlaylist(renderEntry(url, title, options))).entries[0];
}

/** A playlist already has it: the same video, from the same start to the same end. */
function hasEntry(entries: readonly PlaylistEntry[], url: string, entry: PlaylistEntry | undefined): boolean {
  return hasSameEntry(entries, { url, startS: entry?.startS ?? null, endS: entry?.endS ?? null });
}

/** add(), assign() and move() read a playlist, then write it: one call at a time (in this worker). */
let writing: Promise<unknown> = Promise.resolve();
function serialized<T>(fn: () => Promise<T>): Promise<T> {
  const next = writing.then(fn, fn);
  writing = next.catch(() => undefined);
  return next;
}

/**
 * What assign() adds: the playing entry as its line where it plays (`url` null, or the
 * same video); else the entry at `url` as the first playlist that has it writes it; else
 * just the URL, with a title if Wtv knows one.
 */
async function entryToAssign(
  url: string | null,
  playing: PlayingEntry | null,
): Promise<{ url: string; title: string | null; options: EntryOption[] }> {
  if (playing && (url === null || pruneKey(url) === pruneKey(playing.url))) {
    const source = await getAnyPlaylist(local(), playing.place.playlistId);
    const line = lineOf(source ? entryLine(source.text, playing.place.index, playing.url) : null);
    return { url: playing.url, title: line ? line.title : playing.title, options: line?.options ?? [] };
  }
  const at = url!;
  const line = lineOf(findEntry(await sourcePlaylists(), at)?.line ?? null);
  if (line) return { url: line.url, title: line.title, options: line.options };
  return { url: at, title: await knownTitle(at), options: [] };
}

/**
 * The playing entry (or the one at `options.url`: entryToAssign), added to the top of one
 * of your own playlists (not a built-in or the Pruned playlist: their text isn't yours),
 * as its line where it plays: title and options (`t=`, `end=`, `vol=`, `view=`…) too.
 * Already there (the same video from the same start and end): left as it is. None of yours
 * named anything like it: a new playlist, named as asked, made only once there's an entry
 * to put in it. Confirmed over the player, if there is one (not waited for).
 */
async function assign(controller: number, args: unknown[]): Promise<ApiAssigned> {
  const options = parseAssignOptions(args[1]);
  if (typeof options === 'string') throw new Error(`assign(): ${options}`);
  const own = await ownPlaylists();
  const resolved = resolveOwnPlaylist(
    args[0],
    own.map((p) => ({ id: p.id, name: p.name, builtin: false })),
  );
  if (!resolved.ok && !resolved.missing) throw new Error(resolved.error);
  // A playlist of yours named so would hide the Pruned one from play('Pruned').
  if (!resolved.ok && normalizeName(String(args[0])) === normalizeName(PRUNED_PLAYLIST_NAME)) {
    throw new Error('the Pruned playlist is made from what you prune: use wtv.prune()');
  }
  const target = resolved.ok ? own.find((p) => p.id === resolved.id)! : null;
  // With a URL, nothing needs to be playing.
  const tab = options.url === null ? await requirePlayer(controller) : await playerFor(controller);
  const playing = tab === null ? null : await playingEntry(tab);
  if (options.url === null && !playing) throw new Error('nothing is playing (start a playlist with wtv.play())');

  const { url, title, options: entryOptions } = await entryToAssign(options.url, playing);
  const entry = entryOf(url, title, entryOptions);
  const text = serializePlaylist(addEntry(parsePlaylist(target?.text ?? ''), url, title, entryOptions));

  const done = (result: ApiAssigned): ApiAssigned => {
    const where = `“${result.playlist.name}”`;
    if (tab !== null) {
      showToast(tab, {
        tone: 'assign',
        text: result.created ? `Added to a new playlist, ${where}` : result.added ? `Added to ${where}` : `Already in ${where}`,
        detail: title ?? url,
      });
    }
    return result;
  };
  if (!target) {
    const made = await savePlaylist(local(), { name: String(args[0]), text });
    console.info(`[wtv] page API: made playlist "${made.name}" with ${url}`);
    return done({ playlist: { id: made.id, name: made.name }, url, title, added: true, created: true });
  }
  const result = { playlist: { id: target.id, name: target.name }, url, title, created: false };
  if (hasEntry(compilePlaylist(parsePlaylist(target.text)).entries, url, entry)) return done({ ...result, added: false });
  await savePlaylist(local(), { id: target.id, name: target.name, text });
  console.info(`[wtv] page API: added ${url} to "${target.name}"`);
  return done({ ...result, added: true });
}

/**
 * The playing entry, moved to the top of another of your playlists: found like assign()'s,
 * or made. Out of the playlist it's in, if that's yours to change (else it's only copied).
 * It plays on. Confirmed over the player.
 */
async function move(controller: number, args: unknown[]): Promise<ApiMoved> {
  const own = await ownPlaylists();
  const resolved = resolveOwnPlaylist(
    args[0],
    own.map((p) => ({ id: p.id, name: p.name, builtin: false })),
    'move',
  );
  if (!resolved.ok && !resolved.missing) throw new Error(resolved.error);
  // A playlist of yours named so would hide the Pruned one from play('Pruned').
  if (!resolved.ok && normalizeName(String(args[0])) === normalizeName(PRUNED_PLAYLIST_NAME)) {
    throw new Error('the Pruned playlist is made from what you prune: use wtv.prune()');
  }
  const tab = await requirePlayer(controller);
  const moved = await movePlaying(tab, resolved.ok ? { id: resolved.id } : { name: String(args[0]) });
  const created = !resolved.ok;
  const where = `“${moved.playlist.name}”`;
  showToast(tab, {
    tone: 'assign',
    text: moved.added
      ? `${moved.removed ? 'Moved' : 'Added'} to ${created ? `a new playlist, ${where}` : where}`
      : `Already in ${where}${moved.removed && moved.from ? `, removed from “${moved.from.name}”` : ''}`,
    detail: moved.title ?? moved.url,
  });
  return { ...moved, from: unlessHidden(moved.from, await loadHidden()), created };
}

/**
 * URLs added to the top of your playlist (in the order given) with exactly this name (or id), made if you have
 * none: no keyword matching, unlike assign(). Each as the first playlist that has it writes
 * it (title and options), else the URL with a title if Wtv knows one, like assign()'s `url`.
 * One it already has (the same video, same start and end), or given twice, isn't added again.
 * Confirmed over the page's player, if it has one (not waited for).
 */
async function add(controller: number, args: unknown[]): Promise<ApiAdded> {
  const parsed = parseAddArgs(args[0], args[1]);
  if (typeof parsed === 'string') throw new Error(parsed);
  const own = await ownPlaylists();
  const resolved = resolveOwnExact(
    parsed.playlist,
    own.map((p) => ({ id: p.id, name: p.name, builtin: false })),
  );
  if (!resolved.ok && !resolved.missing) throw new Error(`add(): ${resolved.error}`);
  // A playlist of yours named so would hide the Pruned one from play('Pruned').
  if (!resolved.ok && normalizeName(parsed.playlist) === normalizeName(PRUNED_PLAYLIST_NAME)) {
    throw new Error('the Pruned playlist is made from what you prune: use wtv.prune(url)');
  }
  const target = resolved.ok ? own.find((p) => p.id === resolved.id)! : null;

  const [sources, prunedStore] = await Promise.all([sourcePlaylists(), loadPrunedStore()]);
  const before = parsePlaylist(target?.text ?? '');
  /** The playlist's entries, then each one being added: one given twice goes in once. */
  const known = compilePlaylist(before).entries;
  const adding: Line[][] = [];
  const entries: ApiAdded['entries'] = [];
  for (const at of parsed.urls) {
    const line = lineOf(findEntry(sources, at)?.line ?? null);
    const url = line?.url ?? at;
    const title = line ? line.title : await knownTitle(at, prunedStore);
    const options = line?.options ?? [];
    const entry = entryOf(url, title, options);
    const there = hasEntry(known, url, entry);
    if (!there) {
      adding.push([newEntryLine(url, title, options)]);
      if (entry) known.push(entry);
    }
    entries.push({ url, title, added: !there });
  }
  const doc = withEntriesAdded(before, adding);
  const added = entries.filter((e) => e.added).length;

  let playlist: ApiAdded['playlist'];
  if (!target) {
    const made = await savePlaylist(local(), { name: parsed.playlist, text: serializePlaylist(doc) });
    playlist = { id: made.id, name: made.name };
    console.info(`[wtv] page API: made playlist "${made.name}" with ${added} entries`);
  } else {
    playlist = { id: target.id, name: target.name };
    if (added > 0) {
      await savePlaylist(local(), { id: target.id, name: target.name, text: serializePlaylist(doc) });
      console.info(`[wtv] page API: added ${added} entries to "${target.name}"`);
    }
  }

  const tab = await playerFor(controller);
  if (tab !== null) {
    const where = `“${playlist.name}”`;
    const what = entries.length === 1 ? null : `${added} ${added === 1 ? 'entry' : 'entries'}`;
    const text =
      added === 0
        ? `Already in ${where}`
        : !target
          ? `Added ${what ? `${what} ` : ''}to a new playlist, ${where}`
          : `Added ${what ? `${what} ` : ''}to ${where}`;
    const already = entries.length - added;
    const detail =
      entries.length === 1 ? (entries[0]!.title ?? entries[0]!.url) : already > 0 ? `${already} already there` : null;
    showToast(tab, { tone: 'assign', text, detail });
  }
  return { playlist, created: !target, added, entries };
}

async function pruned(): Promise<ApiPrunedInfo[]> {
  const hidden = await loadHidden();
  return prunedList(await loadPrunedStore()).map((p) => ({
    url: p.url,
    title: p.title,
    playlist: unlessHidden(p.from, hidden),
    prunedAt: p.prunedAt,
  }));
}

/**
 * Set (or read, or step) the show's volume, in the frame playing it. Like ↑ / ↓, a level
 * set while an entry plays is kept: in the run, the media library, and the playlist's text
 * as `vol=` (client.ts rememberVolume → the runner).
 */
async function volume(controller: number, args: unknown[]): Promise<ApiVolume> {
  const req = parseVolumeArg(args[0]);
  if (typeof req === 'string') throw new Error(req);
  const tab = await requirePlayer(controller);
  let now = await showVolume(tab, req.kind === 'set' ? req.level : null);
  if (now && req.kind === 'step') now = await showVolume(tab, steppedVolume(now.volume, req.by));
  if (!now) throw new Error('volume(): the playing entry has no video or audio (yet) to set the volume of');
  return { volume: Math.round(now.volume * 100), muted: now.muted, afterAd: now.afterAd };
}

function switchArg(args: unknown[], name: string): boolean {
  const on = parseSwitch(args[0], name);
  if (typeof on === 'string') throw new Error(on);
  return on;
}

async function run(controller: number, method: ApiMethod, args: unknown[]): Promise<unknown> {
  switch (method) {
    case 'play':
      return play(controller, args);
    case 'open':
      return open(controller, args);
    case 'state':
      return state(controller);
    case 'title':
      return title(controller);
    case 'current':
      return current(controller);
    case 'playlists':
      return playlists();
    case 'prune':
    case 'unprune':
      return setPruned(controller, args, method === 'prune');
    case 'pruned':
      return pruned();
    case 'assign':
      return serialized(() => assign(controller, args));
    case 'move':
      return serialized(() => move(controller, args));
    case 'add':
      return serialized(() => add(controller, args));
    case 'volume':
      return volume(controller, args);
  }
  // Checked before the player, so a bad call says so whether or not anything plays.
  const skip = method === 'jump' || method === 'rewind' ? parseSkipSeconds(args[0], method) : null;
  if (typeof skip === 'string') throw new Error(skip);
  const tab = await requirePlayer(controller);
  switch (method) {
    case 'pause':
    case 'resume':
      await setPlaying(tab, method === 'resume');
      break;
    case 'toggle':
      await togglePlaying(tab);
      break;
    case 'next':
    case 'previous':
    case 'stop':
      await stepPlaylist(tab, method);
      break;
    case 'jump':
    case 'rewind':
      await skipBy(tab, method === 'jump' ? skip! : -skip!);
      break;
    case 'close':
      await browser.tabs.remove(tab);
      return null;
    case 'maximize':
    case 'restore':
      await setMaximized(tab, method === 'maximize');
      break;
    case 'tv':
      await setTvMode(tab, switchArg(args, 'tv'));
      break;
    case 'mute':
      await setMuted(tab, switchArg(args, 'mute'));
      break;
    case 'focus': {
      const t = await browser.tabs.get(tab);
      await browser.windows.update(t.windowId, { focused: true });
      await browser.tabs.update(tab, { active: true });
      break;
    }
  }
  return runStateOf(tab);
}

async function sendEvent(controller: number, msg: Omit<ApiEvent, 'type'>): Promise<void> {
  await browser.tabs.sendMessage(controller, { type: API_EVENT, ...msg } satisfies ApiEvent, { frameId: 0 }).catch(() => undefined);
}

/** What each controller was last told, per player tab (resent after a worker restart: harmless). */
const lastSent = new Map<number, string>();

async function pushState(store: Record<string, RunnerState>): Promise<void> {
  const runs = await loadRuns();
  if (Object.keys(runs).length === 0) return;
  const [prunedStore, hidden] = await Promise.all([loadPrunedStore(), loadHidden()]);
  for (const [tab, apiRun] of Object.entries(runs)) {
    const tabId = Number(tab);
    const summary = summarize(store[tab]);
    const win = summary ? await browser.tabs.get(tabId).catch(() => null) : null;
    const detail = summary && win ? runState(summary, tabId, win.windowId, isPruned(prunedStore, summary.url), hidden) : null;
    const key = JSON.stringify(detail);
    if (lastSent.get(tabId) === key) continue;
    lastSent.set(tabId, key);
    await sendEvent(apiRun.controller, { name: 'state', detail });
  }
}

/** Call synchronously at service-worker startup. */
export function startApiController(): void {
  browser.runtime.onMessage.addListener((raw: unknown, sender, sendResponse: (r: ApiResult) => void) => {
    const msg = parseApiCall(raw);
    if (!msg) return undefined;
    const controller = sender.tab?.id;
    void (async () => {
      const sites = parseApiSites((await local().get(KEYS.apiSites))[KEYS.apiSites]);
      if (controller === undefined || sender.frameId !== 0 || !isApiSiteUrl(sender.url, sites)) {
        throw new Error('this page isn’t allowed to control Wtv (Wtv popup → Let this page control Wtv)');
      }
      return run(controller, msg.method, msg.args);
    })().then(
      (value) => sendResponse({ ok: true, value: value ?? null }),
      (err: unknown) => {
        console.info(`[wtv] page API ${msg.method}() failed:`, err);
        sendResponse({ ok: false, error: err instanceof Error ? err.message : String(err) });
      },
    );
    return true;
  });

  browser.storage.session.onChanged.addListener((changes) => {
    const change = changes[KEYS.runner];
    if (!change) return;
    const store = typeof change.newValue === 'object' && change.newValue !== null ? (change.newValue as Record<string, RunnerState>) : {};
    void pushState(store).catch((err: unknown) => console.warn('[wtv] page API state event failed:', err));
  });

  // Its entry pruned or brought back (anywhere): the page hears of it as a state change.
  browser.storage.local.onChanged.addListener((changes) => {
    if (!changes[KEYS.pruned]) return;
    void (async () => {
      const raw = (await browser.storage.session.get(KEYS.runner))[KEYS.runner];
      await pushState(typeof raw === 'object' && raw !== null ? (raw as Record<string, RunnerState>) : {});
    })().catch((err: unknown) => console.warn('[wtv] page API state event failed:', err));
  });

  browser.tabs.onRemoved.addListener((tabId) => {
    void (async () => {
      const runs = await loadRuns();
      const run = runs[tabId];
      if (run) {
        // The runner drops its state too, but tell the page even if it already had.
        lastSent.set(tabId, 'null');
        await sendEvent(run.controller, { name: 'state', detail: null });
      }
      const rest = withoutTab(runs, tabId);
      if (Object.keys(rest).length !== Object.keys(runs).length) await saveRuns(rest);
      lastSent.delete(tabId);
    })().catch((err: unknown) => console.warn('[wtv] page API cleanup failed:', err));
  });

  // Remember where the viewer put the player popup.
  browser.windows.onBoundsChanged.addListener((win) => {
    if (win.id === undefined || win.state !== 'normal') return;
    void (async () => {
      const runs = await loadRuns();
      const tabs = await browser.tabs.query({ windowId: win.id });
      if (!tabs.some((t) => t.id !== undefined && runs[t.id]?.popup)) return;
      const bounds = parseWindowBounds({ width: win.width, height: win.height, left: win.left, top: win.top });
      await local().set({ [KEYS.apiWindow]: bounds });
    })().catch((err: unknown) => console.warn('[wtv] remembering the player window failed:', err));
  });
}

