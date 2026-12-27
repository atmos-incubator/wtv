import { describe, expect, it } from 'vitest';
import { OPENED_PLAYLIST_ID } from '../playlist/messages';
import { ownPlayers, parseApiRuns, pickPlayer, runState, withoutTab, type ApiRuns } from './runs';

const runs: ApiRuns = {
  10: { controller: 1, popup: true, startedAt: 100 },
  11: { controller: 1, popup: true, startedAt: 200 },
  20: { controller: 2, popup: false, startedAt: 150 },
};

describe('API runs', () => {
  it('drops malformed entries', () => {
    expect(parseApiRuns({ 10: runs[10], x: runs[10], 12: { controller: 'a' }, 13: null })).toEqual({ 10: runs[10] });
    expect(parseApiRuns(null)).toEqual({});
  });

  it('lists a page’s own players, newest first', () => {
    expect(ownPlayers(runs, 1)).toEqual([11, 10]);
    expect(ownPlayers(runs, 3)).toEqual([]);
  });

  it('picks the page’s newest open player', () => {
    expect(pickPlayer(runs, 1, new Set([10, 11, 20]), [10, 11, 20])).toBe(11);
    expect(pickPlayer(runs, 1, new Set([10, 20]), [20])).toBe(10);
  });

  it('falls back to the only playlist playing, and never guesses between several', () => {
    expect(pickPlayer({}, 1, new Set([30]), [30])).toBe(30);
    expect(pickPlayer({}, 1, new Set([30, 31]), [30, 31])).toBeNull();
    expect(pickPlayer({}, 1, new Set(), [30])).toBeNull();
    expect(pickPlayer({}, 30, new Set([30]), [30])).toBeNull();
  });

  it('forgets runs whose player or page closed', () => {
    expect(Object.keys(withoutTab(runs, 1))).toEqual(['20']);
    expect(Object.keys(withoutTab(runs, 20))).toEqual(['10', '11']);
  });

  it('reports no playlist for a URL opened on its own', () => {
    const summary = { playlistId: OPENED_PLAYLIST_ID, name: 'Opened link', index: 0, entry: 0, total: 1, title: null, url: 'https://x/', detached: false, shuffle: false, loop: false, lap: 1 };
    expect(runState(summary, 10, 5, false, new Set())).toMatchObject({ playlist: null, url: 'https://x/', total: 1 });
  });

  it('doesn’t name a hidden playlist', () => {
    const summary = { playlistId: 'p', name: 'P', index: 0, entry: 0, total: 1, title: null, url: 'https://x/', detached: false, shuffle: false, loop: false, lap: 1 };
    expect(runState(summary, 10, 5, false, new Set(['p']))).toMatchObject({ playlist: null, url: 'https://x/' });
  });

  it('reports the run', () => {
    expect(
      runState(
        { playlistId: 'p', name: 'P', index: 1, entry: 4, total: 9, title: 't', url: 'https://x/', detached: false, shuffle: true, loop: false, lap: 1 },
        10,
        5,
        true,
        new Set(['other']),
      ),
    ).toEqual({
      playlist: { id: 'p', name: 'P' },
      position: 1,
      index: 4,
      total: 9,
      title: 't',
      url: 'https://x/',
      detached: false,
      shuffle: true,
      loop: false,
      lap: 1,
      pruned: true,
      tabId: 10,
      windowId: 5,
    });
  });
});
