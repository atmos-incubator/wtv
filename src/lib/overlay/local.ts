/**
 * Local pages: localhost and bare IP addresses (dev servers, LAN devices, the `window.wtv`
 * remote pages). The overlay never renders on them. Pure.
 */

const IPV4_RE = /^(?:(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)\.){3}(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)$/;

/** `localhost`, `*.localhost`, an IPv4 address, or an IPv6 one (bracketed, as `URL.hostname` gives it). */
export function isLocalHost(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/\.$/, '');
  if (host === 'localhost' || host.endsWith('.localhost')) return true;
  if (IPV4_RE.test(host)) return true;
  return host.startsWith('[') && host.endsWith(']') && host.includes(':');
}

function hostOf(url: string): string | null {
  try {
    return new URL(url).hostname;
  } catch {
    return null;
  }
}

/**
 * Whether this frame is on a local page: its own host is local, or (where the browser says,
 * via `ancestorOrigins`) the tab's top-level page is, e.g. a video embedded in a localhost page.
 */
export function isLocalPage(loc: Pick<Location, 'hostname'> & { ancestorOrigins?: DOMStringList }): boolean {
  if (isLocalHost(loc.hostname)) return true;
  const ancestors = loc.ancestorOrigins;
  if (!ancestors || ancestors.length === 0) return false;
  const top = hostOf(ancestors[ancestors.length - 1] ?? '');
  return top !== null && isLocalHost(top);
}
