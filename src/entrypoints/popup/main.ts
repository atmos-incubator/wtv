import './style.css';
import { browser } from 'wxt/browser';
import { browserAreas } from '../../lib/browser-storage';
import { injectIntoTab } from '../../lib/injection';
import { DEV_TOOLS } from '../../lib/env';
import { SNAPSHOT_HOSTS_KEY, parseSnapshotHosts } from '../../lib/dev/snapshot-hosts';
import {
  MSG_PREVIEW_OVERLAY,
  MSG_SHOW_AD_PICTURES,
  MSG_STATUS,
  type AdStatus,
  type FrameStatus,
  type MediaStatus,
} from '../../lib/messages';
import { isWebUrl, originPatternForHost } from '../../lib/permissions';
import { MAX_PICTURE_SECONDS, parseSettings, pictureSeconds, type SettingSwitch, type Settings } from '../../lib/settings';
import { BUNDLED_SITES } from '../../lib/sites/bundled';
import { loadOverrideStore } from '../../lib/sites/override-store';
import { profileForHost } from '../../lib/sites/registry';
import { KEYS, readKey, writeKey } from '../../lib/storage';
import { VIEW_COMMAND, VIEW_STATE, type ViewOp, type ViewState } from '../../lib/view/messages';
import { OPENED_PLAYLIST_ID, PL_COMMAND, PL_STATE, type RunnerSummary, type StepOp } from '../../lib/playlist/messages';
import { addToPlaylist, listPlaylists, type StoredPlaylist } from '../../lib/playlist/store';
import { FAIL_STREAK, brokenRoles, parseHealthStore, type HealthStore } from '../../lib/health/health';
import { ROLE_LABELS } from '../../lib/picker/roles';
import { requestSidePanelView, type SidePanelView } from '../../lib/sidepanel-view';
import { creditsButton, openCredits } from '../../lib/ui/credits';
import { parseApiSites, withApiSite } from '../../lib/api/sites';

const app = document.getElementById('app') as HTMLElement;
const local = browserAreas().local;

function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  props: { text?: string; className?: string } = {},
  ...children: Node[]
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (props.text !== undefined) node.textContent = props.text;
  if (props.className) node.className = props.className;
  node.append(...children);
  return node;
}

function row(label: string, ...content: Node[]): HTMLElement {
  return el('div', { className: 'row' }, el('div', { className: 'label', text: label }), ...content);
}

/** The logo (opens Credits) and the page's host. */
function header(title: string): HTMLElement {
  const logo = el('button', { className: 'logo' });
  logo.type = 'button';
  logo.title = 'Credits';
  logo.setAttribute('aria-label', 'Wtv credits');
  const img = el('img');
  img.src = browser.runtime.getURL('/icon/48.png');
  img.srcset = `${browser.runtime.getURL('/icon/48.png')} 1x, ${browser.runtime.getURL('/wtv-logo-96.png')} 2x`;
  img.width = img.height = 48;
  img.alt = '';
  logo.append(img);
  logo.addEventListener('click', openCredits);
  return el('header', { className: 'top' }, logo, el('h1', { text: title }));
}

function note(text: string, className = 'note'): HTMLElement {
  return el('div', { text, className });
}

function button(text: string, onClick: () => Promise<void>, primary = false): HTMLButtonElement {
  const b = el('button', { text, className: primary ? 'primary' : '' });
  b.type = 'button';
  b.addEventListener('click', () => {
    b.disabled = true;
    onClick()
      .catch((err: unknown) => console.error('[wtv] popup action failed:', err))
      .finally(() => void render());
  });
  return b;
}

async function loadSettings(): Promise<Settings> {
  return parseSettings(await readKey<unknown>(local, KEYS.settings, undefined));
}

function toggle(label: string, key: SettingSwitch, settings: Settings): HTMLElement {
  const input = el('input');
  input.type = 'checkbox';
  input.checked = settings[key];
  input.addEventListener('change', () => {
    void (async () => {
      const current = await loadSettings();
      await writeKey(local, KEYS.settings, { ...current, [key]: input.checked });
      setTimeout(() => void render(), 300);
    })();
  });
  return el('label', { className: 'toggle' }, input, document.createTextNode(label));
}

