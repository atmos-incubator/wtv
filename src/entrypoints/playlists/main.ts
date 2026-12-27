/**
 * Playlists page: list, edit (as text), play, export; built-in playlists (read-only,
 * Duplicate to edit); backup / restore of everything. The text is the playlist; the
 * entries column is a live preview of what it parses to, filled in from the media library
 * (durations, thumbnails, titles, gone entries) for entries that have played.
 *
 * Move… on an entry takes it (its line and its own blocks) to another of your playlists,
 * saving both; on a built-in it's Copy…. The playlists moved to lately are offered first
 * (lib/playlist/move.ts, move-menu.ts).
 *
 * Your playlists show a badge in the sidebar for entries added since you last opened them
 * here, and those entries are marked when you do (lib/playlist/seen.ts).
 *
 * Pruned entries (lib/playlist/prune.ts) are struck through in the text and the entries,
 * in every playlist, with Restore; any entry can be pruned from here too (🗑). The text
 * itself never changes. The Pruned playlist, last in the sidebar, is all of them, made
 * from the pruned entries whenever they change (read-only).
 *
 * Private, on each of your playlists, hides it from the page API (lib/api/privacy.ts). It's
 * saved as it's ticked, apart from the text's unsaved edits.
 */
import './style.css';
import { browser } from 'wxt/browser';
import {
  backupFileName,
  describePlan,
  makeBackup,
  parseBackup,
  planChangesAnything,
  planImport,
} from '../../lib/backup';
import { browserAreas } from '../../lib/browser-storage';
import { reloadKeepingPages, takePlaylistDraft } from '../../lib/dev/reload';
import { DEV_TOOLS } from '../../lib/env';
import { LIB_CHANGED } from '../../lib/media-library/messages';
import {
  coverRecords,
  describeLength,
  entryLengthS,
  formatClock,
  playlistLength,
  type MediaRecord,
} from '../../lib/media-library/record';
import { LibraryView } from '../../lib/media-library/thumbs';
import type { ProgramItem } from '../../lib/overlay/program';
import { DEFAULT_SCROLL_PX_S, DEFAULT_WPM } from '../../lib/page-show/pace';
import {
  compilePlaylist,
  isMediaView,
  parsePlaylist,
  renderEntry,
  serializePlaylist,
  withoutEntries,
  type CompiledPlaylist,
} from '../../lib/playlist/format';
import { PARTIAL_ACCESS_NOTE, playPlaylist } from '../../lib/playlist/play';
import type { BuiltinPlaylist } from '../../lib/playlist/builtin';
import { BUILTIN_PLAYLISTS } from '../../lib/playlist/builtin-bundle';
import {
  PRUNED_PLAYLIST_ID,
  PRUNED_PLAYLIST_NAME,
  entryLine,
  isPruned,
  loadPruned,
  parsePruned,
  pruneEntry,
  prunedPlaylistText,
  prunedRecord,
  restoreEntry,
  type PrunedStore,
} from '../../lib/playlist/prune';
import { moveEntry, moveTargets, parseRecentTargets, withRecentTarget } from '../../lib/playlist/move';
import { formatUrlList, urlList, urlListFileName } from '../../lib/playlist/url-list';
import { entryHash, newEntries, onlySeen, parseSeen, withSeen, type SeenStore } from '../../lib/playlist/seen';
import {
  deletePlaylist,
  getPlaylist,
  listPlaylists,
  loadPlaylistStore,
  savePlaylist,
  savePlaylistStore,
  setPlaylistPrivate,
  type StoredPlaylist,
} from '../../lib/playlist/store';
import { parseSettings } from '../../lib/settings';
import { loadOverrideStore, saveOverrideStore } from '../../lib/sites/override-store';
import type { OverrideStore } from '../../lib/sites/overrides';
import { BUNDLED_SITES } from '../../lib/sites/bundled';
import { findPostAdapter } from '../../lib/posts/adapters';
import { cardSource } from '../../lib/posts/source';
import { KEYS, readKey, writeKey } from '../../lib/storage';
import { cover, picture } from '../../lib/ui/cover';
import { linkLines } from './line-link';
import { toggleMoveMenu, type MenuPlaylist } from './move-menu';
import { carryVolumes } from '../../lib/playlist/volume-edit';

const local = browserAreas().local;
const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

const list = $<HTMLUListElement>('list');
const builtinHeading = $('builtin-heading');
const builtinList = $<HTMLUListElement>('builtin-list');
const prunedList = $<HTMLUListElement>('pruned-list');
const builtinNote = $('builtin-note');
const backupStatus = $('backup-status');
const importFile = $<HTMLInputElement>('import-file');
const empty = $('empty');
const editor = $('editor');
const nameInput = $<HTMLInputElement>('name');
const textInput = $<HTMLTextAreaElement>('text');
const dirtyNote = $('dirty');
const statusLine = $('status');
const problemsList = $<HTMLUListElement>('problems');
const entriesList = $<HTMLOListElement>('entries');
const privateBox = $<HTMLInputElement>('private');
const tvBox = $<HTMLInputElement>('tv');
const shuffleBox = $<HTMLInputElement>('shuffle');
const loopBox = $<HTMLInputElement>('loop');
const lengthNote = $('length');
const removeGone = $<HTMLButtonElement>('remove-gone');

