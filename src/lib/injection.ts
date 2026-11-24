/**
 * Content-script registration. Scripts are registered at runtime for exactly the origins
 * Wtv holds host permission for: bundled sites (required host_permissions) plus any site
 * the user enabled (optional_host_permissions). Re-run whenever permissions change.
 *
 * Thumbnail hosts (`thumbnailHosts` in site configs, e.g. i.ytimg.com) and post API
 * hosts (`apiHosts` in posts/adapters.ts, e.g. publish.x.com) are granted only so the
 * background can fetch from them: they never get content scripts. (A post site that is
 * also a site people watch, like www.reddit.com, keeps them.)
 *
 * API sites (api/sites.ts) that Wtv has access to also get the page API, `window.wtv`: a
 * MAIN-world script and its relay, top frame only.
 */
import { browser } from 'wxt/browser';
import { allThumbnailOrigins } from './media-library/record';
import { originPatternForHost, webMatchPatterns } from './permissions';
import { ALL_POST_API_HOSTS } from './posts/adapters';
import { BUNDLED_SITES } from './sites/bundled';
import { KEYS } from './storage';
import { apiSitePatterns, parseApiSites } from './api/sites';

/** The http(s) patterns that get content scripts. */
export function contentScriptPatterns(origins: readonly string[]): string[] {
  const fetchOnly = allThumbnailOrigins(BUNDLED_SITES);
  for (const host of ALL_POST_API_HOSTS) fetchOnly.add(originPatternForHost(host));
  return webMatchPatterns(origins).filter((o) => !fetchOnly.has(o));
}

/** Must match WXT's generated PublicPath type (.wxt/types/paths.d.ts, refreshed by `wxt prepare`). */
export const SCRIPT_FILES = {
  hook: '/content-scripts/media-hook.js',
  agent: '/content-scripts/media.js',
  apiPage: '/content-scripts/api-page.js',
  apiRelay: '/content-scripts/api-relay.js',
} as const;

export const SCRIPT_IDS = {
  hook: 'wtv-media-hook',
  agent: 'wtv-media',
  apiPage: 'wtv-api-page',
  apiRelay: 'wtv-api-relay',
} as const;

type Registration = Parameters<typeof browser.scripting.registerContentScripts>[0][number];

/** The API sites Wtv has host access to: only those get `window.wtv`. */
export async function grantedApiPatterns(): Promise<string[]> {
  const sites = parseApiSites((await browser.storage.local.get(KEYS.apiSites))[KEYS.apiSites]);
  const patterns = apiSitePatterns(sites);
  const granted = await Promise.all(
    patterns.map((p) => browser.permissions.contains({ origins: [p] }).catch(() => false)),
  );
  return patterns.filter((_, i) => granted[i]);
}

/** Returns the match patterns now registered: the media scripts', and the page API's. */
export async function syncContentScripts(): Promise<{ media: string[]; api: string[] }> {
  const { origins = [] } = await browser.permissions.getAll();
  const matches = contentScriptPatterns(origins);
  const api = await grantedApiPatterns();

  const ids: string[] = Object.values(SCRIPT_IDS);
  const existing = await browser.scripting.getRegisteredContentScripts({ ids });
  if (existing.length > 0) {
    await browser.scripting.unregisterContentScripts({ ids: existing.map((s) => s.id) });
  }

  const scripts: Registration[] = [];
  if (matches.length > 0) {
    scripts.push(
      {
        id: SCRIPT_IDS.hook,
        js: [SCRIPT_FILES.hook],
        matches,
        runAt: 'document_start',
        allFrames: true,
        world: 'MAIN',
        persistAcrossSessions: true,
      },
      {
        id: SCRIPT_IDS.agent,
        js: [SCRIPT_FILES.agent],
        matches,
        runAt: 'document_start',
        allFrames: true,
        persistAcrossSessions: true,
      },
    );
  }
  if (api.length > 0) {
    // Top frame only: the page that calls wtv.play() is the one its window answers to.
    scripts.push(
      {
        id: SCRIPT_IDS.apiPage,
        js: [SCRIPT_FILES.apiPage],
        matches: api,
        runAt: 'document_start',
        world: 'MAIN',
        persistAcrossSessions: true,
      },
      {
        id: SCRIPT_IDS.apiRelay,
        js: [SCRIPT_FILES.apiRelay],
        matches: api,
        runAt: 'document_start',
        persistAcrossSessions: true,
      },
    );
  }
  if (scripts.length > 0) await browser.scripting.registerContentScripts(scripts);
  return { media: matches, api };
}

/** Give already-open pages on these patterns `window.wtv` (registration only affects new loads). */
export async function injectApiIntoTabs(patterns: readonly string[]): Promise<void> {
  if (patterns.length === 0) return;
  const tabs = await browser.tabs.query({ url: [...patterns] });
  await Promise.all(
    tabs.map(async (tab) => {
      if (tab.id === undefined) return;
      try {
        await browser.scripting.executeScript({
          target: { tabId: tab.id },
          files: [SCRIPT_FILES.apiPage],
          world: 'MAIN',
          injectImmediately: true,
        });
        await browser.scripting.executeScript({ target: { tabId: tab.id }, files: [SCRIPT_FILES.apiRelay] });
      } catch (err) {
        console.warn(`[wtv] could not add the page API to tab ${tab.id}:`, err);
      }
    }),
  );
}

/**
 * Inject into an already-open tab (registration only affects future page loads).
 * The hook goes in first so it can catch play() calls the agent's scan would miss.
 * `allFrames: false` for activeTab use, which only grants the top frame.
 */
export async function injectIntoTab(tabId: number, allFrames: boolean): Promise<void> {
  await browser.scripting.executeScript({
    target: { tabId, allFrames },
    files: [SCRIPT_FILES.hook],
    world: 'MAIN',
    injectImmediately: true,
  });
  await browser.scripting.executeScript({
    target: { tabId, allFrames },
    files: [SCRIPT_FILES.agent],
  });
}

/** Inject into every open tab matching the given patterns (after a permission grant). */
export async function injectIntoMatchingTabs(patterns: readonly string[]): Promise<void> {
  const web = contentScriptPatterns(patterns);
  if (web.length === 0) return;
  const tabs = await browser.tabs.query({ url: web });
  await Promise.all(
    tabs.map(async (tab) => {
      if (tab.id === undefined) return;
      try {
        await injectIntoTab(tab.id, true);
      } catch (err) {
        console.warn(`[wtv] could not inject into tab ${tab.id}:`, err);
      }
    }),
  );
}
