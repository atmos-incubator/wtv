/**
 * Which player window a page controls. Pure.
 *
 * KEYS.apiRuns (session): player tab → the page that started a playlist there through the
 * API. A page's calls go to its own player (the newest that's still open), else, when it
 * hasn't one, to the only playlist playing anywhere (started from Wtv's own pages, say).
 * Two or more and none of them its own: nothing, rather than a guess.
 */
import { OPENED_PLAYLIST_ID, type RunnerSummary } from '../playlist/messages';
import type { ApiRunState } from './messages';
import { unlessHidden } from './privacy';

export interface ApiRun {
  /** The tab of the page that started it. */
  controller: number;
  /** Its own popup window (else a tab in a normal window). */
  popup: boolean;
  startedAt: number;
}

export type ApiRuns = Record<string, ApiRun>;

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const isTabId = (v: unknown): v is number => Number.isInteger(v) && (v as number) >= 0;

export function parseApiRuns(raw: unknown): ApiRuns {
  const out: ApiRuns = {};
  if (!isObj(raw)) return out;
  for (const [tab, run] of Object.entries(raw)) {
    if (!isTabId(Number(tab)) || !isObj(run)) continue;
    if (!isTabId(run.controller) || typeof run.popup !== 'boolean' || typeof run.startedAt !== 'number') continue;
    out[tab] = { controller: run.controller, popup: run.popup, startedAt: run.startedAt };
  }
  return out;
}

/** The controller's own players, newest first. */
export function ownPlayers(runs: ApiRuns, controller: number): number[] {
  return Object.entries(runs)
    .filter(([, r]) => r.controller === controller)
    .sort(([, a], [, b]) => b.startedAt - a.startedAt)
    .map(([tab]) => Number(tab));
}

/**
 * The player tab for a call. `open`: tabs that still exist. `playing`: tabs with a
 * playlist (the runner's).
 */
export function pickPlayer(
  runs: ApiRuns,
  controller: number,
  open: ReadonlySet<number>,
  playing: readonly number[],
): number | null {
  const own = ownPlayers(runs, controller).find((t) => open.has(t));
  if (own !== undefined) return own;
  const others = playing.filter((t) => t !== controller && open.has(t));
  return others.length === 1 ? others[0]! : null;
}

/** Drop runs whose player or page is gone. */
export function withoutTab(runs: ApiRuns, tabId: number): ApiRuns {
  const out: ApiRuns = {};
  for (const [tab, run] of Object.entries(runs)) {
    if (Number(tab) !== tabId && run.controller !== tabId) out[tab] = run;
  }
  return out;
}

/** `hidden`: playlists the page can't know about (privacy.ts); one it's playing goes unnamed. */
export function runState(
  summary: RunnerSummary,
  tabId: number,
  windowId: number,
  pruned: boolean,
  hidden: ReadonlySet<string>,
): ApiRunState {
  return {
    playlist: summary.playlistId === OPENED_PLAYLIST_ID ? null : unlessHidden({ id: summary.playlistId, name: summary.name }, hidden),
    position: summary.index,
    index: summary.entry,
    total: summary.total,
    title: summary.title,
    url: summary.url,
    detached: summary.detached,
    shuffle: summary.shuffle,
    loop: summary.loop,
    lap: summary.lap,
    pruned,
    tabId,
    windowId,
  };
}