textInput.placeholder = 'Paste URLs here, one per line.\n\nhttps://www.youtube.com/watch?v=… | Title | t=1:37';

/** The pointer over an entry's line in the text: that entry stands out in the list, and back. */
const lineLink = linkLines(textInput, (line) => {
  const index = line === null ? -1 : compiled.entries.findIndex((e) => e.line === line);
  entriesList.querySelectorAll(':scope > li').forEach((li, i) => li.classList.toggle('hl', i === index));
});

/** The Pruned playlist, as the pruned entries are now. */
interface PrunedView {
  id: typeof PRUNED_PLAYLIST_ID;
  name: string;
  text: string;
}
type AnyPlaylist = StoredPlaylist | BuiltinPlaylist | PrunedView;
const isBuiltin = (p: AnyPlaylist | null): p is BuiltinPlaylist => p !== null && 'builtin' in p;
const isPrunedView = (p: AnyPlaylist | null): p is PrunedView => p?.id === PRUNED_PLAYLIST_ID;
const isPrivate = (p: AnyPlaylist | null): boolean => p !== null && 'private' in p && p.private === true;
/** A built-in or the Pruned playlist: no Save, Delete or edits. */
const isReadOnly = (p: AnyPlaylist | null): boolean => isBuiltin(p) || isPrunedView(p);

let playlists: StoredPlaylist[] = [];
/** Selector overrides: whether a site's posts are read from their pages (describeCard). */
let overrides: OverrideStore = {};
let currentId: string | null = new URLSearchParams(location.search).get('id');
let dirty = false;
let compiled: CompiledPlaylist = compilePlaylist(parsePlaylist(''));
/** The text's [shuffle] / [loop] as last seen: the checkboxes follow them when they change. */
let lines = { shuffle: false, loop: false };
/** The media library, with its cached thumbnails. */
const library = new LibraryView();
/** Entries pruned from play, in every playlist. */
let pruned: PrunedStore = {};
/** Playlist ids entries were moved to lately, newest first: offered first by Move…. */
let recentTargets: string[] = [];
/** Each playlist's number of entries, as the sidebar shows it. */
const entryCounts = new Map<string, number>();
/** Your playlists' entries when last shown here: the sidebar badges what's been added since. */
let seen: SeenStore = {};
/** The open playlist's entries (entryHash) that weren't there when it was last shown before. */
let fresh = { id: null as string | null, keys: new Set<string>() };

function prunedView(): PrunedView {
  return { id: PRUNED_PLAYLIST_ID, name: PRUNED_PLAYLIST_NAME, text: prunedPlaylistText(pruned) };
}

function current(): AnyPlaylist | null {
  if (currentId === PRUNED_PLAYLIST_ID) return prunedView();
  return playlists.find((p) => p.id === currentId) ?? BUILTIN_PLAYLISTS.find((p) => p.id === currentId) ?? null;
}

function setStatus(text: string, warn = false): void {
  statusLine.textContent = text;
  statusLine.classList.toggle('warn', warn);
}

function setDirty(on: boolean): void {
  dirty = on;
  dirtyNote.hidden = !on;
}

const entriesText = (n: number): string => `${n} entr${n === 1 ? 'y' : 'ies'}`;

function el<K extends keyof HTMLElementTagNameMap>(tag: K, className = '', text = ''): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text) node.textContent = text;
  return node;
}

const formatTime = formatClock;

/** `placeholder`: a built-in's cover SVG, for entries with no thumbnail yet. */
function thumbnail(record: MediaRecord | null, placeholder: string | null): HTMLElement {
  const box = el('span', 'thumb');
  const src = library.src(record) ?? placeholder;
  if (src) box.append(picture(src));
  return box;
}

/** "1:30" for a whole video; "1:30 of 4:13" for part of one. */
function describeEntryLength(length: number | null, record: MediaRecord | null): string | null {
  if (record?.live && length === null) return 'live';
  if (length === null) return null;
  const whole = record?.durationS ?? null;
  return whole !== null && Math.abs(whole - length) >= 1 ? `${formatClock(length)} of ${formatClock(whole)}` : formatClock(length);
}

/** Where a card's post comes from (posts/source.ts), or why it can't play. */
function describeCard(url: string): string {
  const source = cardSource(url, BUNDLED_SITES, overrides);
  if (source === 'page') return 'a post, on a title card: read from its page with your post selectors';
  if (source === 'api') return `a post, on a title card: from ${findPostAdapter(url)?.adapter.site ?? 'the site'}’s public data`;
  return '⚠ a post card needs post selectors for this site: open a post there, then Fix selectors → Posts';
}

