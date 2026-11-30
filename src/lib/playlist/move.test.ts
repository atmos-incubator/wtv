import { describe, expect, it } from 'vitest';
import { compilePlaylist, parsePlaylist } from './format';
import { MAX_RECENT_TARGETS, hasSameEntry, moveEntry, moveTargets, parseRecentTargets, withRecentTarget } from './move';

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
    expect(moved?.to).toBe('https://b.com/1\n\nhttps://a.com/1 | One\n[ads]\n  5: Quote\n');
  });

  it('copies, leaving the source alone', () => {
    expect(moveEntry(from, '', 1, 'https://a.com/2', true)).toMatchObject({ from, to: 'https://a.com/2 | Two | t=30\n', added: true });
  });

  it('only removes it when the target already has it (same video, start and end)', () => {
    const moved = moveEntry(from, 'https://www.a.com/2 | Other title | t=0:30\n', 1, 'https://a.com/2');
    expect(moved).toMatchObject({ added: false, to: 'https://www.a.com/2 | Other title | t=0:30\n' });
    expect(moveEntry(from, 'https://a.com/2\n', 1, 'https://a.com/2')?.added).toBe(true);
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
