/**
 * Page API, relay ↔ background (see protocol.ts for page ↔ relay).
 *
 *   relay → background (runtime.sendMessage)
 *     API_CALL  { method, args }  → ApiResult
 *
 *   background → relay, top frame of the controlling page (tabs.sendMessage)
 *     API_EVENT { name, detail }   passed on to the page as is
 *
 * The background only takes calls from top frames of pages on an API site (sites.ts).
 */
import { apiHostOf } from './sites';
import { MAX_ARGS, isApiEvent, isApiMethod, type ApiEventName, type ApiMethod } from './protocol';

export const API_CALL = 'wtv/api/call';
export const API_EVENT = 'wtv/api/event';

export interface ApiCall {
  type: typeof API_CALL;
  method: ApiMethod;
  args: unknown[];
}

export interface ApiEvent {
  type: typeof API_EVENT;
  name: ApiEventName;
  detail: unknown;
}

export type ApiResult = { ok: true; value: unknown } | { ok: false; error: string };

/** What `wtv.state()` and the `state` event report about the playlist the page controls. */
export interface ApiRunState {
  /** null: a URL of its own (`wtv.open()`), in no playlist; or a private playlist (privacy.ts). */
  playlist: { id: string; name: string } | null;
  /** Position in the play order, from 0 (shuffled, that isn't the playlist's order). */
  position: number;
  /** The entry's index in the playlist, from 0. */
  index: number;
  total: number;
  title: string | null;
  url: string;
  /** The viewer navigated the window away from the entry; `resume()` goes back to it. */
  detached: boolean;
  shuffle: boolean;
  loop: boolean;
  lap: number;
  /** The entry is pruned (prune()): every playlist skips it, except when it's asked for. */
  pruned: boolean;
  tabId: number;
  windowId: number;
}

/** `wtv.state()`: the run plus what the player window shows right now. */
export interface ApiState extends ApiRunState {
  /** null: no media on the page yet (loading, or a page / post entry). */
  paused: boolean | null;
  maximized: boolean;
  tv: boolean;
}

/** `wtv.current()`: the playing entry. What Wtv hasn't learned (yet) is null. */
export interface ApiCurrent {
  url: string;
  title: string | null;
  creator: string | null;
  /** The whole video's length, seconds; null: unknown, or live. */
  duration: number | null;
  live: boolean;
  thumbnail: string | null;
  /** The part that plays (`t=` / `end=`), seconds; null: from the start / to the end. */
  start: number | null;
  end: number | null;
  /** The playlist it's in now (after a move(), the one it went to); null: a URL of its own (open()), or a private playlist. */
  playlist: { id: string; name: string } | null;
}

/** `wtv.move()`: the playing entry, moved to one of your playlists. */
export interface ApiMoved {
  playlist: { id: string; name: string };
  /** The playlist it was in; null: a URL of its own (open()), or a private playlist. */
  from: { id: string; name: string } | null;
  url: string;
  title: string | null;
  /** False: the playlist already had it. */
  added: boolean;
  /** False: only copied, as `from` is null or can't be changed (a built-in, the Pruned playlist). */
  removed: boolean;
  /** None of yours was named like it: a new one, named as asked, holds it. */
  created: boolean;
}

/** `wtv.assign(playlist, options)`'s options. `url`: that entry instead of the playing one. */
export interface ApiAssignOptions {
  url: string | null;
}

/** A string is what's wrong with them. */
export function parseAssignOptions(raw: unknown): ApiAssignOptions | string {
  if (raw === undefined || raw === null) return { url: null };
  if (!isObj(raw)) return 'options must be an object';
  const unknown = Object.keys(raw).filter((k) => k !== 'url');
  if (unknown.length > 0) return `unknown option${unknown.length > 1 ? 's' : ''}: ${unknown.join(', ')}`;
  if (raw.url === undefined || raw.url === null) return { url: null };
  const url = parseEntryUrl(raw.url);
  return url === null ? 'url must be an http(s) address' : { url };
}