function describeProgram(label: string, items: ProgramItem[] | null, isDefault: boolean): string {
  if (!items) return `${label}: site pictures`;
  const quotes = items.filter((a) => a.kind === 'text').length;
  const imgs = items.length - quotes;
  const parts = [quotes && `${quotes} quote${quotes > 1 ? 's' : ''}`, imgs && `${imgs} picture set${imgs > 1 ? 's' : ''}`];
  return `${label}${isDefault ? ' (default)' : ''}: ${parts.filter(Boolean).join(', ')}`;
}

// --- rendering ---------------------------------------------------------------------

function playlistItem(p: AnyPlaylist): HTMLLIElement {
  const b = el('button');
  b.type = 'button';
  b.setAttribute('aria-current', String(p.id === currentId));
  const { entries } = compilePlaylist(parsePlaylist(p.text));
  const n = entries.length;
  entryCounts.set(p.id, n);
  // Only entries with a thumbnail: a quad once four have one, else the latest.
  const tiles = coverRecords(
    entries.map((e) => e.url),
    library.records,
  ).map((r) => ({ src: library.src(r), title: r.title ?? r.url, key: r.key }));
  b.append(
    cover({ id: p.id, name: p.name, tiles, placeholder: isBuiltin(p) ? p.cover : null, hoverTarget: b }),
    el('span', 'name', p.name),
    el('span', 'count', `${entriesText(n)}${isPrivate(p) ? ' · Private' : ''}`),
  );
  // Added since you last opened it here (not counted while it's open).
  const added = isReadOnly(p) || p.id === currentId ? 0 : newEntries(seen[p.id], entries.map((e) => e.url)).size;
  if (added > 0) {
    const badge = el('span', 'badge', String(added));
    badge.title = `${added} new since you last opened it`;
    badge.append(el('span', 'visually-hidden', ' new'));
    b.append(badge);
  }
  b.addEventListener('click', () => void select(p.id));
  const li = el('li');
  li.append(b);
  return li;
}

function renderList(): void {
  list.replaceChildren(...playlists.map(playlistItem));
  empty.hidden = playlists.length > 0;
  builtinList.replaceChildren(...BUILTIN_PLAYLISTS.map(playlistItem));
  builtinHeading.hidden = builtinList.hidden = BUILTIN_PLAYLISTS.length === 0;
  prunedList.replaceChildren(playlistItem(prunedView()));
}

/** Prune an entry of the open playlist (its line as it is in the text now), or bring it back. */
async function togglePruned(index: number, on: boolean): Promise<void> {
  const p = current();
  const e = compiled.entries[index];
  if (!p || !e) return;
  const label = `“${e.title ?? library.recordFor(e.url)?.title ?? e.url}”`;
  if (on) {
    await pruneEntry(local, {
      url: e.url,
      title: e.title ?? library.recordFor(e.url)?.title ?? null,
      line: entryLine(textInput.value, index, e.url) ?? renderEntry(e.url, e.title),
      from: { id: p.id, name: nameInput.value.trim() || p.name },
      prunedAt: Date.now(),
    });
    setStatus(`Pruned ${label}: every playlist skips it now. Restore brings it back.`);
  } else {
    await restoreEntry(local, e.url);
    setStatus(`Restored ${label}: it plays again, in every playlist.`);
  }
}

/** The text replaced with `next`, changing only what differs, so the caret and selection keep their places. */
function replaceText(next: string): void {
  const old = textInput.value;
  let start = 0;
  while (start < old.length && start < next.length && old[start] === next[start]) start++;
  let end = 0;
  while (end < old.length - start && end < next.length - start && old[old.length - 1 - end] === next[next.length - 1 - end]) end++;
  textInput.setRangeText(next.slice(start, next.length - end), start, old.length - end, 'preserve');
}

/**
 * Move entry `index` (shown for `url`) of the open playlist to another of yours (null: a new
 * one, named now), or copy it from a built-in. Both are saved: the open one with any other
 * unsaved edits, since the entry has already landed in the other.
 */
async function moveTo(index: number, url: string, targetId: string | null): Promise<void> {
  const p = current();
  if (!p || isPrunedView(p)) return;
  const copy = isReadOnly(p);
  const stored = targetId === null ? null : await getPlaylist(local, targetId);
  if (targetId !== null && !stored) {
    setStatus('That playlist isn’t there any more.', true);
    return;
  }
  let name = stored?.name ?? '';
  if (!stored) {
    const asked = prompt(`${copy ? 'Copy' : 'Move'} it to a new playlist named:`, '');
    if (asked === null) return;
    name = asked;
  }
  const moved = moveEntry(textInput.value, stored?.text ?? '', index, url, copy);
  if (!moved) {
    renderPreview();
    setStatus('The text changed since that entry was shown: try again.', true);
    return;
  }
  const target = moved.added || !stored ? await savePlaylist(local, { id: stored?.id, name, text: moved.to }) : stored;
  recentTargets = withRecentTarget(recentTargets, target.id);
  await writeKey(local, KEYS.moveTargets, recentTargets);
  if (!copy) {
    replaceText(moved.from);
    renderPreview();
    await save();
  }
  const label = `“${moved.entry.title ?? library.recordFor(moved.entry.url)?.title ?? moved.entry.url}”`;
  const where = `“${target.name}”`;
  if (!moved.added) setStatus(copy ? `${label} is already in ${where}.` : `${label} was already in ${where}: removed here.`);
  else setStatus(`${copy ? 'Copied' : 'Moved'} ${label} to ${where}.`);
}

