/**
 * `window.wtv`, the page API (MAIN world, API sites only: see sites.ts). Calls go to the
 * relay in the isolated world over postMessage (protocol.ts), and from there to the
 * background (api/controller.ts). Every method returns a promise; failures reject with an
 * Error whose message says what's wrong.
 *
 *   if (window.wtv) {
 *     await wtv.play('Meditation', { shuffle: true });
 *     wtv.on('state', (s) => render(s));   // also a `wtv:state` event on window
 *   }
 *
 * `wtv.ready` settles once the relay has answered; calls made before that wait for it.
 * The `wtv:ready` window event fires then too.
 */
import { API_VERSION, PAGE_TAG, isApiEvent, parsePageMessage, type ApiEventName, type ApiMethod, type PageMessage } from './protocol';

/** play() opens a window and starts the run before it answers. */
const CALL_TIMEOUT_MS = 15_000;
/** How long a call waits for a relay to say ready. */
const READY_TIMEOUT_MS = 5_000;

type Listener = (detail: unknown) => void;

interface Pending {
  relay: string;
  resolve: (v: unknown) => void;
  reject: (e: Error) => void;
  timer: ReturnType<typeof setTimeout>;
}

export function installPageApi(win: Window = window): void {
  if ('wtv' in win) return; // Another Wtv build got here first (or this one, injected again).

  let relay: string | null = null;
  let nextId = 1;
  const pending = new Map<number, Pending>();
  const listeners = new Map<ApiEventName, Set<Listener>>();
  let markReady: () => void = () => undefined;
  const ready = new Promise<void>((resolve) => (markReady = resolve));

  const post = (msg: PageMessage) => win.postMessage(msg, '*');

  function whenReady(): Promise<void> {
    if (relay) return Promise.resolve();
    return new Promise((resolve, reject) => {
      const timer = setTimeout(
        () => reject(new Error('Wtv isn’t answering on this page. Is it enabled? Reloading the page may help.')),
        READY_TIMEOUT_MS,
      );
      void ready.then(() => {
        clearTimeout(timer);
        resolve();
      });
    });
  }

  async function call(method: ApiMethod, args: unknown[]): Promise<unknown> {
    await whenReady();
    const to = relay!;
    return new Promise((resolve, reject) => {
      const id = nextId++;
      const timer = setTimeout(() => {
        pending.delete(id);
        reject(new Error(`wtv.${method}() got no answer`));
      }, CALL_TIMEOUT_MS);
      pending.set(id, { relay: to, resolve, reject, timer });
      post({ tag: PAGE_TAG, kind: 'call', relay: to, id, method, args });
    });
  }

  function emit(name: ApiEventName, detail: unknown): void {
    for (const fn of [...(listeners.get(name) ?? [])]) {
      try {
        fn(detail);
      } catch (err) {
        console.error(`[wtv] a "${name}" listener threw:`, err);
      }
    }
    win.dispatchEvent(new CustomEvent(`wtv:${name}`, { detail }));
  }

  win.addEventListener('message', (e: MessageEvent) => {
    if (e.source !== win) return;
    const msg = parsePageMessage(e.data);
    if (!msg) return;
    switch (msg.kind) {
      case 'ready': {
        const first = relay === null;
        relay = msg.relay; // The newest relay: an older one may belong to a Wtv since reloaded.
        if (first) {
          markReady();
          win.dispatchEvent(new CustomEvent('wtv:ready'));
        }
        return;
      }
      case 'result': {
        const p = pending.get(msg.id);
        if (!p || p.relay !== msg.relay) return;
        pending.delete(msg.id);
        clearTimeout(p.timer);
        if (msg.ok) p.resolve(msg.value);
        else p.reject(new Error(msg.error));
        return;
      }
      case 'event':
        if (msg.relay === relay) emit(msg.name, msg.detail);
        return;
    }
  });

  const optional = (v: unknown) => (v === undefined ? [] : [v]);
  const api = Object.freeze({
    version: API_VERSION,
    ready,
    /** A playlist by name or id; options: index, shuffle, loop, tv, maximize (default: on in a popup), window ('popup' | 'tab'), width, height, left, top, focused. */
    play: (playlist: string, options?: object) => call('play', [playlist, ...optional(options)]),
    /**
     * One URL, in the player like a playlist of one. Refused unless Wtv is enabled on its site.
     * Options: play()'s, without index and shuffle.
     */
    open: (url: string, options?: object) => call('open', [url, ...optional(options)]),
    pause: () => call('pause', []),
    resume: () => call('resume', []),
    toggle: () => call('toggle', []),
    next: () => call('next', []),
    previous: () => call('previous', []),
    /** Skip ahead in the video, 30 seconds unless told otherwise. */
    jump: (seconds?: number) => call('jump', optional(seconds)),
    /** Skip back in the video, 30 seconds unless told otherwise. */
    rewind: (seconds?: number) => call('rewind', optional(seconds)),
    /** The video's volume: 0–100 (or "60%") sets it, "+10" / "-10" steps it, nothing reads it. Kept as the entry's vol=. */
    volume: (percent?: number | string) => call('volume', optional(percent)),
    /** Stop the playlist; the window stays on the page it was showing. */
    stop: () => call('stop', []),
    /** Stop the playlist and close its window. */
    close: () => call('close', []),
    /** Maximize the video in its window (and keep doing so for the next entries). */
    maximize: () => call('maximize', []),
    restore: () => call('restore', []),
    /** TV mode: the window fullscreen and the video maximized. */
    tv: (on?: boolean) => call('tv', optional(on)),
    mute: (on?: boolean) => call('mute', optional(on)),
    focus: () => call('focus', []),
    state: () => call('state', []),
    /** The playing entry's title: the playlist's, else the player page's own; null when nothing plays. */
    title: () => call('title', []),
    /** The playing entry: url, title, creator, duration, thumbnail, where it starts and ends, its playlist; null when nothing plays. */
    current: () => call('current', []),
    playlists: () => call('playlists', []),
    /** Take the playing entry (or the one at `url`) out of play in every playlist; the playing one moves on to the next. */
    prune: (url?: string) => call('prune', optional(url)),
    /** Bring the playing entry (or the one at `url`) back. */
    unprune: (url?: string) => call('unprune', optional(url)),
    /** Every pruned entry, newest first. */
    pruned: () => call('pruned', []),
    /**
     * Add the playing entry (options.url: that entry instead) to one of your playlists: by
     * name or id, else the first whose name has it as a keyword, else a new one by that name.
     */
    assign: (playlist: string, options?: object) => call('assign', [playlist, ...optional(options)]),
    /**
     * Move the playing entry to another of your playlists (found, or made, as assign() does)
     * and out of the one it's in. It plays on: next() to leave it.
     */
    move: (playlist: string) => call('move', [playlist]),
    /**
     * Add URLs (one, or a list) to the top of your playlist with this name (or id), making it
     * if you have none by that name. URLs it already has are left as they are.
     */
    add: (playlist: string, urls: string | string[]) => call('add', [playlist, urls]),
    on(name: ApiEventName, fn: Listener): () => void {
      if (!isApiEvent(name) || typeof fn !== 'function') throw new TypeError('wtv.on(name, fn): name is "state"');
      let set = listeners.get(name);
      if (!set) listeners.set(name, (set = new Set()));
      set.add(fn);
      return () => api.off(name, fn);
    },
    off(name: ApiEventName, fn: Listener): void {
      listeners.get(name)?.delete(fn);
    },
  });
  Object.defineProperty(win, 'wtv', { value: api, enumerable: true, configurable: false, writable: false });
  post({ tag: PAGE_TAG, kind: 'hello' });
}
