import { describe, expect, it } from 'vitest';
import { resolvePlaylist, type PlaylistRef } from './resolve';

const lists: PlaylistRef[] = [
  { id: 'a1', name: 'Meditation', builtin: false },
  { id: 'builtin-cats', name: 'Cats', builtin: true },
  { id: 'c1', name: 'Cats', builtin: false },
  { id: 'builtin-nature', name: 'Nature', builtin: true },
  { id: 'd1', name: 'Morning  Mix', builtin: false },
  { id: 'd2', name: 'morning mix', builtin: false },
];

describe('resolvePlaylist', () => {
  it('finds an id exactly', () => {
    expect(resolvePlaylist('builtin-cats', lists)).toEqual({ ok: true, id: 'builtin-cats' });
    expect(resolvePlaylist('a1', lists)).toEqual({ ok: true, id: 'a1' });
  });

  it('finds a name, ignoring case and spaces', () => {
    expect(resolvePlaylist('meditation', lists)).toEqual({ ok: true, id: 'a1' });
    expect(resolvePlaylist('  MEDITATION ', lists)).toEqual({ ok: true, id: 'a1' });
  });

  it('prefers your own playlist over a built-in of the same name', () => {
    expect(resolvePlaylist('cats', lists)).toEqual({ ok: true, id: 'c1' });
    expect(resolvePlaylist('Nature', lists)).toEqual({ ok: true, id: 'builtin-nature' });
  });

  it('finds a built-in by its file name', () => {
    expect(resolvePlaylist('nature', [{ id: 'builtin-nature', name: 'Wild places', builtin: true }])).toEqual({
      ok: true,
      id: 'builtin-nature',
    });
  });

  it('refuses to guess between two of your own', () => {
    const r = resolvePlaylist('morning mix', lists);
    expect(r.ok).toBe(false);
    expect(!r.ok && r.error).toContain('d1, d2');
  });

  it('says when there is no such playlist', () => {
    expect(resolvePlaylist('jazz', lists)).toEqual({ ok: false, error: 'no playlist named "jazz"' });
    expect(resolvePlaylist('', lists).ok).toBe(false);
    expect(resolvePlaylist(3, lists).ok).toBe(false);
  });
});