function openMoveMenu(anchor: HTMLElement, index: number, url: string): void {
  const p = current();
  if (!p) return;
  const verb = isReadOnly(p) ? 'Copy to' : 'Move to';
  const { recent, all } = moveTargets(playlists, recentTargets, p.id);
  const item = (q: StoredPlaylist): MenuPlaylist => {
    const n = entryCounts.get(q.id);
    return { id: q.id, name: q.name, detail: n === undefined ? undefined : String(n) };
  };
  toggleMoveMenu(anchor, {
    verb,
    recent: recent.map(item),
    all: all.map(item),
    onPick: (id) =>
      void moveTo(index, url, id).catch((err: unknown) => setStatus(`Couldn’t ${verb.split(' ')[0]!.toLowerCase()} it: ${String(err)}`, true)),
  });
}

function renderPreview(): void {
  compiled = compilePlaylist(parsePlaylist(textInput.value));
  if (compiled.shuffle !== lines.shuffle) shuffleBox.checked = compiled.shuffle;
  if (compiled.loop !== lines.loop) loopBox.checked = compiled.loop;
  lines = { shuffle: compiled.shuffle, loop: compiled.loop };
  problemsList.replaceChildren(...compiled.problems.map((p) => el('li', '', `Line ${p.line}: ${p.message}`)));

  const lengths: (number | null)[] = [];
  const gone: number[] = [];
  const shown = current();
  const placeholder = isBuiltin(shown) ? shown.cover : null;
  /** In the Pruned playlist every entry is; it says where each came from instead. */
  const reviewing = isPrunedView(shown);
  const struck = new Set<number>();
  if (compiled.entries.length === 0) {
    entriesList.replaceChildren(el('p', 'note', 'No entries yet.'));
  } else {
    entriesList.replaceChildren(
      ...compiled.entries.map((e, i) => {
        let host = e.url;
        try {
          host = new URL(e.url).hostname;
        } catch {
          // Shown as-is.
        }
        const record = library.recordFor(e.url);
        const length = entryLengthS(e, record?.durationS ?? null);
        const isOut = isPruned(pruned, e.url);
        if (isOut && !reviewing) struck.add(e.line);
        else lengths.push(length);
        const meta: string[] = [];
        const isNew = fresh.id === shown?.id && fresh.keys.has(entryHash(e.url));
        if (isNew) meta.push('New');
        if (reviewing) {
          const r = prunedRecord(pruned, e.url);
          if (r) meta.push(`pruned ${new Date(r.prunedAt).toLocaleDateString()}${r.from ? ` from ${r.from.name}` : ''}`);
        } else if (isOut) meta.push('Pruned: every playlist skips it');
        if (record?.status === 'gone') {
          gone.push(i);
          meta.push('Unavailable');
        }
        const lengthText = describeEntryLength(length, record);
        if (lengthText) meta.push(lengthText);
        meta.push(host);
        if (e.startS !== null && e.endS !== null) meta.push(`${formatTime(e.startS)}–${formatTime(e.endS)}`);
        else if (e.startS !== null) meta.push(`from ${formatTime(e.startS)}`);
        else if (e.endS !== null) meta.push(isMediaView(e.view) ? `until ${formatTime(e.endS)}` : `for ${formatTime(e.endS)}`);
        if (e.volume !== null) meta.push(`volume ${Math.round(e.volume * 100)}%`);
        if (e.view === 'read') meta.push(`read as an article, ${e.speed ?? DEFAULT_WPM} wpm`);
        else if (e.view === 'scroll') meta.push(`the page, scrolled ${e.speed ?? DEFAULT_SCROLL_PX_S} px/s`);
        else if (e.view === 'card') meta.push(describeCard(e.url));
        if (e.view === 'pictures') {
          // The show's pictures fall back to the ads program; say which one it is.
          const label = e.show !== null && e.show === e.ads ? 'shown as pictures, from its ads' : 'shown as pictures';
          meta.push(describeProgram(label, e.show, e.show !== null && e.show === compiled.defaultShow));
        }
        if (isMediaView(e.view)) meta.push(describeProgram('ads', e.ads, e.ads !== null && e.ads === compiled.defaultAds));
        const li = el('li');
        li.classList.toggle('gone', record?.status === 'gone');
        li.classList.toggle('pruned', isOut && !reviewing);
        li.classList.toggle('new', isNew);
        // Hover: its line stands out in the text; a click (not on ▶ / ↗) scrolls the text to it.
        li.addEventListener('mouseenter', () => lineLink.highlight(e.line));
        li.addEventListener('mouseleave', () => lineLink.highlight(null));
        li.addEventListener('click', (ev) => {
          if ((ev.target as Element).closest('button, a')) return;
          lineLink.reveal(e.line);
        });
        li.title = `Line ${e.line + 1}: click to go to it in the text`;
        const play = el('button', '', '▶');
        play.type = 'button';
        play.title = 'Play from here';
        play.setAttribute('aria-label', `Play from entry ${i + 1}`);
        play.addEventListener('click', () => void playFrom(i));
        const actions = el('span', 'entry-actions');
        actions.append(play);
        const prune = el('button', isOut ? 'restore' : 'prune', isOut ? 'Restore' : '🗑');
        prune.type = 'button';
        prune.title = isOut
          ? 'Bring it back: it plays again, in every playlist'
          : 'Prune: skip it in every playlist from now on (the text stays as it is)';
        prune.setAttribute('aria-label', `${isOut ? 'Restore' : 'Prune'} entry ${i + 1}`);
        prune.addEventListener('click', () => void togglePruned(i, !isOut));
        // Just the page, in a tab of its own (no playlist, no TV): for looking at one entry.
        if (/^https?:\/\//i.test(e.url)) {
          const open = Object.assign(el('a', 'button', '↗'), { href: e.url, target: '_blank', rel: 'noopener' });
          open.title = 'Open the page on its own (not as a playlist)';
          open.setAttribute('aria-label', `Open entry ${i + 1} on its own`);
          actions.append(open);
        }
        // To another playlist: the entry's lines go there (copied, from a built-in).
        if (!reviewing) {
          const copying = isReadOnly(shown);
          const move = el('button', 'move', copying ? 'Copy…' : 'Move…');
          move.type = 'button';
          move.title = copying ? 'Copy it to one of your playlists' : 'Move it to another playlist (both are saved)';
          move.setAttribute('aria-label', `${copying ? 'Copy' : 'Move'} entry ${i + 1} to another playlist`);
          move.setAttribute('aria-haspopup', 'menu');
          move.addEventListener('click', () => openMoveMenu(move, i, e.url));
          actions.append(move);
        }
        // Pruned or not: the text stays as it is. Last, so ▶ and ↗ keep their places.
        actions.append(prune);
        li.append(
          thumbnail(record, placeholder),
          el('span', 'entry-title', e.title ?? record?.title ?? e.url),
          actions,
          el('span', 'entry-meta', meta.join(' · ')),
        );
        return li;
      }),
    );
  }
  lineLink.strike(struck);
  const playable = compiled.entries.length - struck.size;
  const length = describeLength(playlistLength(lengths), playable);
  lengthNote.textContent =
    struck.size === 0 ? length : playable === 0 ? `All ${struck.size} entries are pruned` : `${length} · ${struck.size} pruned, skipped`;
  removeGone.hidden = gone.length === 0 || isReadOnly(current());
  removeGone.textContent = `Remove gone entries (${gone.length})`;
  removeGone.dataset.entries = gone.join(',');
  $<HTMLButtonElement>('play').disabled = compiled.entries.length === 0;
}

