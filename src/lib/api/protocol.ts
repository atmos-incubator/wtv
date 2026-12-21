/**
 * Page API protocol: the page's `window.wtv` (MAIN world, page.ts) ↔ the relay (isolated
 * world, relay.ts), over `window.postMessage` in the page's own window. Pure, so the MAIN-world
 * script stays small.
 *
 *   page  → relays   { kind: 'hello' }                          "who's there?" (at start)
 *   relay → page     { kind: 'ready', relay }                    at start, and in answer to hello
 *   page  → relay    { kind: 'call', relay, id, method, args }   addressed to one relay
 *   relay → page     { kind: 'result', relay, id, ok, value | error }
 *   relay → page     { kind: 'event', relay, name, detail }
 *
 * Every message carries `tag: PAGE_TAG`. A page can hold more than one relay: Wtv reloaded
 * (the old one's extension context is gone) or a second Wtv build installed. The page talks
 * to the relay that said `ready` last and ignores the rest, and a relay only answers calls
 * addressed to it, so nothing runs twice.
 */

export const PAGE_TAG = 'wtv-api';
/** Bumped when the page API changes incompatibly. */
export const API_VERSION = 1;

export const API_METHODS = [
  'play',
  'open',
  'pause',
  'resume',
  'toggle',
  'next',
  'previous',
  'jump',
  'rewind',
  'volume',
  'stop',
  'close',
  'maximize',
  'restore',
  'tv',
  'mute',
  'focus',
  'state',
  'title',
  'current',
  'playlists',
  'prune',
  'unprune',
  'pruned',
  'assign',
  'move',
  'add',
] as const;
export type ApiMethod = (typeof API_METHODS)[number];

export const API_EVENTS = ['state'] as const;
export type ApiEventName = (typeof API_EVENTS)[number];

/** Most args any method takes (play: playlist, options; open: url, options). */
export const MAX_ARGS = 2;

export type PageMessage =
  | { tag: typeof PAGE_TAG; kind: 'hello' }
  | { tag: typeof PAGE_TAG; kind: 'ready'; relay: string }
  | { tag: typeof PAGE_TAG; kind: 'call'; relay: string; id: number; method: ApiMethod; args: unknown[] }
  | { tag: typeof PAGE_TAG; kind: 'result'; relay: string; id: number; ok: true; value: unknown }
  | { tag: typeof PAGE_TAG; kind: 'result'; relay: string; id: number; ok: false; error: string }
  | { tag: typeof PAGE_TAG; kind: 'event'; relay: string; name: ApiEventName; detail: unknown };

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const isRelayId = (v: unknown): v is string => typeof v === 'string' && /^[0-9a-z-]{8,64}$/i.test(v);
const isCallId = (v: unknown): v is number => Number.isSafeInteger(v) && (v as number) >= 0;

export function isApiMethod(v: unknown): v is ApiMethod {
  return (API_METHODS as readonly unknown[]).includes(v);
}

export function isApiEvent(v: unknown): v is ApiEventName {
  return (API_EVENTS as readonly unknown[]).includes(v);
}

export function parsePageMessage(raw: unknown): PageMessage | null {
  if (!isObj(raw) || raw.tag !== PAGE_TAG) return null;
  switch (raw.kind) {
    case 'hello':
      return { tag: PAGE_TAG, kind: 'hello' };
    case 'ready':
      return isRelayId(raw.relay) ? { tag: PAGE_TAG, kind: 'ready', relay: raw.relay } : null;
    case 'call':
      if (!isRelayId(raw.relay) || !isCallId(raw.id) || !isApiMethod(raw.method)) return null;
      if (!Array.isArray(raw.args) || raw.args.length > MAX_ARGS) return null;
      return { tag: PAGE_TAG, kind: 'call', relay: raw.relay, id: raw.id, method: raw.method, args: raw.args };
    case 'result':
      if (!isRelayId(raw.relay) || !isCallId(raw.id)) return null;
      if (raw.ok === true) return { tag: PAGE_TAG, kind: 'result', relay: raw.relay, id: raw.id, ok: true, value: raw.value };
      return {
        tag: PAGE_TAG,
        kind: 'result',
        relay: raw.relay,
        id: raw.id,
        ok: false,
        error: typeof raw.error === 'string' ? raw.error : 'Wtv: the call failed',
      };
    case 'event':
      return isRelayId(raw.relay) && isApiEvent(raw.name)
        ? { tag: PAGE_TAG, kind: 'event', relay: raw.relay, name: raw.name, detail: raw.detail }
        : null;
    default:
      return null;
  }
}