/** A URL that fits on one playlist line: trimmed, http(s), no spaces or `|` (they'd split it). Else null. */
export function parseEntryUrl(raw: unknown): string | null {
  const url = typeof raw === 'string' ? raw.trim() : '';
  if (!/^https?:\/\/[^\s|]+$/i.test(url) || url.length > 2000) return null;
  try {
    new URL(url);
  } catch {
    return null;
  }
  return url;
}

/**
 * `wtv.open(url)`'s URL, as the browser reads it (so what's checked is what's opened), or
 * null. Refused: what parseEntryUrl() refuses, a user name or password
 * (`https://youtube.com@evil.com`), and a host that isn't a plain name or address (a
 * trailing dot, a `*` that would read as a wildcard in a match pattern). Whether Wtv is
 * enabled there is the background's check (sites/enabled.ts).
 */
export function parseOpenUrl(raw: unknown): string | null {
  const entry = parseEntryUrl(raw);
  if (entry === null) return null;
  const u = new URL(entry);
  if (u.username || u.password || apiHostOf(u.href) === null) return null;
  return u.href;
}

/** The most URLs one `wtv.add()` takes. */
export const MAX_ADD_URLS = 500;
/** A playlist name's longest (store.ts cleans names to it). */
export const MAX_PLAYLIST_NAME = 80;

/**
 * `wtv.add(playlist, urls)`: the playlist's name (or id), and one URL or a list of them.
 * All or nothing: any bad URL fails the call, naming it. A string is what's wrong.
 */
export function parseAddArgs(playlist: unknown, urls: unknown): { playlist: string; urls: string[] } | string {
  if (typeof playlist !== 'string' || playlist.trim() === '') return 'add(playlist, urls): playlist is a name or id';
  if (playlist.trim().length > MAX_PLAYLIST_NAME) return `add(playlist, urls): a playlist name is at most ${MAX_PLAYLIST_NAME} characters`;
  const list = typeof urls === 'string' ? [urls] : urls;
  if (!Array.isArray(list) || list.length === 0) return 'add(playlist, urls): urls is a URL or a list of them';
  if (list.length > MAX_ADD_URLS) return `add(playlist, urls): at most ${MAX_ADD_URLS} URLs a call`;
  const out: string[] = [];
  for (const [i, raw] of list.entries()) {
    const url = parseEntryUrl(raw);
    if (url === null) {
      const shown = typeof raw === 'string' ? `"${raw.length > 80 ? `${raw.slice(0, 80)}…` : raw}"` : String(raw);
      return `add(playlist, urls): ${Array.isArray(urls) ? `urls[${i}]` : 'url'} (${shown}) isn’t an http(s) address`;
    }
    out.push(url);
  }
  return { playlist: playlist.trim(), urls: out };
}

/** `wtv.add()`: the URLs, each added to the playlist or already in it. */
export interface ApiAdded {
  playlist: { id: string; name: string };
  /** No playlist of yours had the name: a new one holds them. */
  created: boolean;
  /** How many were added (the rest were already there). */
  added: number;
  /** In the order given; a URL given twice is listed twice (the second, `added: false`). */
  entries: { url: string; title: string | null; added: boolean }[];
}

/** `wtv.assign()`: the playing entry (or the one at `url`), added to one of your playlists (or already in it). */
export interface ApiAssigned {
  playlist: { id: string; name: string };
  url: string;
  title: string | null;
  /** False: that playlist already has it (the same video, from the same time). */
  added: boolean;
  /** No playlist of yours was named like it: a new one, named as asked, holds it. */
  created: boolean;
}

/** `wtv.pruned()`: an entry taken out of play, in every playlist. */
export interface ApiPrunedInfo {
  url: string;
  title: string | null;
  /** The playlist it was pruned from; null: by URL, or a private playlist. */
  playlist: { id: string; name: string } | null;
  /** ms since the epoch. */
  prunedAt: number;
}