/** Remember a playlist of yours as shown with this text, so its badge counts from here. */
function markSeen(id: string, text: string): void {
  seen = withSeen(
    seen,
    id,
    compilePlaylist(parsePlaylist(text)).entries.map((e) => e.url),
  );
  void writeKey(local, KEYS.playlistSeen, seen);
}

/** The open playlist, shown as stored: what's new in it since last time is marked, then it's seen. */
function noteShown(p: AnyPlaylist): void {
  if (isReadOnly(p)) return;
  if (fresh.id !== p.id) fresh = { id: p.id, keys: new Set() };
  const urls = compilePlaylist(parsePlaylist(p.text)).entries.map((e) => e.url);
  for (const key of newEntries(seen[p.id], urls)) fresh.keys.add(key);
  markSeen(p.id, p.text);
}

function renderEditor(): void {
  const p = current();
  editor.hidden = !p;
  if (!p) return;
  const readOnly = isReadOnly(p);
  noteShown(p);
  nameInput.value = p.name;
  textInput.value = p.text;
  nameInput.readOnly = textInput.readOnly = readOnly;
  builtinNote.hidden = !readOnly;
  builtinNote.textContent = isPrunedView(p)
    ? 'Every entry you pruned, from any playlist: they’re skipped everywhere else. Play this to review them; Restore (or the 🗑 over a playing entry) brings one back.'
    : 'Built in: read-only, and updated with Wtv. Duplicate it to make your own copy to edit.';
  $('save').hidden = $('delete').hidden = $('private-label').hidden = readOnly;
  privateBox.checked = isPrivate(p);
  setDirty(false);
  setStatus('');
  renderPreview();
  // A playlist just opened: its lines decide, whatever was ticked for the last one.
  shuffleBox.checked = compiled.shuffle;
  loopBox.checked = compiled.loop;
}

