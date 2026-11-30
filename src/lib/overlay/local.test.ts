import { describe, expect, it } from 'vitest';
import { isLocalHost, isLocalPage } from './local';

const origins = (...list: string[]) =>
  ({ ...list, length: list.length, item: (i: number) => list[i] ?? null, contains: (s: string) => list.includes(s) }) as unknown as DOMStringList;

describe('isLocalHost', () => {
  it('matches localhost and its subdomains', () => {
    expect(isLocalHost('localhost')).toBe(true);
    expect(isLocalHost('LOCALHOST')).toBe(true);
    expect(isLocalHost('localhost.')).toBe(true);
    expect(isLocalHost('app.localhost')).toBe(true);
  });

  it('matches IPv4 and IPv6 addresses', () => {
    expect(isLocalHost('127.0.0.1')).toBe(true);
    expect(isLocalHost('192.168.1.20')).toBe(true);
    expect(isLocalHost('0.0.0.0')).toBe(true);
    expect(isLocalHost('[::1]')).toBe(true);
    expect(isLocalHost('[fe80::1]')).toBe(true);
  });

  it('leaves ordinary hosts alone', () => {
    expect(isLocalHost('www.youtube.com')).toBe(false);
    expect(isLocalHost('notlocalhost.com')).toBe(false);
    expect(isLocalHost('localhost.example.com')).toBe(false);
    expect(isLocalHost('1.2.3.4.example.com')).toBe(false);
    expect(isLocalHost('256.1.1.1')).toBe(false);
    expect(isLocalHost('')).toBe(false);
  });
});

describe('isLocalPage', () => {
  it('checks the frame itself', () => {
    expect(isLocalPage({ hostname: 'localhost' })).toBe(true);
    expect(isLocalPage({ hostname: 'www.youtube.com' })).toBe(false);
  });

  it('checks the top-level page when the browser lists ancestors', () => {
    expect(isLocalPage({ hostname: 'www.youtube.com', ancestorOrigins: origins('http://localhost:5173') })).toBe(true);
    expect(
      isLocalPage({ hostname: 'player.example', ancestorOrigins: origins('https://mid.example', 'http://10.0.0.5:8080') }),
    ).toBe(true);
    expect(isLocalPage({ hostname: 'www.youtube.com', ancestorOrigins: origins('https://example.com') })).toBe(false);
    expect(isLocalPage({ hostname: 'www.youtube.com', ancestorOrigins: origins() })).toBe(false);
  });
});
