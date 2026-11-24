import { describe, expect, it } from 'vitest';
import { apiHostOf, apiSitePatterns, isApiSiteUrl, parseApiSites, withApiSite } from './sites';

describe('API sites', () => {
  it('keeps valid hosts, lowercase, sorted, once', () => {
    expect(parseApiSites(['B.example.com', 'a.example', 'b.example.com', 'bad host', 3, '[::1]'])).toEqual([
      '[::1]',
      'a.example',
      'b.example.com',
    ]);
    expect(parseApiSites('x')).toEqual([]);
  });

  it('reads the host of web pages only', () => {
    expect(apiHostOf('http://localhost:5173/app')).toBe('localhost');
    expect(apiHostOf('https://My.App.dev/x')).toBe('my.app.dev');
    expect(apiHostOf('file:///tmp/x.html')).toBeNull();
    expect(apiHostOf('chrome://extensions')).toBeNull();
    expect(apiHostOf(undefined)).toBeNull();
  });

  it('matches a page to the list by host, any port', () => {
    expect(isApiSiteUrl('http://localhost:3000/', ['localhost'])).toBe(true);
    expect(isApiSiteUrl('https://other.dev/', ['localhost'])).toBe(false);
  });

  it('adds and removes', () => {
    expect(withApiSite(['a.dev'], 'b.dev', true)).toEqual(['a.dev', 'b.dev']);
    expect(withApiSite(['a.dev', 'b.dev'], 'a.dev', false)).toEqual(['b.dev']);
    expect(withApiSite(['a.dev'], 'a.dev', true)).toEqual(['a.dev']);
  });

  it('makes all-port match patterns', () => {
    expect(apiSitePatterns(['localhost'])).toEqual(['*://localhost/*']);
  });
});