// --- actions -----------------------------------------------------------------------

async function refresh(): Promise<void> {
  playlists = await listPlaylists(local);
  const kept = onlySeen(seen, new Set(playlists.map((p) => p.id)));
  if (kept !== seen) {
    seen = kept;
    void writeKey(local, KEYS.playlistSeen, seen);
  }
  if (!current()) currentId = playlists[0]?.id ?? BUILTIN_PLAYLISTS[0]?.id ?? null;
  renderList();
}

async function select(id: string): Promise<void> {
  if (dirty && !confirm('Discard unsaved changes?')) return;
  currentId = id;
  history.replaceState(null, '', `?id=${encodeURIComponent(id)}`);
  renderList();
  renderEditor();
}

async function save(): Promise<StoredPlaylist | null> {
  const p = current();
  if (!p || isReadOnly(p)) return null;
  // Your own edits aren't news: seen before the write lands.
  markSeen(p.id, textInput.value);
  const saved = await savePlaylist(local, { id: p.id, name: nameInput.value, text: textInput.value });
  setDirty(false);
  await refresh();
  nameInput.value = saved.name;
  return saved;
}

/** `index`: an entry's ▶ (it plays first); null: ▶ Play (from the top, or anywhere when shuffling). */
async function playFrom(index: number | null): Promise<void> {
  const p: AnyPlaylist | null = dirty ? await save() : current();
  if (!p) return;
  if (compilePlaylist(parsePlaylist(p.text)).entries.length === 0) return;
  const result = await playPlaylist(p, { index, tv: tvBox.checked, shuffle: shuffleBox.checked, loop: loopBox.checked });
  if (!result.ok) setStatus(`Couldn’t start: ${result.error}`, true);
  else if (result.partial) setStatus(`Playing. ${PARTIAL_ACCESS_NOTE}`, true);
  else setStatus(`Playing “${p.name}” in a new tab.`);
}

$('duplicate').addEventListener('click', () => {
  const p = current();
  if (!p) return;
  if (dirty && !confirm('Duplicate the saved version? Your unsaved changes stay unsaved here.')) return;
  void (async () => {
    const copy = await savePlaylist(local, { name: isBuiltin(p) ? p.name : `${p.name} copy`, text: p.text, private: isPrivate(p) });
    setDirty(false);
    await refresh();
    await select(copy.id);
    setStatus(isReadOnly(p) ? 'Your own copy: edit away.' : 'Duplicated.');
  })();
});

// --- backup / restore ----------------------------------------------------------------

function setBackupStatus(text: string, warn = false): void {
  backupStatus.textContent = text;
  backupStatus.classList.toggle('warn', warn);
}

$('export').addEventListener('click', () => {
  void (async () => {
    const backup = makeBackup({
      playlists: await loadPlaylistStore(local),
      overrides: await loadOverrideStore(local),
      settings: parseSettings(await readKey<unknown>(local, KEYS.settings, undefined)),
      pruned: await loadPruned(local),
    });
    const url = URL.createObjectURL(new Blob([`${JSON.stringify(backup, null, 2)}\n`], { type: 'application/json' }));
    const a = Object.assign(document.createElement('a'), { href: url, download: backupFileName() });
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
    const n = backup.playlists.length;
    setBackupStatus(
      `Exported ${n} playlist${n === 1 ? '' : 's'}, your selectors, settings and pruned entries. Pictures aren’t included.`,
    );
  })().catch((err: unknown) => setBackupStatus(`Couldn’t export: ${String(err)}`, true));
});

$('import').addEventListener('click', () => {
  if (dirty && !confirm('Discard unsaved changes?')) return;
  importFile.value = '';
  importFile.click();
});

importFile.addEventListener('change', () => {
  const file = importFile.files?.[0];
  if (!file) return;
  void (async () => {
    let raw: unknown;
    try {
      raw = JSON.parse(await file.text());
    } catch {
      setBackupStatus(`${file.name} isn’t a Wtv backup file.`, true);
      return;
    }
    const parsed = parseBackup(raw);
    if (!parsed.ok) {
      setBackupStatus(parsed.error, true);
      return;
    }
    const plan = planImport(
      {
        playlists: await loadPlaylistStore(local),
        overrides: await loadOverrideStore(local),
        settings: parseSettings(await readKey<unknown>(local, KEYS.settings, undefined)),
        pruned: await loadPruned(local),
      },
      parsed.backup,
    );
    const skipped = parsed.warnings.length ? `\n\nSkipped:\n${parsed.warnings.join('\n')}` : '';
    if (!planChangesAnything(plan)) {
      setBackupStatus(`Nothing to import: everything already matches ${file.name}.`);
      return;
    }
    if (!confirm(`Import ${file.name}?\n\n${describePlan(plan)}${skipped}`)) return;
    await savePlaylistStore(local, plan.next.playlists);
    await saveOverrideStore(local, plan.next.overrides);
    await writeKey(local, KEYS.settings, plan.next.settings);
    if (plan.prunedAdded) await writeKey(local, KEYS.pruned, plan.next.pruned);
    setDirty(false);
    await refresh();
    renderEditor();
    const n = plan.added.length + plan.replaced.length;
    setBackupStatus(
      `Imported ${n} playlist${n === 1 ? '' : 's'}${plan.overrides.length ? ', selectors' : ''}${plan.settingsChanged ? ', settings' : ''}${plan.prunedAdded ? `, ${plan.prunedAdded} pruned` : ''}.` +
        (parsed.warnings.length ? ` ${parsed.warnings.length} item(s) skipped.` : ''),
      parsed.warnings.length > 0,
    );
  })().catch((err: unknown) => setBackupStatus(`Couldn’t import: ${String(err)}`, true));
});

