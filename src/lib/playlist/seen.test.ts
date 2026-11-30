import { describe, expect, it } from 'vitest';
import { entryHash, newEntries, onlySeen, parseSeen, withSeen } from './seen';

describe('seen playlists', () => {
  const a = 'https://www.youtube.com/watch?v=a';
  const b = 'https://www.youtube.com/watch?v=b';

  it('counts the entries added since a playlist was last shown', () => {
    const store = withSeen({}, 'p', [a]);
    expect(newEntries(store.p, [a, b])).toEqual(new Set([entryHash(b)]));
    // Another spelling of a video it had isn't new.
    expect(newEntries(store.p, ['https://m.youtube.com/watch?v=a&pp=x']).size).toBe(0);
    // Never shown: everything is.
    expect(newEntries(undefined, [a, b]).size).toBe(2);
    expect(newEntries(store.p, []).size).toBe(0);
  });

  it('parses the store, telling never-stored apart from empty', () => {
    expect(parseSeen(undefined)).toBeNull();
    expect(parseSeen([])).toBeNull();
    expect(parseSeen({})).toEqual({});
    expect(parseSeen({ p: ['x', 3], q: 'junk' })).toEqual({ p: ['x'] });
  });

  it('forgets deleted playlists', () => {
    const store = withSeen(withSeen({}, 'p', [a]), 'q', [b]);
    expect(Object.keys(onlySeen(store, new Set(['q'])))).toEqual(['q']);
    expect(onlySeen(store, new Set(['p', 'q']))).toBe(store);
  });
});
