import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { installPageApi } from './page';
import { PAGE_TAG, parsePageMessage, type PageMessage } from './protocol';

/** Just enough of a window: postMessage delivers to its own listeners, later, as the page's own. */
class FakeWindow extends EventTarget {
  sent: PageMessage[] = [];
  postMessage(data: unknown): void {
    const msg = parsePageMessage(data);
    if (msg) this.sent.push(msg);
    setTimeout(() => this.dispatchEvent(Object.assign(new Event('message'), { data, source: this })), 0);
  }
  /** A message from somewhere else (another window): ignored. */
  postFromElsewhere(data: unknown): void {
    this.dispatchEvent(Object.assign(new Event('message'), { data, source: {} }));
  }
}

type Api = {
  ready: Promise<void>;
  play(name: string, options?: object): Promise<unknown>;
  pause(): Promise<unknown>;
  tv(on?: boolean): Promise<unknown>;
  on(name: 'state', fn: (d: unknown) => void): () => void;
};

const RELAY_A = 'aaaaaaaaaaaaaaaaaaaaaaaa';
const RELAY_B = 'bbbbbbbbbbbbbbbbbbbbbbbb';

/** A relay that answers every call addressed to it with `value(method, args)`. */
function relay(win: FakeWindow, id: string, value: (m: string, args: unknown[]) => unknown = (m) => m): void {
  win.addEventListener('message', (e) => {
    const msg = parsePageMessage((e as MessageEvent).data);
    if (msg?.kind === 'hello') win.postMessage({ tag: PAGE_TAG, kind: 'ready', relay: id });
    if (msg?.kind === 'call' && msg.relay === id) {
      const v = value(msg.method, msg.args);
      if (v instanceof Error) win.postMessage({ tag: PAGE_TAG, kind: 'result', relay: id, id: msg.id, ok: false, error: v.message });
      else win.postMessage({ tag: PAGE_TAG, kind: 'result', relay: id, id: msg.id, ok: true, value: v });
    }
  });
}

describe('window.wtv', () => {
  let win: FakeWindow;
  let api: Api;

  beforeEach(() => {
    vi.useFakeTimers();
    win = new FakeWindow();
    installPageApi(win as unknown as Window);
    api = (win as unknown as { wtv: Api }).wtv;
  });

  afterEach(() => vi.useRealTimers());

  it('waits for a relay, then calls it', async () => {
    const ready = vi.fn();
    win.addEventListener('wtv:ready', ready);
    const result = api.play('Meditation', { shuffle: true });
    relay(win, RELAY_A);
    win.postMessage({ tag: PAGE_TAG, kind: 'ready', relay: RELAY_A });
    await vi.advanceTimersByTimeAsync(10);
    await expect(result).resolves.toBe('play');
    expect(ready).toHaveBeenCalledOnce();
    expect(win.sent.find((m) => m.kind === 'call')).toMatchObject({ method: 'play', args: ['Meditation', { shuffle: true }] });
  });

  it('leaves out arguments not given', async () => {
    relay(win, RELAY_A, (_m, args) => args.length);
    win.postMessage({ tag: PAGE_TAG, kind: 'ready', relay: RELAY_A });
    await vi.advanceTimersByTimeAsync(1);
    const none = api.tv();
    const one = api.tv(false);
    await vi.advanceTimersByTimeAsync(10);
    await expect(none).resolves.toBe(0);
    await expect(one).resolves.toBe(1);
  });

  it('rejects with the background’s error', async () => {
    relay(win, RELAY_A, () => new Error('no playlist named "jazz"'));
    win.postMessage({ tag: PAGE_TAG, kind: 'ready', relay: RELAY_A });
    const result = api.play('jazz');
    const check = expect(result).rejects.toThrow('no playlist named "jazz"');
    await vi.advanceTimersByTimeAsync(10);
    await check;
  });

  it('rejects when no relay ever answers', async () => {
    const result = api.pause();
    const check = expect(result).rejects.toThrow(/isn’t answering/);
    await vi.advanceTimersByTimeAsync(6000);
    await check;
  });

  it('talks to the newest relay only, so nothing runs twice', async () => {
    const a = vi.fn((m: string) => `a:${m}`);
    const b = vi.fn((m: string) => `b:${m}`);
    relay(win, RELAY_A, a);
    relay(win, RELAY_B, b);
    win.postMessage({ tag: PAGE_TAG, kind: 'ready', relay: RELAY_A });
    win.postMessage({ tag: PAGE_TAG, kind: 'ready', relay: RELAY_B });
    await vi.advanceTimersByTimeAsync(1);
    const result = api.pause();
    await vi.advanceTimersByTimeAsync(10);
    await expect(result).resolves.toBe('b:pause');
    expect(a).not.toHaveBeenCalled();
  });

  it('passes the newest relay’s events to listeners and as a window event', async () => {
    win.postMessage({ tag: PAGE_TAG, kind: 'ready', relay: RELAY_A });
    await vi.advanceTimersByTimeAsync(1);
    const fn = vi.fn();
    const off = api.on('state', fn);
    const dom = vi.fn();
    win.addEventListener('wtv:state', (e) => dom((e as CustomEvent).detail));
    win.postMessage({ tag: PAGE_TAG, kind: 'event', relay: RELAY_A, name: 'state', detail: { position: 1 } });
    win.postMessage({ tag: PAGE_TAG, kind: 'event', relay: RELAY_B, name: 'state', detail: { position: 2 } });
    await vi.advanceTimersByTimeAsync(1);
    expect(fn).toHaveBeenCalledExactlyOnceWith({ position: 1 });
    expect(dom).toHaveBeenCalledExactlyOnceWith({ position: 1 });
    off();
    win.postMessage({ tag: PAGE_TAG, kind: 'event', relay: RELAY_A, name: 'state', detail: null });
    await vi.advanceTimersByTimeAsync(1);
    expect(fn).toHaveBeenCalledOnce();
  });

  it('ignores messages from other windows', async () => {
    win.postFromElsewhere({ tag: PAGE_TAG, kind: 'ready', relay: RELAY_A });
    const result = api.pause();
    const check = expect(result).rejects.toThrow(/isn’t answering/);
    await vi.advanceTimersByTimeAsync(6000);
    await check;
  });

  it('is installed once, and can’t be replaced', () => {
    installPageApi(win as unknown as Window);
    expect((win as unknown as { wtv: Api }).wtv).toBe(api);
    expect(win.sent.filter((m) => m.kind === 'hello')).toHaveLength(1);
    expect(() => {
      'use strict';
      (win as unknown as { wtv: unknown }).wtv = {};
    }).toThrow();
  });
});