removeGone.addEventListener('click', () => {
  const indexes = new Set((removeGone.dataset.entries ?? '').split(',').filter(Boolean).map(Number));
  if (indexes.size === 0) return;
  textInput.value = serializePlaylist(withoutEntries(parsePlaylist(textInput.value), indexes));
  setDirty(true);
  renderPreview();
  setStatus(`Removed ${indexes.size} unavailable entr${indexes.size === 1 ? 'y' : 'ies'}. Save to keep the change.`);
});

// The runner learned something (a duration, a thumbnail, a gone video).
browser.runtime.onMessage.addListener((msg: unknown) => {
  if ((msg as { type?: unknown } | null)?.type !== LIB_CHANGED) return undefined;
  void library.load().then(() => {
    renderList();
    if (current()) renderPreview();
  });
  return undefined;
});

$('new').addEventListener('click', () => {
  void (async () => {
    if (dirty && !confirm('Discard unsaved changes?')) return;
    setDirty(false);
    const p = await savePlaylist(local, { name: '', text: '' });
    await refresh();
    await select(p.id);
    nameInput.select();
  })();
});

$('save').addEventListener('click', () => {
  void save().then((p) => p && setStatus('Saved.'));
});

privateBox.addEventListener('change', () => {
  const p = current();
  if (!p || isReadOnly(p)) return;
  const on = privateBox.checked;
  void (async () => {
    await setPlaylistPrivate(local, p.id, on);
    await refresh();
    setStatus(on ? 'Private: hidden from pages that control Wtv.' : 'Not private: pages that control Wtv can see and play it.');
  })().catch((err: unknown) => {
    privateBox.checked = isPrivate(current());
    setStatus(`Couldn’t change it: ${String(err)}`, true);
  });
});

$('play').addEventListener('click', () => void playFrom(null));

// The format notes, over the page; Escape, ✕ or a click outside them closes them.
const formatDialog = $<HTMLDialogElement>('format-dialog');
$('format-help').addEventListener('click', () => formatDialog.showModal());
formatDialog.addEventListener('click', (e) => {
  if (e.target === formatDialog) formatDialog.close();
});

$('copy').addEventListener('click', () => {
  navigator.clipboard
    .writeText(textInput.value)
    .then(() => setStatus('Copied the playlist text to the clipboard.'))
    .catch(() => setStatus('Couldn’t copy. Select the text and copy it instead.', true));
});

// Just the links, for apps that sort URLs into lists: copied, and saved as a file.
$('export-json').addEventListener('click', () => {
  const p = current();
  if (!p) return;
  const { entries } = compilePlaylist(parsePlaylist(textInput.value));
  // The Pruned playlist is all pruned entries; elsewhere they're left out.
  const skip = isPrunedView(p) ? () => false : (url: string) => isPruned(pruned, url);
  const items = urlList(entries, (url) => library.recordFor(url)?.title ?? null, skip);
  const json = formatUrlList(items);
  const name = nameInput.value.trim() || p.name;
  const file = URL.createObjectURL(new Blob([json], { type: 'application/json' }));
  Object.assign(document.createElement('a'), { href: file, download: urlListFileName(name) }).click();
  setTimeout(() => URL.revokeObjectURL(file), 10_000);
  const left = entries.length - items.length;
  const what = `${items.length} link${items.length === 1 ? '' : 's'}${left > 0 ? ` (${left} pruned or repeated left out)` : ''}`;
  navigator.clipboard
    .writeText(json)
    .then(() => setStatus(`Exported ${what} as JSON: copied to the clipboard and saved as ${urlListFileName(name)}.`))
    .catch(() => setStatus(`Exported ${what} as JSON, saved as ${urlListFileName(name)} (couldn’t copy it).`, true));
});

$('delete').addEventListener('click', () => {
  const p = current();
  if (!p || !confirm(`Delete “${p.name}”? This can’t be undone.`)) return;
  void (async () => {
    await deletePlaylist(local, p.id);
    setDirty(false);
    currentId = null;
    await refresh();
    renderEditor();
  })();
});