/** "Let this page control Wtv": the page API, `window.wtv`, for every page on the host. */
function apiRow(host: string, pattern: string, sites: readonly string[]): HTMLElement {
  const on = sites.includes(host);
  const input = el('input');
  input.type = 'checkbox';
  input.checked = on;
  input.addEventListener('change', () => {
    const want = input.checked;
    // Ask for the site straight from the click: Chrome wants the user's gesture. Granted
    // already: no prompt.
    const access = want ? browser.permissions.request({ origins: [pattern] }).catch(() => false) : Promise.resolve(true);
    void access
      .then(async (ok) => {
        if (!ok) {
          input.checked = false;
          return;
        }
        const current = parseApiSites(await readKey<unknown>(local, KEYS.apiSites, []));
        await writeKey(local, KEYS.apiSites, withApiSite(current, host, want));
        setTimeout(() => void render(), 300);
      })
      .catch((err: unknown) => console.error('[wtv] popup: page API toggle failed:', err));
  });
  return row(
    'Page API',
    el('label', { className: 'toggle' }, input, document.createTextNode('Let this page control Wtv')),
    note(
      on
        ? 'Pages here have window.wtv: play a playlist in its own window, pause, next, close…'
        : 'Gives pages here window.wtv, to play playlists in a window of their own and control them.',
    ),
  );
}

/** "Show pictures while paused", and how long each stays (empty: as the pictures say). */
function pausePicturesRow(settings: Settings): HTMLElement {
  const input = el('input', { className: 'seconds' });
  input.type = 'number';
  input.min = '1';
  input.max = String(MAX_PICTURE_SECONDS);
  input.step = '1';
  input.placeholder = 'auto';
  input.value = settings.pausePictureSeconds ? String(settings.pausePictureSeconds) : '';
  input.disabled = !settings.pausePictures;
  input.title = 'How long each picture stays while paused. Empty: as the picture says (its file name), else 5 s.';
  input.setAttribute('aria-label', 'Seconds each picture shows while paused');
  input.addEventListener('change', () => {
    void (async () => {
      const seconds = pictureSeconds(input.value);
      input.value = seconds ? String(seconds) : '';
      const current = await loadSettings();
      await writeKey(local, KEYS.settings, { ...current, pausePictureSeconds: seconds });
    })();
  });
  const each = el('label', { className: 'each' }, document.createTextNode('each'), input, document.createTextNode('s'));
  return el('div', { className: 'toggle-line' }, toggle('Show pictures while paused', 'pausePictures', settings), each);
}

/** Dev builds: the 📸 Snapshot button on this site or not (the page picks it up at once). */
async function snapshotToggle(host: string): Promise<HTMLElement> {
  const read = async () => parseSnapshotHosts(await readKey<unknown>(local, SNAPSHOT_HOSTS_KEY, []));
  const input = el('input');
  input.type = 'checkbox';
  input.checked = (await read()).includes(host);
  input.addEventListener('change', () => {
    void (async () => {
      const rest = (await read()).filter((h) => h !== host);
      await writeKey(local, SNAPSHOT_HOSTS_KEY, input.checked ? [...rest, host] : rest);
    })();
  });
  return el('label', { className: 'toggle' }, input, document.createTextNode('📸 Snapshot button on this site'));
}

async function viewState(tabId: number): Promise<ViewState | null> {
  try {
    return ((await browser.runtime.sendMessage({ type: VIEW_STATE, tabId })) as ViewState | null) ?? null;
  } catch {
    return null;
  }
}

async function viewCommand(tabId: number, op: ViewOp): Promise<void> {
  await browser.runtime.sendMessage({ type: VIEW_COMMAND, op, tabId });
}

