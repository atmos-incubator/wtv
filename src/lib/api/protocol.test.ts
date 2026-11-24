import { describe, expect, it } from 'vitest';
import { MAX_ARGS, PAGE_TAG, parsePageMessage } from './protocol';

const relay = '0123456789abcdef01234567';

describe('page API protocol', () => {
  it('reads each kind', () => {
    expect(parsePageMessage({ tag: PAGE_TAG, kind: 'hello' })).toEqual({ tag: PAGE_TAG, kind: 'hello' });
    expect(parsePageMessage({ tag: PAGE_TAG, kind: 'ready', relay })).toEqual({ tag: PAGE_TAG, kind: 'ready', relay });
    expect(parsePageMessage({ tag: PAGE_TAG, kind: 'call', relay, id: 3, method: 'play', args: ['x', {}] })).toEqual({
      tag: PAGE_TAG,
      kind: 'call',
      relay,
      id: 3,
      method: 'play',
      args: ['x', {}],
    });
    expect(parsePageMessage({ tag: PAGE_TAG, kind: 'result', relay, id: 3, ok: true, value: 1 })).toMatchObject({ ok: true, value: 1 });
    expect(parsePageMessage({ tag: PAGE_TAG, kind: 'result', relay, id: 3, ok: false, error: 'no' })).toMatchObject({ ok: false, error: 'no' });
    expect(parsePageMessage({ tag: PAGE_TAG, kind: 'event', relay, name: 'state', detail: null })).toMatchObject({ name: 'state' });
  });

  it('ignores other messages and malformed ones', () => {
    expect(parsePageMessage('hello')).toBeNull();
    expect(parsePageMessage({ kind: 'hello' })).toBeNull();
    expect(parsePageMessage({ tag: 'other', kind: 'hello' })).toBeNull();
    expect(parsePageMessage({ tag: PAGE_TAG, kind: 'ready', relay: 'x' })).toBeNull();
    expect(parsePageMessage({ tag: PAGE_TAG, kind: 'call', relay, id: 1, method: 'eval', args: [] })).toBeNull();
    expect(parsePageMessage({ tag: PAGE_TAG, kind: 'call', relay, id: -1, method: 'pause', args: [] })).toBeNull();
    expect(parsePageMessage({ tag: PAGE_TAG, kind: 'call', relay, id: 1, method: 'pause', args: 'x' })).toBeNull();
    expect(
      parsePageMessage({ tag: PAGE_TAG, kind: 'call', relay, id: 1, method: 'play', args: Array(MAX_ARGS + 1).fill(0) }),
    ).toBeNull();
    expect(parsePageMessage({ tag: PAGE_TAG, kind: 'event', relay, name: 'other', detail: 1 })).toBeNull();
  });

  it('gives a failed result without an error string a message', () => {
    expect(parsePageMessage({ tag: PAGE_TAG, kind: 'result', relay, id: 1, ok: false })).toMatchObject({
      ok: false,
      error: 'Wtv: the call failed',
    });
  });
});
