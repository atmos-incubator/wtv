/**
 * The page API's relay (isolated world, top frame of API sites): passes the page's
 * `window.wtv` calls to the background and its events back. See protocol.ts.
 */
import { browser } from 'wxt/browser';
import { API_CALL, parseApiEvent, type ApiResult } from './messages';
import { PAGE_TAG, parsePageMessage, type ApiMethod, type PageMessage } from './protocol';

function relayId(): string {
  // Not crypto.randomUUID: it needs a secure context, and a LAN dev server is plain http.
  return Array.from(crypto.getRandomValues(new Uint8Array(12)), (b) => b.toString(16).padStart(2, '0')).join('');
}

function parseResult(raw: unknown): ApiResult {
  if (typeof raw === 'object' && raw !== null) {
    const r = raw as Record<string, unknown>;
    if (r.ok === true) return { ok: true, value: r.value };
    if (r.ok === false && typeof r.error === 'string') return { ok: false, error: r.error };
  }
  return { ok: false, error: 'Wtv didn’t answer' };
}

export function installRelay(win: Window = window): void {
  const id = relayId();
  const post = (msg: PageMessage) => win.postMessage(msg, '*');

  async function forward(callId: number, method: ApiMethod, args: unknown[]): Promise<void> {
    let result: ApiResult;
    try {
      result = parseResult(await browser.runtime.sendMessage({ type: API_CALL, method, args }));
    } catch (err) {
      console.info('[wtv] page API call failed:', err);
      result = { ok: false, error: 'Wtv was updated or turned off; reload the page' };
    }
    if (result.ok) post({ tag: PAGE_TAG, kind: 'result', relay: id, id: callId, ok: true, value: result.value });
    else post({ tag: PAGE_TAG, kind: 'result', relay: id, id: callId, ok: false, error: result.error });
  }

  win.addEventListener('message', (e: MessageEvent) => {
    if (e.source !== win) return;
    const msg = parsePageMessage(e.data);
    if (msg?.kind === 'hello') post({ tag: PAGE_TAG, kind: 'ready', relay: id });
    else if (msg?.kind === 'call' && msg.relay === id) void forward(msg.id, msg.method, msg.args);
  });

  browser.runtime.onMessage.addListener((raw: unknown) => {
    const event = parseApiEvent(raw);
    if (event) post({ tag: PAGE_TAG, kind: 'event', relay: id, name: event.name, detail: event.detail });
    return undefined;
  });

  post({ tag: PAGE_TAG, kind: 'ready', relay: id });
}