let previewTimer: ReturnType<typeof setTimeout> | undefined;
textInput.addEventListener('input', () => {
  setDirty(true);
  clearTimeout(previewTimer);
  previewTimer = setTimeout(renderPreview, 150);
});
nameInput.addEventListener('input', () => setDirty(true));

document.addEventListener('keydown', (e) => {
  if ((e.metaKey || e.ctrlKey) && e.key === 's') {
    e.preventDefault();
    void save().then((p) => p && setStatus('Saved.'));
  }
});

window.addEventListener('beforeunload', (e) => {
  if (dirty) e.preventDefault();
});

// Pruned or brought back (here, over a playing entry, or by the page API).
browser.storage.onChanged.addListener((changes, area) => {
  if (area !== 'local' || !(KEYS.pruned in changes)) return;
  pruned = parsePruned(changes[KEYS.pruned]!.newValue);
  renderList();
  const p = current();
  if (!p) return;
  // The Pruned playlist is made from them: its text changes (it's never edited here).
  if (isPrunedView(p)) textInput.value = p.text;
  renderPreview();
});

// Selectors saved in the side panel change where cards come from.
browser.storage.onChanged.addListener((changes, area) => {
  if (area !== 'local' || !(KEYS.siteOverrides in changes)) return;
  void loadOverrideStore(local).then((store) => {
    overrides = store;
    renderPreview();
  });
});

/**
 * Unsaved edits, and the player wrote an entry's `vol=` into the saved copy (↑ / ↓ while it
 * played): make the same change to the edits, so Save keeps it. The text around it, and
 * the caret, stay where they are.
 */
function carryVolumeChange(change: { oldValue?: unknown; newValue?: unknown }): void {
  const id = currentId;
  const p = current();
  if (!id || !p || isReadOnly(p)) return;
  const textOf = (store: unknown) => {
    const entry = (store as Record<string, { text?: unknown } | undefined> | null | undefined)?.[id];
    return typeof entry?.text === 'string' ? entry.text : null;
  };
  const before = textOf(change.oldValue);
  const after = textOf(change.newValue);
  if (before === null || after === null || before === after) return;
  const carried = carryVolumes(before, after, textInput.value);
  if (carried.entries.length === 0) return;
  replaceText(carried.text);
  renderPreview();
  const which = carried.entries.map((i) => i + 1).join(', ');
  setStatus(`Volume from the player added to entr${carried.entries.length === 1 ? 'y' : 'ies'} ${which}; Save keeps it.`);
}

// Playlists changed elsewhere (context menu, another tab, the player's vol=).
browser.storage.onChanged.addListener((changes, area) => {
  if (area !== 'local' || !(KEYS.playlists in changes)) return;
  if (dirty) carryVolumeChange(changes[KEYS.playlists]!);
  void (async () => {
    await refresh();
    privateBox.checked = isPrivate(current());
    if (dirty) return;
    // Only reload the editor if the stored copy really differs (our own saves land here
    // too, and reloading would lose the cursor position).
    const p = current();
    if (!p || p.text !== textInput.value || p.name !== nameInput.value) renderEditor();
  })();
});

if (DEV_TOOLS) {
  $('dev').hidden = false;
  const reload = $<HTMLButtonElement>('reload-wtv');
  reload.addEventListener('click', () => {
    reload.disabled = true;
    const p = current();
    const draft = dirty && p && !isReadOnly(p) ? { id: p.id, name: nameInput.value, text: textInput.value } : null;
    // Nothing to lose now: the draft goes with the note.
    setDirty(false);
    void reloadKeepingPages(draft).catch((err: unknown) => {
      reload.disabled = false;
      setDirty(draft !== null);
      setStatus(`Couldn’t reload: ${err instanceof Error ? err.message : String(err)}`, true);
    });
  });
}

/** Dev: the unsaved text this playlist had before Reload Wtv. */
async function restoreDraft(): Promise<void> {
  if (!DEV_TOOLS) return;
  const draft = await takePlaylistDraft(currentId);
  if (!draft) return;
  nameInput.value = draft.name;
  textInput.value = draft.text;
  renderPreview();
  setDirty(true);
  setStatus('Your unsaved changes from before the reload.');
}

void library
  .load()
  .then(async () => {
    overrides = await loadOverrideStore(local).catch(() => ({}));
    pruned = await loadPruned(local).catch(() => ({}));
    recentTargets = parseRecentTargets(await readKey<unknown>(local, KEYS.moveTargets, []).catch(() => []));
    const stored = parseSeen(await readKey<unknown>(local, KEYS.playlistSeen, undefined).catch(() => undefined));
    if (stored) seen = stored;
    else {
      // The first time: everything there is already counts as seen.
      for (const p of await listPlaylists(local)) seen = withSeen(seen, p.id, compilePlaylist(parsePlaylist(p.text)).entries.map((e) => e.url));
      await writeKey(local, KEYS.playlistSeen, seen);
    }
  })
  .then(refresh)
  .then(renderEditor)
  .then(restoreDraft);
