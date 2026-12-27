import { describe, expect, it } from 'vitest';
import { hiddenPlaylistIds, unlessHidden } from './privacy';

describe('private playlists', () => {
  const own = [{ id: 'a' }, { id: 'b', private: true as const }, { id: 'c' }];

  it('hides the private ones, unless they’re included', () => {
    expect([...hiddenPlaylistIds(own, false)]).toEqual(['b']);
    expect([...hiddenPlaylistIds(own, true)]).toEqual([]);
  });

  it('never names a hidden one', () => {
    const hidden = hiddenPlaylistIds(own, false);
    expect(unlessHidden({ id: 'b', name: 'B' }, hidden)).toBeNull();
    expect(unlessHidden({ id: 'a', name: 'A' }, hidden)).toEqual({ id: 'a', name: 'A' });
    expect(unlessHidden(null, hidden)).toBeNull();
  });
});