export interface ApiPlaylistInfo {
  id: string;
  name: string;
  builtin: boolean;
  entries: number;
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

export function parseApiCall(raw: unknown): ApiCall | null {
  if (!isObj(raw) || raw.type !== API_CALL || !isApiMethod(raw.method)) return null;
  if (!Array.isArray(raw.args) || raw.args.length > MAX_ARGS) return null;
  return { type: API_CALL, method: raw.method, args: raw.args };
}

export function parseApiEvent(raw: unknown): ApiEvent | null {
  if (!isObj(raw) || raw.type !== API_EVENT || !isApiEvent(raw.name)) return null;
  return { type: API_EVENT, name: raw.name, detail: raw.detail };
}

/** Window size and place; missing: the last popup's (remembered), else the default. */
export interface WindowBounds {
  width?: number;
  height?: number;
  left?: number;
  top?: number;
}

export interface ApiPlayOptions {
  /** The entry to start with (playlist order, from 0); null: from the top, or any when shuffling. */
  index: number | null;
  /** null: the playlist's own `[shuffle]` / `[loop]`. */
  shuffle: boolean | null;
  loop: boolean | null;
  tv: boolean;
  /** Maximize each entry's video in its window. null: yes in a popup, no in a tab. */
  maximize: boolean | null;
  /** `popup`: a window of its own with no tabs, toolbar or bookmarks bar. `tab`: a new tab. */
  window: 'popup' | 'tab';
  bounds: WindowBounds;
  /** Bring the player window to the front (default). false: it opens behind the page. */
  focused: boolean;
}

export const DEFAULT_PLAY_OPTIONS: Readonly<ApiPlayOptions> = Object.freeze({
  index: null,
  shuffle: null,
  loop: null,
  tv: false,
  maximize: null,
  window: 'popup',
  bounds: {},
  focused: true,
});

const PLAY_OPTION_KEYS = ['index', 'shuffle', 'loop', 'tv', 'maximize', 'window', 'width', 'height', 'left', 'top', 'focused'] as const;
/** Smallest popup window Chrome is asked for. */
export const MIN_WINDOW = 200;
const MAX_COORD = 100_000;

/** `wtv.open(url, options)`'s options: play()'s, less what only a list has. A string is what's wrong. */
export function parseOpenOptions(raw: unknown): ApiPlayOptions | string {
  return parsePlayOptions(raw, PLAY_OPTION_KEYS.filter((k) => k !== 'index' && k !== 'shuffle'));
}

/** `wtv.play(playlist, options)`'s options. A string is what's wrong with them. */
export function parsePlayOptions(raw: unknown, keys: readonly string[] = PLAY_OPTION_KEYS): ApiPlayOptions | string {
  if (raw === undefined || raw === null) return { ...DEFAULT_PLAY_OPTIONS, bounds: {} };
  if (!isObj(raw)) return 'options must be an object';
  const unknown = Object.keys(raw).filter((k) => !keys.includes(k));
  if (unknown.length > 0) return `unknown option${unknown.length > 1 ? 's' : ''}: ${unknown.join(', ')}`;

  const out: ApiPlayOptions = { ...DEFAULT_PLAY_OPTIONS, bounds: {} };
  for (const key of ['shuffle', 'loop', 'tv', 'maximize', 'focused'] as const) {
    const v = raw[key];
    if (v === undefined) continue;
    if (typeof v !== 'boolean') return `${key} must be true or false`;
    out[key] = v;
  }
  if (raw.index !== undefined && raw.index !== null) {
    if (!Number.isSafeInteger(raw.index) || (raw.index as number) < 0) return 'index must be a whole number, from 0';
    out.index = raw.index as number;
  }
  if (raw.window !== undefined) {
    if (raw.window !== 'popup' && raw.window !== 'tab') return 'window must be "popup" or "tab"';
    out.window = raw.window;
  }
  for (const key of ['width', 'height'] as const) {
    const v = raw[key];
    if (v === undefined) continue;
    if (!Number.isFinite(v) || (v as number) < MIN_WINDOW || (v as number) > MAX_COORD) {
      return `${key} must be a number of pixels, at least ${MIN_WINDOW}`;
    }
    out.bounds[key] = Math.round(v as number);
  }
  for (const key of ['left', 'top'] as const) {
    const v = raw[key];
    if (v === undefined) continue;
    if (!Number.isFinite(v) || Math.abs(v as number) > MAX_COORD) return `${key} must be a number of pixels`;
    out.bounds[key] = Math.round(v as number);
  }
  return out;
}

/** Remembered popup bounds as stored; anything malformed is dropped. */
export function parseWindowBounds(raw: unknown): WindowBounds {
  if (!isObj(raw)) return {};
  const out: WindowBounds = {};
  for (const key of ['width', 'height'] as const) {
    const v = raw[key];
    if (Number.isFinite(v) && (v as number) >= MIN_WINDOW && (v as number) <= MAX_COORD) out[key] = Math.round(v as number);
  }
  for (const key of ['left', 'top'] as const) {
    const v = raw[key];
    if (Number.isFinite(v) && Math.abs(v as number) <= MAX_COORD) out[key] = Math.round(v as number);
  }
  return out;
}

/** `jump()` / `rewind()` with no argument. */
export const DEFAULT_SKIP_S = 30;
/** The furthest one call skips (what a frame takes: view/messages.ts). */
export const MAX_SKIP_S = 3600;

/** `jump(seconds)` / `rewind(seconds)`: missing means 30. A string is what's wrong. */
export function parseSkipSeconds(raw: unknown, name: string): number | string {
  if (raw === undefined) return DEFAULT_SKIP_S;
  if (typeof raw !== 'number' || !Number.isFinite(raw) || raw <= 0 || raw > MAX_SKIP_S) {
    return `${name}(seconds): seconds must be a number above 0, at most ${MAX_SKIP_S}`;
  }
  return raw;
}

/** What `volume(percent)` asks for. Levels are 0–1. */
export type VolumeRequest = { kind: 'read' } | { kind: 'set'; level: number } | { kind: 'step'; by: number };

const level2 = (v: number): number => Math.round(Math.min(1, Math.max(0, v)) * 100) / 100;
const VOLUME_USAGE = 'volume(percent): percent is 0 to 100 (like 60 or "60%"), or a step like "+10" or "-10"';

/**
 * `volume(percent)`: missing reads it; 0–100 (or "60%") sets it; "+10" / "-10" steps it.
 * A number between 0 and 1 is refused: 0.6 is likelier a fraction than 0.6%. A string is what's wrong.
 */
export function parseVolumeArg(raw: unknown): VolumeRequest | string {
  if (raw === undefined) return { kind: 'read' };
  if (typeof raw === 'number') {
    if (!Number.isFinite(raw) || raw < 0 || raw > 100) return VOLUME_USAGE;
    if (raw > 0 && raw < 1) return `volume(percent): percent is 0 to 100, so ${raw} is under 1%; for ${Math.round(raw * 100)}%, pass ${Math.round(raw * 100)}`;
    return { kind: 'set', level: level2(raw / 100) };
  }
  if (typeof raw !== 'string') return VOLUME_USAGE;
  const m = /^\s*([+-])?\s*(\d{1,3}(?:\.\d+)?)\s*%?\s*$/.exec(raw);
  const n = m ? Number(m[2]) : NaN;
  if (!m || !(n <= 100)) return VOLUME_USAGE;
  if (m[1]) return n === 0 ? VOLUME_USAGE : { kind: 'step', by: (m[1] === '-' ? -n : n) / 100 };
  return { kind: 'set', level: level2(n / 100) };
}

/** `current` stepped `by` (both 0–1), within 0–1, to two places. */
export function steppedVolume(current: number, by: number): number {
  return level2(current + by);
}

/** `wtv.volume()`: the show's level now. */
export interface ApiVolume {
  /** 0–100. */
  volume: number;
  /** The video itself is muted (`mute()` mutes the tab, which this doesn't show). */
  muted: boolean;
  /** An ad is playing: the level is set once the show plays again. */
  afterAd: boolean;
}

/** `tv(on)` / `mute(on)`: missing means on. */
export function parseSwitch(raw: unknown, name: string): boolean | string {
  if (raw === undefined) return true;
  return typeof raw === 'boolean' ? raw : `${name}() takes true or false`;
}
