import { beforeEach, describe, expect, it, vi } from 'vitest';

const contains = vi.hoisted(() => vi.fn<(p: { origins: string[] }) => Promise<boolean>>());
vi.mock('wxt/browser', () => ({ browser: { permissions: { contains } } }));

import { fetchOnlyPatterns, isEnabledUrl } from './enabled';

describe('isEnabledUrl', () => {
  beforeEach(() => {
    contains.mockReset();
    contains.mockImplementation(async ({ origins }) => origins.every((o) => o === '*://www.youtube.com/*'));
  });

  it('asks Chrome about exactly the URL’s host', async () => {
    expect(await isEnabledUrl('https://www.youtube.com/watch?v=abc')).toBe(true);
    expect(contains).toHaveBeenCalledWith({ origins: ['*://www.youtube.com/*'] });
    expect(await isEnabledUrl('https://www.youtube.com.evil.com/')).toBe(false);
    expect(await isEnabledUrl('https://evil.com/?u=https://www.youtube.com/')).toBe(false);
  });

  it('is never true for anything but a web page', async () => {
    contains.mockResolvedValue(true);
    for (const url of ['javascript:alert(1)', 'data:text/html,x', 'file:///x', 'chrome://settings', 'nope']) {
      expect(await isEnabledUrl(url)).toBe(false);
    }
    expect(contains).not.toHaveBeenCalled();
  });

  it('leaves out hosts granted only to fetch from', async () => {
    contains.mockResolvedValue(true);
    const hosts = [...fetchOnlyPatterns()].filter((p) => !p.includes('://*.'));
    expect(hosts).toContain('*://publish.x.com/*');
    for (const p of hosts) expect(await isEnabledUrl(p.replace('*://', 'https://').replace('*', 'x'))).toBe(false);
  });

  it('is false when Chrome can’t say', async () => {
    contains.mockRejectedValue(new Error('invalid pattern'));
    expect(await isEnabledUrl('https://www.youtube.com/')).toBe(false);
  });
});
