import { describe, expect, it } from 'vitest';
import { formatUrlList, urlList, urlListFileName } from './url-list';

describe('urlList', () => {
  it('gives url, title (when there is one) and source, nothing else', () => {
    const items = urlList(
      [
        { url: 'https://a.com/1', title: 'One' },
        { url: 'https://a.com/2', title: null },
        { url: 'https://a.com/3', title: null },
      ],
      (url) => (url === 'https://a.com/2' ? 'Known two' : null),
    );
    expect(items).toEqual([
      { url: 'https://a.com/1', title: 'One', source: 'wtv' },
      { url: 'https://a.com/2', title: 'Known two', source: 'wtv' },
      { url: 'https://a.com/3', source: 'wtv' },
    ]);
    expect(Object.keys(items[0]!)).toEqual(['url', 'title', 'source']);
    expect(JSON.parse(formatUrlList(items))).toEqual(items);
  });

  it('lists a video once and leaves out skipped ones', () => {
    const items = urlList(
      [
        { url: 'https://www.youtube.com/watch?v=a', title: 'First' },
        { url: 'https://m.youtube.com/watch?v=a', title: 'Clip of it' },
        { url: 'https://b.com/x', title: 'Pruned' },
      ],
      undefined,
      (url) => url === 'https://b.com/x',
    );
    expect(items.map((i) => i.title)).toEqual(['First']);
  });

  it('names the file after the playlist', () => {
    expect(urlListFileName('Jazz / Fusion — Café!')).toBe('wtv-jazz-fusion-cafe.json');
    expect(urlListFileName('  ')).toBe('wtv-playlist.json');
  });
});
