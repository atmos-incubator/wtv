/**
 * API sites: the hosts whose pages get `window.wtv` (KEYS.apiSites, local). Turned on from
 * the popup ("Let this page control Wtv"), listed on the options page. A host also needs
 * Wtv's host access to get the scripts (injection.ts); a pattern covers every port, so
 * `localhost` is any local dev server. Pure.
 */
import { originPatternForHost } from '../permissions';

const HOST_RE = /^(?:[a-z0-9-]+(?:\.[a-z0-9-]+)*|\[[0-9a-f:.]+\])$/;
const MAX_SITES = 200;

export function isApiHost(v: unknown): v is string {
  return typeof v === 'string' && v.length <= 253 && HOST_RE.test(v);
}

/** Stored list → valid hosts, lowercase, sorted, no duplicates. */
export function parseApiSites(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const hosts = raw.filter((h): h is string => typeof h === 'string').map((h) => h.toLowerCase());
  return [...new Set(hosts.filter(isApiHost))].sort().slice(0, MAX_SITES);
}

/** The host of an http(s) URL, or null. */
export function apiHostOf(url: string | undefined): string | null {
  if (!url) return null;
  try {
    const u = new URL(url);
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;
    const host = u.hostname.toLowerCase();
    return isApiHost(host) ? host : null;
  } catch {
    return null;
  }
}

export function isApiSiteUrl(url: string | undefined, sites: readonly string[]): boolean {
  const host = apiHostOf(url);
  return host !== null && sites.includes(host);
}

export function withApiSite(sites: readonly string[], host: string, on: boolean): string[] {
  const rest = sites.filter((h) => h !== host);
  return parseApiSites(on ? [...rest, host] : rest);
}

export function apiSitePatterns(sites: readonly string[]): string[] {
  return sites.map(originPatternForHost);
}