const COMMAND_LABELS: Record<string, string> = {
  'play-pause': 'play/pause',
  maximize: 'maximize',
  'tv-mode': 'TV mode',
  mute: 'mute',
  next: 'next',
  previous: 'previous',
};

/** "⌥⇧P play/pause · …" for the commands that have a key bound. */
async function shortcutSummary(): Promise<string> {
  const commands = await browser.commands.getAll().catch(() => []);
  return commands
    .filter((c) => c.shortcut && c.name && COMMAND_LABELS[c.name])
    .map((c) => `${c.shortcut} ${COMMAND_LABELS[c.name!]}`)
    .join(' · ');
}

function viewRow(tabId: number, state: ViewState, shortcuts: string): HTMLElement {
  const actions = el('div', { className: 'actions' });
  const add = (text: string, op: ViewOp, enabled: boolean, closeAfter: boolean, primary = false) => {
    const b = el('button', { text, className: primary ? 'primary' : '' });
    b.type = 'button';
    b.disabled = !enabled;
    b.addEventListener('click', () => {
      b.disabled = true;
      viewCommand(tabId, op)
        .catch((err: unknown) => console.error('[wtv] view command failed:', err))
        .finally(() => (closeAfter ? window.close() : void render()));
    });
    actions.append(b);
  };
  add(state.maximized ? 'Restore' : 'Maximize', 'toggle-maximize', state.maximized || state.canMaximize, !state.maximized);
  add(state.tv ? 'Exit TV mode' : 'TV mode', 'toggle-tv', state.tv || state.canMaximize, !state.tv, !state.tv);

  const keys = el('button', { text: 'Shortcuts…' });
  keys.type = 'button';
  keys.addEventListener('click', () => {
    void browser.tabs.create({ url: 'chrome://extensions/shortcuts' }).then(() => window.close());
  });
  actions.append(keys);

  const notes: Node[] = [];
  if (!state.canMaximize && !state.maximized) notes.push(note('No video on screen to maximize.'));
  notes.push(note(shortcuts ? `${shortcuts} · Esc restores` : 'Esc restores. Set keyboard shortcuts with Shortcuts….'));
  return row('View', actions, ...notes);
}

const LAST_PLAYLIST = 'wtv.popup.lastPlaylist';
const NEW_PLAYLIST = '__new__';

async function runnerState(tabId: number): Promise<RunnerSummary | null> {
  try {
    const r = (await browser.runtime.sendMessage({ type: PL_STATE, tabId })) as RunnerSummary | null;
    return r && typeof r.name === 'string' ? r : null;
  } catch {
    return null;
  }
}

function openPlaylists(id?: string): void {
  const url = browser.runtime.getURL('/playlists.html') + (id ? `?id=${encodeURIComponent(id)}` : '');
  void browser.tabs.create({ url }).then(() => window.close());
}

/** Opens the side panel on `view`. sidePanel.open() must run synchronously inside the click. */
function sidePanelButton(text: string, view: SidePanelView, windowId: number | undefined): HTMLButtonElement {
  const b = el('button', { text });
  b.type = 'button';
  b.disabled = windowId === undefined;
  b.addEventListener('click', () => {
    if (windowId === undefined) return;
    requestSidePanelView(view, windowId);
    browser.sidePanel
      .open({ windowId })
      .then(() => window.close())
      .catch((err: unknown) => console.error('[wtv] could not open side panel:', err));
  });
  return b;
}

/** `id`: the playlist to show there; an opened link (page API) is in none. */
function playlistsButton(id?: string): HTMLButtonElement {
  const b = el('button', { text: 'Playlists…' });
  b.type = 'button';
  b.addEventListener('click', () => openPlaylists(id === OPENED_PLAYLIST_ID ? undefined : id));
  return b;
}

