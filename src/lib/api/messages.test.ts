import { describe, expect, it } from 'vitest';
import { API_CALL, API_EVENT, DEFAULT_PLAY_OPTIONS, MAX_ADD_URLS, parseAddArgs, parseApiCall, parseApiEvent, parseAssignOptions, parseOpenOptions, parseOpenUrl, parsePlayOptions, parseSkipSeconds, parseSwitch, parseVolumeArg, parseWindowBounds, steppedVolume } from './messages';

describe('page API messages', () => {
  it('reads calls and events', () => {
    expect(parseApiCall({ type: API_CALL, method: 'next', args: [] })).toEqual({ type: API_CALL, method: 'next', args: [] });
    expect(parseApiCall({ type: API_CALL, method: 'nope', args: [] })).toBeNull();
    expect(parseApiCall({ type: API_CALL, method: 'next' })).toBeNull();
    expect(parseApiEvent({ type: API_EVENT, name: 'state', detail: null })).toEqual({ type: API_EVENT, name: 'state', detail: null });
    expect(parseApiEvent({ type: API_EVENT, name: 'x' })).toBeNull();
  });
});

describe('play options', () => {
  it('defaults to a focused popup with the playlist’s own shuffle / loop', () => {
    expect(parsePlayOptions(undefined)).toEqual(DEFAULT_PLAY_OPTIONS);
    expect(parsePlayOptions({})).toEqual(DEFAULT_PLAY_OPTIONS);
    expect(DEFAULT_PLAY_OPTIONS).toMatchObject({ window: 'popup', focused: true, shuffle: null, loop: null, tv: false, maximize: null, index: null });
  });

  it('takes every option', () => {
    expect(
      parsePlayOptions({ index: 2, shuffle: true, loop: false, tv: true, maximize: false, window: 'tab', width: 800.4, height: 450, left: -10, top: 20, focused: false }),
    ).toEqual({ index: 2, shuffle: true, loop: false, tv: true, maximize: false, window: 'tab', bounds: { width: 800, height: 450, left: -10, top: 20 }, focused: false });
  });

  it('says what’s wrong', () => {
    expect(parsePlayOptions('x')).toBe('options must be an object');
    expect(parsePlayOptions({ shufle: true })).toBe('unknown option: shufle');
    expect(parsePlayOptions({ shuffle: 'yes' })).toBe('shuffle must be true or false');
    expect(parsePlayOptions({ maximize: 'yes' })).toBe('maximize must be true or false');
    expect(parsePlayOptions({ index: 1.5 })).toMatch(/^index/);
    expect(parsePlayOptions({ index: -1 })).toMatch(/^index/);
    expect(parsePlayOptions({ window: 'fullscreen' })).toMatch(/^window/);
    expect(parsePlayOptions({ width: 50 })).toMatch(/^width/);
    expect(parsePlayOptions({ left: Number.NaN })).toMatch(/^left/);
  });

  it('does not share the default bounds object', () => {
    const a = parsePlayOptions({ width: 900 });
    expect(typeof a).toBe('object');
    expect(DEFAULT_PLAY_OPTIONS.bounds).toEqual({});
  });
});

describe('open()', () => {
  it('takes a web address, as the browser reads it', () => {
    expect(parseOpenUrl(' https://www.youtube.com/watch?v=abc ')).toBe('https://www.youtube.com/watch?v=abc');
    expect(parseOpenUrl('HTTPS://WWW.YouTube.com/watch?v=abc#t=5')).toBe('https://www.youtube.com/watch?v=abc#t=5');
    expect(parseOpenUrl('http://localhost:5173/v')).toBe('http://localhost:5173/v');
  });

  it('refuses anything that isn’t a plain http(s) address', () => {
    for (const bad of [
      undefined,
      null,
      7,
      ['https://www.youtube.com/'],
      { toString: () => 'https://www.youtube.com/' },
      '',
      'www.youtube.com/watch?v=abc',
      '//www.youtube.com/',
      'javascript:alert(1)//https://www.youtube.com/',
      'java\nscript:alert(1)',
      'data:text/html,https://www.youtube.com/',
      'file:///etc/passwd',
      'chrome://settings',
      'blob:https://www.youtube.com/x',
      'view-source:https://www.youtube.com/',
      'https://www.youtube.com@evil.com/',
      'https://user:pass@www.youtube.com/',
      'https://www.youtube.com./watch?v=abc',
      'https://*.youtube.com/',
      'https://*/',
      'https://www.youtube.com/ https://evil.com/',
      'https://www.you\ttube.com/',
    ]) {
      expect(parseOpenUrl(bad), String(bad)).toBeNull();
    }
  });

  it('shows the host that would really open, for the enabled check', () => {
    const host = (url: string) => new URL(parseOpenUrl(url)!).hostname;
    expect(host('https://evil.com\\.youtube.com/')).toBe('evil.com');
    expect(host('https://evil.com/https://www.youtube.com/')).toBe('evil.com');
    expect(host('https://evil.com?www.youtube.com')).toBe('evil.com');
    expect(host('https://evil.com#@www.youtube.com/')).toBe('evil.com');
    expect(host('https://www.youtube.com.evil.com/')).toBe('www.youtube.com.evil.com');
    // A Cyrillic о.
    expect(host('https://www.y\u043eutube.com/')).toMatch(/^www\.xn--/);
  });

  it('takes play()’s options, less what only a list has', () => {
    expect(parseOpenOptions(undefined)).toEqual(DEFAULT_PLAY_OPTIONS);
    expect(parseOpenOptions({ loop: true, window: 'tab' })).toMatchObject({ loop: true, window: 'tab' });
    expect(parseOpenOptions({ index: 1 })).toBe('unknown option: index');
    expect(parseOpenOptions({ shuffle: true, x: 1 })).toBe('unknown options: shuffle, x');
  });
});

