import { describe, expect, it } from 'vitest';
import { KEYS, type KVArea } from '../storage';
import { compilePlaylist, parsePlaylist } from './format';
import {
  entryLine,
  findEntry,
  isPruned,
  loadPruned,
  parsePruned,
  pruneEntry,
  prunedList,
  prunedPlaylistText,
  restoreEntry,
  skipPruned,
  withPruned,
  withoutPruned,
  type PrunedEntry,
  type PrunedStore,
} from './prune';

function memoryArea(): KVArea {
  const data: Record<string, unknown> = {};
  return {
    get: async (keys) => {
      if (keys === null) return { ...data };
      const list = typeof keys === 'string' ? [keys] : keys;
      return Object.fromEntries(list.filter((k) => k in data).map((k) => [k, structuredClone(data[k])]));
    },
    set: async (items) => void Object.assign(data, structuredClone(items)),
    remove: async (keys) => {
      for (const k of typeof keys === 'string' ? [keys] : keys) delete data[k];
    },
  };
}

const entry = (url: string, prunedAt = 1, extra: Partial<PrunedEntry> = {}): PrunedEntry => ({
  url,
  title: null,
  line: url,
  from: null,
  prunedAt,
  ...extra,
});

describe('pruned entries', () => {
  it('match every spelling of the video, whatever its start time', () => {
    const store = withPruned({}, entry('https://www.youtube.com/watch?v=abc&t=30'))!;
    expect(isPruned(store, 'https://youtube.com/watch?v=abc')).toBe(true);
    expect(isPruned(store, 'https://m.youtube.com/watch?v=abc&si=x#t=1')).toBe(true);
    expect(isPruned(store, 'https://youtube.com/watch?v=abd')).toBe(false);
    expect(isPruned(withoutPruned(store, 'https://youtube.com/watch?v=abc'), 'https://youtube.com/watch?v=abc')).toBe(false);
    expect(withPruned({}, entry('ftp://x/1'))).toBeNull();
  });

  it('keeps a pruned entry’s line only if it is one entry line', () => {
    const store = parsePruned({
      a: { url: 'https://a.com/1', title: 'One', line: 'https://a.com/1 | One | t=30', prunedAt: 2, from: { id: 'pl-1', name: 'Mine' } },
      b: { url: 'https://a.com/2', title: 'Two', line: '[ads]\nhttps://evil', prunedAt: 3 },
      c: { url: 'https://a.com/3', line: 'not a url', prunedAt: 4, from: { id: 1 } },
      d: { url: 'nope', prunedAt: 1 },
      e: { url: 'https://a.com/5' },
    });
    expect(prunedList(store)).toEqual([
      { url: 'https://a.com/3', title: null, line: 'https://a.com/3', from: null, prunedAt: 4 },
      { url: 'https://a.com/2', title: 'Two', line: 'https://a.com/2 | Two', from: null, prunedAt: 3 },
      { url: 'https://a.com/1', title: 'One', line: 'https://a.com/1 | One | t=30', from: { id: 'pl-1', name: 'Mine' }, prunedAt: 2 },
    ]);
  });

  it('make the Pruned playlist, newest first, each with its own options', () => {
    const store: PrunedStore = {};
    let s = withPruned(store, entry('https://a.com/1', new Date(2026, 10, 20, 12).getTime(), { line: 'https://a.com/1 | One | t=30', from: { id: 'p', name: 'Cats' } }))!;
    s = withPruned(s, entry('https://a.com/2', new Date(2026, 10, 25, 12).getTime(), { line: 'https://a.com/2 | view=card' }))!;
    const text = prunedPlaylistText(s);
    const compiled = compilePlaylist(parsePlaylist(text));
    expect(compiled.problems).toEqual([]);
    expect(compiled.entries.map((e) => [e.url, e.startS, e.view])).toEqual([
      ['https://a.com/2', null, 'card'],
      ['https://a.com/1', 30, 'video'],
    ]);
    expect(text).toContain('# from Cats, 2026-11-20\nhttps://a.com/1 | One | t=30\n');
    expect(compilePlaylist(parsePlaylist(prunedPlaylistText({}))).entries).toEqual([]);
  });

  it('find an entry’s line in the text, and the first playlist that has it', () => {
    const text = '# mine\nhttps://a.com/1 | One\n  https://a.com/2 | Two | vol=60\n';
    expect(entryLine(text, 1, 'https://a.com/2')).toBe('https://a.com/2 | Two | vol=60');
    // Moved since: found by its URL.
    expect(entryLine(text, 0, 'https://www.a.com/2')).toBe('https://a.com/2 | Two | vol=60');
    expect(entryLine(text, 0, 'https://a.com/9')).toBeNull();
    const playlists = [
      { id: 'x', name: 'X', text: 'https://b.com/1\n' },
      { id: 'y', name: 'Y', text },
    ];
    expect(findEntry(playlists, 'https://a.com/2?t=5')).toEqual({
      line: 'https://a.com/2 | Two | vol=60',
      title: 'Two',
      from: { id: 'y', name: 'Y' },
    });
    expect(findEntry(playlists, 'https://c.com/')).toBeNull();
  });

  it('are skipped either way along the play order', () => {
    const order = [3, 0, 2, 1];
    const pruned = (i: number) => i === 0 || i === 2;
    expect(skipPruned(order, 1, 1, pruned)).toBe(3);
    expect(skipPruned(order, 2, -1, pruned)).toBe(0);
    expect(skipPruned(order, 0, 1, pruned)).toBe(0);
    expect(skipPruned([0, 2], 0, 1, pruned)).toBe(2);
    expect(skipPruned([0, 2], 1, -1, pruned)).toBe(-1);
  });

  it('are stored, and brought back', async () => {
    const area = memoryArea();
    expect(await pruneEntry(area, entry('https://a.com/1', 5))).toBe(true);
    expect(await pruneEntry(area, entry('javascript:alert(1)'))).toBe(false);
    expect(Object.keys((await area.get(KEYS.pruned))[KEYS.pruned] as object)).toEqual(['a.com/1']);
    expect(await restoreEntry(area, 'https://www.a.com/1/')).toBe(true);
    expect(await restoreEntry(area, 'https://a.com/1')).toBe(false);
    expect(await loadPruned(area)).toEqual({});
  });
});