function playlistRow(
  tab: { id: number; url?: string; title?: string; windowId?: number },
  runner: RunnerSummary | null,
  playlists: StoredPlaylist[],
): HTMLElement {
  const nodes: Node[] = [];

  if (runner) {
    const mode = [runner.shuffle && 'shuffled', runner.loop && `looping${runner.lap > 1 ? `, lap ${runner.lap}` : ''}`];
    const modeText = mode.filter(Boolean).join(' · ');
    // One line each: a long title or URL is cut short, never widens the popup.
    const status = `${runner.name} · ${runner.index + 1} / ${runner.total}${modeText ? ` · ${modeText}` : ''}`;
    const now = runner.title ?? runner.url;
    nodes.push(el('div', { text: status, className: 'line' }), el('div', { text: now, className: 'note line' }));
    (nodes.at(-2) as HTMLElement).title = status;
    (nodes.at(-1) as HTMLElement).title = runner.title ? `${runner.title}\n${runner.url}` : runner.url;
    const controls = el('div', { className: 'actions' });
    const step = (text: string, op: StepOp, primary = false) => {
      controls.append(
        button(
          text,
          async () => {
            await browser.runtime.sendMessage({ type: PL_COMMAND, op, tabId: tab.id });
          },
          primary,
        ),
      );
    };
    if (runner.detached) {
      nodes.push(note('You left the playlist in this tab.', 'warn'));
      step('Resume', 'resume', true);
    } else {
      if (runner.index > 0) step('⏮ Previous', 'previous');
      step(runner.loop || runner.index + 1 < runner.total ? 'Next ⏭' : 'Finish', 'next', true);
      if (runner.shuffle && runner.total > 1) step('Reshuffle', 'reshuffle');
    }
    step('Stop', 'stop');
    nodes.push(controls);
  }

  if (isWebUrl(tab.url)) {
    const select = el('select');
    let last: string | null = null;
    try {
      last = localStorage.getItem(LAST_PLAYLIST);
    } catch {
      // Storage blocked; no default.
    }
    for (const p of playlists) {
      const o = el('option', { text: p.name });
      o.value = p.id;
      o.selected = p.id === last;
      select.append(o);
    }
    const fresh = el('option', { text: 'New playlist' });
    fresh.value = NEW_PLAYLIST;
    select.append(fresh);

    const result = note('');
    const add = el('button', { text: 'Add this page' });
    add.type = 'button';
    add.addEventListener('click', () => {
      add.disabled = true;
      const id = select.value === NEW_PLAYLIST ? null : select.value;
      addToPlaylist(local, id, tab.url!, tab.title?.trim() || null)
        .then((p) => {
          try {
            localStorage.setItem(LAST_PLAYLIST, p.id);
          } catch {
            // Fine.
          }
          result.textContent = `Added to “${p.name}”.`;
        })
        .catch((err: unknown) => {
          result.textContent = `Couldn’t add: ${err instanceof Error ? err.message : String(err)}`;
        })
        .finally(() => (add.disabled = false));
    });
    nodes.push(
      el('div', { className: 'actions' }, select, add),
      el('div', { className: 'actions' }, playlistsButton(runner?.playlistId), sidePanelButton('Explore…', 'playlists', tab.windowId)),
      result,
    );
  } else {
    nodes.push(
      el('div', { className: 'actions' }, playlistsButton(runner?.playlistId), sidePanelButton('Explore…', 'playlists', tab.windowId)),
    );
  }
  return row('Playlist', ...nodes);
}

async function frameStatus(tabId: number): Promise<FrameStatus | null> {
  try {
    return (await browser.tabs.sendMessage(tabId, { type: MSG_STATUS }, { frameId: 0 })) as FrameStatus;
  } catch {
    return null; // No agent in this tab.
  }
}

