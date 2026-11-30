/**
 * A playlist as a plain list of links (Export JSON on the playlists page), for apps that
 * sort URLs into lists of their own: `[{ "url", "title", "source": "wtv" }]`, nothing else
 * of the playlist (options, ads, comments). Pure.
 */
import { pruneKey } from './prune';

export interface UrlListItem {
  url: string;
  /** Only when there is one. */
  title?: string;
  source: 'wtv';
}

/**
 * One item per video or page, in playlist order (the first of repeats: clips of one video
 * are one link). `title`: the entry's own, else what Wtv knows (the media library); `skip`:
 * left out (pruned entries).
 */
export function urlList(
  entries: readonly { url: string; title: string | null }[],
  knownTitle: (url: string) => string | null = () => null,
  skip: (url: string) => boolean = () => false,
): UrlListItem[] {
  const seen = new Set<string>();
  const out: UrlListItem[] = [];
  for (const e of entries) {
    const key = pruneKey(e.url) || e.url;
    if (seen.has(key) || skip(e.url)) continue;
    seen.add(key);
    const title = (e.title ?? knownTitle(e.url))?.trim();
    out.push(title ? { url: e.url, title, source: 'wtv' } : { url: e.url, source: 'wtv' });
  }
  return out;
}

export function formatUrlList(items: readonly UrlListItem[]): string {
  return `${JSON.stringify(items, null, 2)}\n`;
}

/** "wtv-jazz-fusion.json". */
export function urlListFileName(name: string): string {
  const slug = name
    .normalize('NFKD')
    .replace(/\p{M}+/gu, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60);
  return `wtv-${slug || 'playlist'}.json`;
}
