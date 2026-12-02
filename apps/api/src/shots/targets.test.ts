import { describe, expect, it } from 'vitest';
import { isAllowedRequest, parseShootRequest, resolveTarget, TargetRefused } from './targets.js';

const products = [
  { id: 'shop', hosts: ['shop.example'] },
  { id: 'home', hosts: ['example.com', 'www.example.com'] },
];
const allowed = new Set(['shop.example', 'example.com']);

const refusal = (fn: () => unknown): string => {
  try {
    fn();
  } catch (error) {
    if (error instanceof TargetRefused) return error.code;
    throw error;
  }
  return 'accepted';
};

describe('resolveTarget', () => {
  it('accepts a product with a path', () => {
    const t = resolveTarget({ product: 'shop', path: '/map' }, products);
    expect(t).toMatchObject({ product: 'shop', path: '/map' });
    expect(t.url.href).toBe('https://shop.example/map');
  });

  it('accepts a full url on a listed host', () => {
    const t = resolveTarget({ url: 'https://www.example.com/work?x=1#top' }, products);
    expect(t).toMatchObject({ product: 'home', path: '/work?x=1#top' });
  });

  it('keeps the fragment of a hash-routed page', () => {
    const t = resolveTarget({ product: 'shop', path: '/#p/alder' }, products);
    expect(t.path).toBe('/#p/alder');
    expect(t.url.href).toBe('https://shop.example/#p/alder');
  });

  it('refuses http with BAD_SCHEME', () => {
    expect(refusal(() => resolveTarget({ url: 'http://shop.example/' }, products))).toBe('BAD_SCHEME');
    expect(refusal(() => resolveTarget({ url: 'file:///etc/passwd' }, products))).toBe('BAD_SCHEME');
  });

  it.each([
    'https://evil.test/',
    'https://localhost/',
    'https://127.0.0.1/',
    'https://0x7f000001/',
    'https://[::1]/',
    'https://status-web/',
    'https://shop.example:8443/',
    'https://shop.example@evil.example/',
    'https://user:pw@shop.example/',
    'https://shop.example./',
  ])('refuses %s with UNKNOWN_HOST', (url) => {
    expect(refusal(() => resolveTarget({ url }, products))).toBe('UNKNOWN_HOST');
  });

  it('refuses an unknown product with UNKNOWN_HOST', () => {
    expect(refusal(() => resolveTarget({ product: 'nope', path: '/' }, products))).toBe('UNKNOWN_HOST');
  });

  it('a path must start with / and stay on the host', () => {
    for (const path of ['map', '//evil.test/x', '/\\evil.test', ' /x']) {
      expect(refusal(() => resolveTarget({ product: 'shop', path }, products))).toBe('BAD_REQUEST');
    }
    expect(resolveTarget({ product: 'shop' }, products).path).toBe('/');
  });

  it('url and product together are a bad request', () => {
    expect(refusal(() => resolveTarget({ url: 'https://shop.example/', product: 'shop' }, products))).toBe('BAD_REQUEST');
  });
});

describe('isAllowedRequest', () => {
  it('ok on a listed host, https and wss', () => {
    expect(isAllowedRequest('https://shop.example/api/x', allowed)).toBe('ok');
    expect(isAllowedRequest('wss://shop.example/ws', allowed)).toBe('ok');
    expect(isAllowedRequest('data:image/png;base64,AAAA', allowed)).toBe('ok');
  });

  it.each([
    'http://shop.example/',
    'ws://shop.example/',
    'https://idp/',
    'http://idp:3000/api/gate/verify',
    'https://status-web:3000/',
    'https://172.18.0.5/',
    'https://[fd00::1]/',
    'https://u:p@shop.example/',
    'file:///etc/passwd',
    'chrome://settings',
    'not a url',
  ])('blocked: %s', (url) => {
    expect(isAllowedRequest(url, allowed)).toBe('blocked');
  });

  it('off-list for somebody else’s public host', () => {
    expect(isAllowedRequest('https://fonts.gstatic.com/x.woff2', allowed)).toBe('off-list');
  });

  it('the test policy still refuses unlisted hosts', () => {
    expect(isAllowedRequest('http://127.0.0.1:4000/', new Set(['127.0.0.1']), { secure: false })).toBe('ok');
    expect(isAllowedRequest('http://127.0.0.2:4000/', new Set(['127.0.0.1']), { secure: false })).toBe('off-list');
  });
});

describe('parseShootRequest', () => {
  it('fills the contract defaults', () => {
    expect(parseShootRequest({ product: 'shop' })).toMatchObject({ themes: ['dark'], widths: [1440], fullPage: false, role: 'anon' });
  });

  it.each([
    { product: 'shop', widths: [319] },
    { product: 'shop', widths: [2561] },
    { product: 'shop', steps: Array.from({ length: 11 }, () => ({ wait: 1 })) },
    { product: 'shop', steps: [{ eval: 'x' }] },
    { product: 'shop', role: 'admin' },
    { product: 'Shop' },
    { product: 'shop', extra: 1 },
  ])('refuses %j with BAD_REQUEST', (body) => {
    expect(refusal(() => parseShootRequest(body))).toBe('BAD_REQUEST');
  });
});
