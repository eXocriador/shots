import type { BrowserContext } from 'playwright-core';
import { describe, expect, it } from 'vitest';
import { guardContext, isPrivateAddress } from './browser.js';

describe('isPrivateAddress', () => {
  it.each([
    '0.0.0.0',
    '10.1.2.3',
    '100.64.0.1',
    '127.0.0.1',
    '169.254.169.254',
    '172.16.0.1',
    '172.31.255.255',
    '192.0.0.8',
    '192.168.1.1',
    '198.18.0.1',
    '224.0.0.1',
    '::',
    '::1',
    'fd00::1',
    'fe80::1',
    'ff02::1',
    '::ffff:127.0.0.1',
    '::ffff:a9fe:a9fe',
    '64:ff9b::a9fe:a9fe',
    '::7f00:1',
    '::127.0.0.1',
    'fec0::1',
    'feff::1',
    '2002:a9fe:a9fe::1',
    '2002:7f00:1::',
    '2002::1',
  ])('%s is private', (address) => {
    expect(isPrivateAddress(address)).toBe(true);
  });

  // Documentation ranges (RFC 5737, RFC 3849): public as far as the guard is concerned.
  it.each(['192.0.2.1', '198.51.100.7', '203.0.113.9', '2001:db8::1', '::ffff:203.0.113.9', '2002:cb00:7109::1'])('%s is public', (address) => {
    expect(isPrivateAddress(address)).toBe(false);
  });
});

describe('guard.permits (requests made through context.request)', () => {
  // The router is not exercised here, only the check those requests go through; the context is a no-op stand-in.
  const context = { route: async () => undefined, on: () => undefined, routeWebSocket: async () => undefined } as unknown as BrowserContext;
  const addresses: Record<string, string[]> = { 'shop.example': ['203.0.113.9'], 'inside.example': ['10.0.0.7'] };
  const resolve = async (host: string) => addresses[host] ?? [];

  it('lets an allowed https URL on a public name through', async () => {
    const guard = await guardContext(context, { allowed: new Set(['shop.example', 'inside.example']), resolve });
    expect(await guard.permits('https://shop.example/health/ready')).toBe(true);
  });

  it('refuses a private name, an unknown name, an off-list host and plain http', async () => {
    const guard = await guardContext(context, { allowed: new Set(['shop.example', 'inside.example', 'gone.example']), resolve });
    expect(await guard.permits('https://inside.example/health/ready')).toBe(false);
    expect(await guard.permits('https://gone.example/')).toBe(false);
    expect(await guard.permits('https://elsewhere.example/')).toBe(false);
    expect(await guard.permits('http://shop.example/')).toBe(false);
  });
});
