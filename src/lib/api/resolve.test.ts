import { describe, expect, it } from 'vitest';
import { resolveOwnExact, resolveOwnPlaylist, resolvePlaylist, type PlaylistRef } from './resolve';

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

describe('resolveOwnPlaylist (wtv.assign)', () => {
  const own: PlaylistRef[] = [
    { id: 'a', name: 'Calm evening', builtin: false },
    { id: 'b', name: 'Deep Meditation', builtin: false },
    { id: 'c', name: 'Meditation', builtin: false },
    { id: 'd', name: 'Meditation for mornings', builtin: false },
    { id: 'e', name: 'Morning stretch', builtin: false },
  ];

  it('takes the exact name or id first', () => {
    expect(resolveOwnPlaylist('meditation', own)).toEqual({ ok: true, id: 'c' });
    expect(resolveOwnPlaylist('e', own)).toEqual({ ok: true, id: 'e' });
  });

  it('else the first name starting with it, then having it, then having every word', () => {
    expect(resolveOwnPlaylist('Medit', own)).toEqual({ ok: true, id: 'c' });
    expect(resolveOwnPlaylist('EVENING', own)).toEqual({ ok: true, id: 'a' });
    expect(resolveOwnPlaylist('mornings meditation', own)).toEqual({ ok: true, id: 'd' });
    expect(resolveOwnPlaylist('morning', own)).toEqual({ ok: true, id: 'e' });
  });

  it('says when nothing matches, or the name is ambiguous', () => {
    expect(resolveOwnPlaylist('jazz', own)).toEqual({ ok: false, error: 'none of your playlists is named like "jazz"', missing: true });
    expect(resolveOwnPlaylist('', own)).toEqual({ ok: false, error: 'assign() needs a playlist name or id' });
    const twins = [...own, { id: 'f', name: 'meditation', builtin: false }];
    expect(resolveOwnPlaylist('Meditation', twins)).toMatchObject({ ok: false, error: expect.stringMatching(/^2 playlists/) });
  });
});

describe('resolveOwnExact (wtv.add)', () => {
  const own: PlaylistRef[] = [
    { id: 'a', name: 'Jazz fusion', builtin: false },
    { id: 'b', name: 'Morning  Stretch', builtin: false },
  ];

  it('takes an id, or the name ignoring case and spacing', () => {
    expect(resolveOwnExact('a', own)).toEqual({ ok: true, id: 'a' });
    expect(resolveOwnExact(' morning stretch ', own)).toEqual({ ok: true, id: 'b' });
  });

  it('never matches by keyword: a name it lacks is missing', () => {
    expect(resolveOwnExact('Jazz', own)).toEqual({ ok: false, error: 'none of your playlists is named "Jazz"', missing: true });
  });

  it('refuses a name two of yours share', () => {
    const twins = [...own, { id: 'c', name: 'jazz FUSION', builtin: false }];
    expect(resolveOwnExact('Jazz fusion', twins)).toEqual({
      ok: false,
      error: '2 playlists are named "Jazz fusion"; add by its id: a, c',
    });
  });
});

describe('resolveOwnPlaylist (wtv.move)', () => {
  it('names the method that was called', () => {
    expect(resolveOwnPlaylist('', [], 'move')).toEqual({ ok: false, error: 'move() needs a playlist name or id' });
    expect(resolveOwnPlaylist('', [])).toEqual({ ok: false, error: 'assign() needs a playlist name or id' });
  });
});
