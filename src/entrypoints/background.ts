import { browser } from 'wxt/browser';
import { startActionMenu } from '../lib/action-menu';
import { startAdController } from '../lib/ads/controller';
import { browserAreas } from '../lib/browser-storage';
import { reopenNotedPages } from '../lib/dev/reload';
import { startDevScreenshots } from '../lib/dev/screenshot';
import { DEV_TOOLS, LAN_BUILD } from '../lib/env';
import { grantedApiPatterns, injectApiIntoTabs, injectIntoMatchingTabs, syncContentScripts } from '../lib/injection';
import { startApiController } from '../lib/api/controller';
import { apiSitePatterns, parseApiSites } from '../lib/api/sites';
import { KEYS } from '../lib/storage';
import { startLanUpdates } from '../lib/lan/updates';
import { runMigrations, type InstallDetails } from '../lib/migrate';
import { BUNDLED_SITES } from '../lib/sites/bundled';
import { pruneStoredOverrides } from '../lib/sites/override-store';
import { startBadges } from '../lib/badge';
import { resetSiteHealth, startHealthController } from '../lib/health/controller';
import { startPlaylistMenus, rebuildPlaylistMenus } from '../lib/playlist/menus';
import { startPlaylistRunner } from '../lib/playlist/runner';
import { startViewController } from '../lib/view/controller';

async function handleInstalled(details: InstallDetails): Promise<void> {
  const areas = browserAreas();
  const report = await runMigrations(areas, details);
  console.info('[wtv] storage migration:', report);

  // Bundled selectors may have changed: earlier "may be broken" verdicts don't apply.
  await resetSiteHealth();

  const removed = await pruneStoredOverrides(areas.local, BUNDLED_SITES);
  if (removed.length > 0) console.info('[wtv] superseded selector overrides removed:', removed);
}

/** Serialize registration updates so overlapping permission events can't race. */
let syncChain: Promise<unknown> = Promise.resolve();
function queueSync(): Promise<unknown> {
  syncChain = syncChain
    .then(syncContentScripts)
    .then(({ media, api }) => console.info('[wtv] content scripts registered for:', media, 'page API for:', api))
    .catch((err: unknown) => console.error('[wtv] content script registration failed:', err));
  return syncChain;
}

export default defineBackground(() => {
  // Listeners must be registered synchronously at startup (MV3 service worker).
  browser.runtime.onInstalled.addListener((details) => {
    handleInstalled(details).catch((err: unknown) => {
      console.error('[wtv] onInstalled handling failed:', err);
    });
    void queueSync();
    rebuildPlaylistMenus();
  });

  browser.runtime.onStartup.addListener(() => {
    void queueSync();
    rebuildPlaylistMenus();
  });

  browser.permissions.onAdded.addListener((permissions) => {
    const origins = permissions.origins ?? [];
    void queueSync()
      .then(() => injectIntoMatchingTabs(origins))
      .then(grantedApiPatterns)
      .then((api) => injectApiIntoTabs(api.filter((p) => origins.includes(p))))
      .catch((err: unknown) => console.error('[wtv] injecting after a grant failed:', err));
  });

  // An API site added or removed (the popup's "Let this page control Wtv").
  browser.storage.onChanged.addListener((changes, area) => {
    const change = changes[KEYS.apiSites];
    if (area !== 'local' || !change) return;
    const before = parseApiSites(change.oldValue);
    const added = apiSitePatterns(parseApiSites(change.newValue).filter((h) => !before.includes(h)));
    void queueSync()
      .then(grantedApiPatterns)
      .then((api) => injectApiIntoTabs(added.filter((p) => api.includes(p))))
      .catch((err: unknown) => console.error('[wtv] adding the page API to open tabs failed:', err));
  });

  browser.permissions.onRemoved.addListener(() => {
    void queueSync();
  });

  startBadges();
  startAdController();
  startHealthController();
  startViewController();
  startPlaylistRunner();
  startApiController();
  startPlaylistMenus();
  startActionMenu();
  if (DEV_TOOLS) {
    startDevScreenshots();
    // After Reload Wtv on the playlists page: its pages back where they were.
    reopenNotedPages().catch((err: unknown) => console.error('[wtv] reopening pages failed:', err));
  }
  // Second computer: reload when a newer synced build lands on disk.
  if (LAN_BUILD) startLanUpdates();
});