function describeMedia(status: MediaStatus | null, running: boolean, metadata: FrameStatus['metadata']): Node[] {
  if (!status) {
    return [note(running ? 'Wtv isn’t running in this tab yet. Reload the page.' : 'Not active on this page.')];
  }
  const nodes: Node[] = [];
  if (metadata?.title) nodes.push(el('div', { className: 'media-title', text: metadata.title }));
  if (metadata?.creator) nodes.push(note(metadata.creator));
  const p = status.primary;
  if (!p) {
    nodes.push(note(`No media detected yet (${status.candidates} candidates).`));
  } else {
    const what = p.isVideo ? 'Video' : 'Audio';
    const state = p.playing ? 'playing' : 'paused';
    const how = p.source === 'config' ? 'matched site selector' : 'detected by heuristics';
    const length = p.live ? 'live' : p.duration !== null ? `${Math.round(p.duration)}s` : 'unknown length';
    nodes.push(el('div', { text: `${what}, ${state}${p.muted ? ', muted' : ''} · ${length}` }));
    nodes.push(note(`${how}${p.kind === 'bridged' ? ' (via page hook)' : ''}`));
  }
  if (status.configVideoMissing) {
    nodes.push(
      note(
        'This site’s video selectors didn’t match anything. Detection is falling back to heuristics; the selectors may be broken.',
        'warn',
      ),
    );
  }
  for (const e of status.selectorErrors) nodes.push(note(e, 'warn'));
  return nodes;
}

function describeAds(ads: AdStatus | null, tabMuted: boolean, tabId: number, picturesHidden: boolean): Node[] {
  if (!ads) return [note('No ad detection for this site.')];
  const nodes: Node[] = [];
  if (ads.active) {
    nodes.push(el('div', { text: ads.muteAds && tabMuted ? 'Ad playing · tab muted' : 'Ad playing' }));
    if (picturesHidden) {
      nodes.push(
        note('Pictures hidden for this ad.'),
        el(
          'div',
          { className: 'actions' },
          button('Show ad pictures', async () => {
            // Every frame: the ad may be in an embedded player.
            await browser.tabs.sendMessage(tabId, { type: MSG_SHOW_AD_PICTURES }).catch(() => undefined);
          }),
        ),
      );
    }
  } else {
    nodes.push(note('No ad playing.'));
  }
  if (ads.skipClicks > 0) {
    const seeks = ads.skipSeeks > 0 ? `, ${ads.skipSeeks} skipped by jumping to the ad’s end` : '';
    nodes.push(note(`Skip clicked ${ads.skipClicks}× on this page${seeks}.`));
  }
  for (const e of ads.selectorErrors) nodes.push(note(e, 'warn'));
  return nodes;
}