describe('window bounds and switches', () => {
  it('keeps only sane remembered bounds', () => {
    expect(parseWindowBounds({ width: 900, height: 10, left: 5, top: 'x' })).toEqual({ width: 900, left: 5 });
    expect(parseWindowBounds(null)).toEqual({});
  });

  it('reads tv(on) / mute(on)', () => {
    expect(parseSwitch(undefined, 'tv')).toBe(true);
    expect(parseSwitch(false, 'tv')).toBe(false);
    expect(parseSwitch('off', 'tv')).toBe('tv() takes true or false');
  });

  it('reads assign()’s options', () => {
    expect(parseAssignOptions(undefined)).toEqual({ url: null });
    expect(parseAssignOptions({ url: ' https://a.com/v?x=1 ' })).toEqual({ url: 'https://a.com/v?x=1' });
    expect(parseAssignOptions({ url: 'a.com/v' })).toBe('url must be an http(s) address');
    expect(parseAssignOptions({ url: 'https://a.com/v | t=5' })).toBe('url must be an http(s) address');
    expect(parseAssignOptions({ url: 'https://a.com/v', index: 2 })).toBe('unknown option: index');
    expect(parseAssignOptions('https://a.com/v')).toBe('options must be an object');
  });

  it('reads add()’s playlist and URLs', () => {
    expect(parseAddArgs(' Jazz ', 'https://a.com/v')).toEqual({ playlist: 'Jazz', urls: ['https://a.com/v'] });
    expect(parseAddArgs('Jazz', [' https://a.com/1', 'http://b.com/2?x=1'])).toEqual({
      playlist: 'Jazz',
      urls: ['https://a.com/1', 'http://b.com/2?x=1'],
    });
    expect(parseAddArgs('', 'https://a.com/v')).toBe('add(playlist, urls): playlist is a name or id');
    expect(parseAddArgs(7, 'https://a.com/v')).toBe('add(playlist, urls): playlist is a name or id');
    expect(parseAddArgs('x'.repeat(81), 'https://a.com/v')).toMatch(/at most 80 characters/);
    expect(parseAddArgs('Jazz', [])).toBe('add(playlist, urls): urls is a URL or a list of them');
    expect(parseAddArgs('Jazz', undefined)).toBe('add(playlist, urls): urls is a URL or a list of them');
    expect(parseAddArgs('Jazz', 'a.com/v')).toBe('add(playlist, urls): url ("a.com/v") isn’t an http(s) address');
    expect(parseAddArgs('Jazz', ['https://a.com/1', 'https://a.com/2 | t=5'])).toBe(
      'add(playlist, urls): urls[1] ("https://a.com/2 | t=5") isn’t an http(s) address',
    );
    expect(parseAddArgs('Jazz', ['https://a.com/1', null])).toBe('add(playlist, urls): urls[1] (null) isn’t an http(s) address');
    expect(parseAddArgs('Jazz', Array(MAX_ADD_URLS + 1).fill('https://a.com/v'))).toMatch(/at most 500 URLs/);
  });

  it('reads jump(seconds) / rewind(seconds)', () => {
    expect(parseSkipSeconds(undefined, 'jump')).toBe(30);
    expect(parseSkipSeconds(10, 'jump')).toBe(10);
    expect(parseSkipSeconds(2.5, 'rewind')).toBe(2.5);
    for (const bad of [0, -5, 3601, Number.NaN, '10', null]) {
      expect(parseSkipSeconds(bad, 'rewind')).toMatch(/^rewind\(seconds\): seconds must be/);
    }
  });

  it('reads volume(percent)', () => {
    expect(parseVolumeArg(undefined)).toEqual({ kind: 'read' });
    expect(parseVolumeArg(60)).toEqual({ kind: 'set', level: 0.6 });
    expect(parseVolumeArg(0)).toEqual({ kind: 'set', level: 0 });
    expect(parseVolumeArg(100)).toEqual({ kind: 'set', level: 1 });
    expect(parseVolumeArg(33.3)).toEqual({ kind: 'set', level: 0.33 });
    expect(parseVolumeArg('60%')).toEqual({ kind: 'set', level: 0.6 });
    expect(parseVolumeArg(' 45 ')).toEqual({ kind: 'set', level: 0.45 });
    expect(parseVolumeArg('+10')).toEqual({ kind: 'step', by: 0.1 });
    expect(parseVolumeArg('-25%')).toEqual({ kind: 'step', by: -0.25 });
    expect(parseVolumeArg(0.6)).toMatch(/under 1%; for 60%, pass 60$/);
    for (const bad of [-1, 101, Number.NaN, '101', '+0', 'loud', '6 0', null, true, [60]]) {
      expect(parseVolumeArg(bad)).toMatch(/^volume\(percent\): percent is 0 to 100/);
    }
    expect(steppedVolume(0.55, 0.1)).toBe(0.65);
    expect(steppedVolume(0.95, 0.1)).toBe(1);
    expect(steppedVolume(0.05, -0.1)).toBe(0);
  });
});
