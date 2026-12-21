import { describe, expect, it } from 'vitest';
import { compilePlaylist, parsePlaylist } from './format';
import { MAX_RECENT_TARGETS, findPlaying, hasSameEntry, moveEntry, moveTargets, parseRecentTargets, savedPlace, withMovedOut, withRecentTarget } from './move';

describe('move targets', () => {
  const lists = [
    { id: 'c', name: 'charlie' },
    { id: 'a', name: 'Alpha' },
    { id: 'b', name: 'bravo 10' },
    { id: 'b2', name: 'bravo 9' },
  ];

  it('offers recent ones first, then all by name, never the open one', () => {
    const { recent, all } = moveTargets(lists, ['c', 'gone', 'a'], 'a');
    expect(recent.map((p) => p.id)).toEqual(['c']);
    expect(all.map((p) => p.name)).toEqual(['bravo 9', 'bravo 10', 'charlie']);
  });

  it('keeps the recent list short, newest first, without repeats', () => {
    expect(withRecentTarget(['a', 'b', 'c'], 'b')).toEqual(['b', 'a', 'c']);
    const many = Array.from({ length: 9 }, (_, i) => `p${i}`);
    expect(withRecentTarget(many, 'x')).toHaveLength(MAX_RECENT_TARGETS);
    expect(parseRecentTargets(['a', 'a', 3, '', 'b'])).toEqual(['a', 'b']);
    expect(parseRecentTargets('junk')).toEqual([]);
  });
});

describe('moveEntry', () => {
  const from = ['# mine', 'https://a.com/1 | One', '[ads]', '  5: Quote', '', 'https://a.com/2 | Two | t=30', '[loop]', ''].join('\n');

  it('takes the entry with its blocks out of one text and into the other', () => {
    const moved = moveEntry(from, 'https://b.com/1\n', 0, 'https://a.com/1');
    expect(moved?.added).toBe(true);
    expect(moved?.from).toBe(['# mine', '', 'https://a.com/2 | Two | t=30', '[loop]', ''].join('\n'));
    expect(moved?.to).toBe('https://a.com/1 | One\n[ads]\n  5: Quote\n\nhttps://b.com/1\n');
  });

  it('copies, leaving the source alone', () => {
    expect(moveEntry(from, '', 1, 'https://a.com/2', true)).toMatchObject({ from, to: 'https://a.com/2 | Two | t=30\n', added: true });
  });

  it('only removes it when the target already has it (same video, start and end)', () => {
    const moved = moveEntry(from, 'https://www.a.com/2 | Other title | t=0:30\n', 1, 'https://a.com/2');
    expect(moved).toMatchObject({ added: false, to: 'https://www.a.com/2 | Other title | t=0:30\n' });
    expect(moveEntry(from, 'https://a.com/2\n', 1, 'https://a.com/2')?.added).toBe(true);
  });

  it('says where in the target it is now', () => {
    expect(moveEntry(from, 'https://b.com/1\n', 1, 'https://a.com/2')?.toIndex).toBe(0);
    expect(moveEntry(from, 'https://b.com/1\nhttps://a.com/2 | t=30\n', 1, 'https://a.com/2')).toMatchObject({ added: false, toIndex: 1 });
  });

  it('refuses when the text no longer has that entry there', () => {
    expect(moveEntry(from, '', 1, 'https://a.com/1')).toBeNull();
    expect(moveEntry(from, '', 5, 'https://a.com/1')).toBeNull();
  });

  it('matches entries by video, start and end', () => {
    const entries = compilePlaylist(parsePlaylist('https://a.com/1 | t=5\n')).entries;
    expect(hasSameEntry(entries, { url: 'https://a.com/1', startS: 5, endS: null })).toBe(true);
    expect(hasSameEntry(entries, { url: 'https://a.com/1', startS: null, endS: null })).toBe(false);
  });
});

describe('moving the playing entry', () => {
  const entries = compilePlaylist(
    parsePlaylist('https://a.com/1 | t=10\nhttps://a.com/2\nhttps://a.com/1 | t=60\nhttps://a.com/1 | t=90\n'),
  ).entries;
  const part = (startS: number) => ({ url: 'https://a.com/1', startS, endS: null });

  it('finds it where it was, or wherever it went, but never another part of the video', () => {
    expect(findPlaying(entries, 2, part(60))).toBe(2);
    expect(findPlaying(entries, 3, part(60))).toBe(2);
    expect(findPlaying(entries, 9, part(90))).toBe(3);
    expect(findPlaying(entries, 0, part(30))).toBe(-1);
    expect(findPlaying([], 0, part(10))).toBe(-1);
  });

  it('knows where each entry of the run is saved, as entries move out', () => {
    expect(savedPlace('run', 2)).toEqual({ playlistId: 'run', index: 2 });
    const once = withMovedOut(undefined, 'run', 1, { playlistId: 'x', index: 0 });
    expect(savedPlace('run', 0, once)).toEqual({ playlistId: 'run', index: 0 });
    expect(savedPlace('run', 1, once)).toEqual({ playlistId: 'x', index: 0 });
    expect(savedPlace('run', 2, once)).toEqual({ playlistId: 'run', index: 1 });
    expect(withMovedOut(once, 'run', 1, { playlistId: 'y', index: 3 })).toEqual({ 1: { playlistId: 'y', index: 3 } });
  });

  it('forgets a move once the entry is back in the run’s playlist', () => {
    const once = withMovedOut(undefined, 'run', 1, { playlistId: 'x', index: 0 });
    expect(withMovedOut(once, 'run', 1, { playlistId: 'run', index: 0 })).toEqual({});
  });
});