async function render(): Promise<void> {
  const [tab] = await browser.tabs.query({ active: true, currentWindow: true });
  const settings = await loadSettings();
  const pictures = el('button', { text: 'Ad pictures…' });
  pictures.type = 'button';
  pictures.addEventListener('click', () => void browser.runtime.openOptionsPage());
  const settingsRow = row(
    'Settings',
    toggle('Mute ads', 'muteAds', settings),
    toggle('Auto-skip ads', 'autoSkip', settings),
    toggle('Show pictures during ads', 'adOverlay', settings),
    pausePicturesRow(settings),
    toggle('Click the video to play / pause (blocks ad clicks)', 'clickShield', settings),
    toggle('Include private playlists in the page API', 'apiPrivatePlaylists', settings),
    el('div', { className: 'actions' }, pictures, creditsButton()),
  );

  if (!tab?.id || !isWebUrl(tab.url)) {
    // A playlist can be on one of Wtv's own pages (a post's card): its controls still apply.
    const runner = tab?.id ? await runnerState(tab.id) : null;
    app.replaceChildren(
      header('Wtv'),
      ...(runner && tab?.id
        ? [playlistRow({ id: tab.id, url: tab.url, title: tab.title, windowId: tab.windowId }, runner, [])]
        : [
            note('Wtv only runs on web pages.'),
            row('Playlist', el('div', { className: 'actions' }, playlistsButton(), sidePanelButton('Explore…', 'playlists', tab?.windowId))),
          ]),
      settingsRow,
    );
    return;
  }
  const tabId = tab.id;
  const host = new URL(tab.url).hostname;
  const pattern = originPatternForHost(host);

  const [overrides, granted, status, view, shortcuts, runner, playlists, health, apiSites] = await Promise.all([
    loadOverrideStore(local),
    browser.permissions.contains({ origins: [pattern] }),
    frameStatus(tabId),
    viewState(tabId),
    shortcutSummary(),
    runnerState(tabId),
    listPlaylists(local),
    readKey<unknown>(local, KEYS.siteHealth, {}).then((raw): HealthStore => parseHealthStore(raw)),
    readKey<unknown>(local, KEYS.apiSites, []).then(parseApiSites),
  ]);
  const profile = profileForHost(host, BUNDLED_SITES, overrides);

  let support: string;
  if (profile.kind === 'bundled') support = `Built-in support: ${profile.site.config.name}`;
  else if (profile.kind === 'user') support = `Custom site config: ${profile.site.config.name}`;
  else support = granted ? 'Enabled (generic detection)' : 'Not enabled on this site';

  const actions = el('div', { className: 'actions' });
  const notes: Node[] = [];
  // Built in and granted at install: only Chrome's site access settings turn it off. A built-in
  // site with `access: "optional"` is turned on and off here, like any other.
  const required = profile.kind === 'bundled' && profile.site.config.access !== 'optional';

  if (granted) {
    if (!required) {
      actions.append(
        button('Disable on this site', async () => {
          await browser.permissions.remove({ origins: [pattern] });
        }),
      );
      notes.push(note('Disabling takes full effect after the page reloads.'));
    }
  } else {
    if (required) {
      notes.push(note('Site access for Wtv is turned off for this site in Chrome’s extension settings.', 'warn'));
    }
    actions.append(
      // The background injects into open tabs when the grant lands (permissions.onAdded).
      button(
        'Enable on this site',
        async () => {
          await browser.permissions.request({ origins: [pattern] });
        },
        true,
      ),
      button('Just this tab', async () => {
        await injectIntoTab(tabId, false);
        await new Promise((r) => setTimeout(r, 400));
      }),
    );
  }

  const devRow: Node[] = [];
  if (DEV_TOOLS && status) {
    const out = note('');
    const preview = el('button', { text: 'Preview ad overlay' });
    preview.type = 'button';
    preview.addEventListener('click', () => {
      void (async () => {
        const shown = (await browser.tabs.sendMessage(tabId, { type: MSG_PREVIEW_OVERLAY }, { frameId: 0 })) as boolean;
        if (shown) window.close();
        else out.textContent = 'Nothing on screen to cover (no visible primary video).';
      })();
    });
    devRow.push(row('Dev', await snapshotToggle(host), el('div', { className: 'actions' }, preview), out));
  }

  const selectors = sidePanelButton('Fix selectors…', 'selectors', tab.windowId);
  const selectorsRow = status ? [el('div', { className: 'actions' }, selectors)] : [];
  const broken = profile.site ? brokenRoles(health[profile.site.config.id]) : [];
  const healthNotes =
    broken.length > 0
      ? [
          note(
            `${broken.map((r) => ROLE_LABELS[r]).join(', ')}: not found on the last ${FAIL_STREAK}+ videos here. ` +
              'The site may have changed; Fix selectors… can repair it.',
            'warn',
          ),
        ]
      : [];

  app.replaceChildren(
    header(host),
    el('div', { text: support }),
    ...(actions.childElementCount > 0 ? [actions] : []),
    ...notes,
    row('Media', ...describeMedia(status?.media ?? null, granted, status?.metadata ?? null), ...healthNotes, ...selectorsRow),
    ...(status && view ? [viewRow(tabId, view, shortcuts)] : []),
    playlistRow({ id: tabId, url: tab.url, title: tab.title, windowId: tab.windowId }, runner, playlists),
    ...(status ? [row('Ads', ...describeAds(status.ads, Boolean(tab.mutedInfo?.muted), tabId, status.overlay?.adPicturesHidden ?? false))] : []),
    apiRow(host, pattern, apiSites),
    settingsRow,
    ...devRow,
  );
}

void render();
