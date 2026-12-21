/**
 * The sites Wtv is enabled on: the hosts it has access to (bundled, or turned on from the
 * popup) and runs on. Chrome does the matching, so this agrees with where content scripts run.
 *
 * Thumbnail and post API hosts are granted only to fetch from: not sites Wtv is enabled on.
 */
import { browser } from 'wxt/browser';
import { allThumbnailOrigins } from '../media-library/record';
import { originPatternForHost } from '../permissions';
import { ALL_POST_API_HOSTS } from '../posts/adapters';
import { BUNDLED_SITES } from './bundled';

/** Host patterns granted only so the background can fetch from them. */
export function fetchOnlyPatterns(): Set<string> {
  const out = new Set(allThumbnailOrigins(BUNDLED_SITES));
  for (const host of ALL_POST_API_HOSTS) out.add(originPatternForHost(host));
  return out;
}

/** Whether Wtv is enabled on an http(s) URL's host. Anything it can't tell: no. */
export async function isEnabledUrl(url: string): Promise<boolean> {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return false;
  }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') return false;
  const pattern = originPatternForHost(u.hostname);
  if (fetchOnlyPatterns().has(pattern)) return false;
  return browser.permissions.contains({ origins: [pattern] }).catch(() => false);
}
