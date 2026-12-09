import { gzipSync } from 'node:zlib';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { chromiumPath, fixtureServer, html, localPool } from '../testing/browser.js';
import { line, longImmutable, profileFor, selector } from './audit.js';
import { ceilingOf, createCapture } from './capture.js';
import { RunError } from './types.js';

// The capture side of the audit.

describe('audit helpers', () => {
  it('a long immutable Cache-Control is max-age ≥ a year with immutable; s-maxage does not count', () => {
    expect(longImmutable('public, max-age=31536000, immutable')).toBe(true);
    expect(longImmutable('public,max-age=31536000,immutable')).toBe(true);
    expect(longImmutable('public, max-age=3600, immutable')).toBe(false);
    expect(longImmutable('public, max-age=31536000')).toBe(false);
    expect(longImmutable('s-maxage=31536000, immutable')).toBe(false);
    expect(longImmutable(null)).toBe(false);
  });

  it('the profile: a phone is CPU 4× and 120 ms, a desktop neither', () => {
    expect(profileFor(390)).toEqual({ cpu: 4, latencyMs: 120 });
    expect(profileFor(1440)).toEqual({ cpu: 1, latencyMs: 0 });
  });

  it('the ceiling: 45 s for a picture, 90 s with an audit', () => {
    expect(ceilingOf({})).toBe(45_000);
    expect(ceilingOf({ audit: false })).toBe(45_000);
    expect(ceilingOf({ audit: true })).toBe(90_000);
  });

  it('an axe selector drops a query axe copied from href or src', () => {
    expect(selector('a[href="/cb?code=ab12cd"] > img')).toBe('a[href="/cb"] > img');
    expect(selector("img[src='x.png?v=1']")).toBe("img[src='x.png']");
    expect(selector('main > img:nth-child(2)')).toBe('main > img:nth-child(2)');
  });

  it('a console line keeps one line and drops queries', () => {
    expect(line('failed https://a.test/x?code=secret\nstack')).toBe('failed https://a.test/x');
  });
});

describe.skipIf(!chromiumPath)('audit on a local Chromium', () => {
  let site: Awaited<ReturnType<typeof fixtureServer>>;
  const pool = localPool();
  const policy = { secure: false };
  const allowed = new Set(['127.0.0.1']);
  const job = (path: string, over: object = {}) => ({
    url: new URL(path, site.origin),
    theme: 'dark' as const,
    width: 1440,
    fullPage: false,
    state: null,
    allowed,
    product: 'fixture',
    audit: true,
    ...over,
  });
  const capture = () => createCapture({ browser: pool, policy, idleMs: 800 });
  const js = (body: string, headers: Record<string, string> = {}) => (_req: unknown, res: import('node:http').ServerResponse) => {
    const gz = gzipSync(body);
    res.writeHead(200, { 'content-type': 'text/javascript', 'content-encoding': 'gzip', ...headers }).end(gz);
  };

  beforeAll(async () => {
    const filler = `/* ${'x'.repeat(20_000)} */`;
    site = await fixtureServer({
      '/bad-a11y': html('<main><h1>shop</h1><img src="/pic.png"><img src="/pic.png"></main>'),
      // html() has no lang and no title, both serious for axe: a clean page is written out.
      '/clean': (_req, res) =>
        res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }).end('<!doctype html><html lang="en"><head><title>fine</title></head><body><main><h1>fine</h1><p>text</p></main></body></html>'),
      // pageOverflowPx: a document taller than the window, a pinned frame whose `main` scrolls, and a page that fits.
      '/tall': (_req, res) =>
        res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }).end('<!doctype html><html lang="en"><head><title>t</title></head><body><main><h1>tall</h1><div style="height:3000px">x</div></main></body></html>'),
      '/pinned': (_req, res) =>
        res
          .writeHead(200, { 'content-type': 'text/html; charset=utf-8' })
          .end('<!doctype html><html lang="en"><head><title>p</title><style>html,body{height:100%;margin:0}main{height:100%;overflow-y:auto}</style></head><body><main><h1>p</h1><div style="height:3000px">x</div></main></body></html>'),
      // F2: a `main` that is overflow:hidden clips the rest — nothing scrolls, so only the content height tells.
      '/clipped': (_req, res) =>
        res
          .writeHead(200, { 'content-type': 'text/html; charset=utf-8' })
          .end('<!doctype html><html lang="en"><head><title>c</title><style>html,body{height:100%;margin:0}main{height:100%;overflow:hidden}</style></head><body><main><h1>c</h1><div style="height:3000px">x</div></main></body></html>'),
      // ...and so does a bounded block inside a `main` that itself fits.
      '/clipped-block': (_req, res) =>
        res
          .writeHead(200, { 'content-type': 'text/html; charset=utf-8' })
          .end('<!doctype html><html lang="en"><head><title>b</title><style>html,body{height:100%;margin:0}main{height:100%;overflow:hidden;display:flex;flex-direction:column}section{flex:1;min-height:0;overflow:hidden}</style></head><body><main><section><div style="height:3000px">x</div></section></main></body></html>'),
      // a block that scrolls inside is a fit
      '/inner': (_req, res) =>
        res
          .writeHead(200, { 'content-type': 'text/html; charset=utf-8' })
          .end('<!doctype html><html lang="en"><head><title>i</title><style>html,body{height:100%;margin:0}main{height:100%;overflow:hidden;display:flex;flex-direction:column}section{flex:1;min-height:0;overflow:auto}</style></head><body><main><section><div style="height:3000px">x</div></section></main></body></html>'),
      '/pic.png': (_req, res) => res.writeHead(404).end(),
      '/shift': html(
        '<main><h1>title</h1><p id="p" style="font-size:40px">The largest text block on this page.</p></main>',
        `<script>
          addEventListener('load', () => setTimeout(() => {
            const b = document.createElement('div'); b.style.height = '200px'; b.textContent = 'banner';
            document.body.prepend(b);
            const end = performance.now() + 120; while (performance.now() < end) {}
          }, 300));
        </script>`,
      ),
      '/noisy': html('<main><h1>noisy</h1></main><script>console.error("boom at https://x.test/a?token=1"); fetch("/missing?q=1")</script>'),
      '/bundle': html(
        '<main><h1>bundle</h1></main><script type="module" src="/assets/index-abc123.js"></script><link rel="stylesheet" href="/assets/plain.css">',
      ),
      '/assets/index-abc123.js': js(`${filler}\nimport('/assets/chunk-def456.js');`, { 'cache-control': 'public, max-age=31536000, immutable' }),
      '/assets/chunk-def456.js': js(`${filler}\nexport const x = 1;`, { 'cache-control': 'public, max-age=31536000, immutable' }),
      '/assets/plain.css': (_req, res) => res.writeHead(200, { 'content-type': 'text/css', 'cache-control': 'no-cache' }).end('body{}'),
      '/no-axe': html('<main><h1>t</h1></main><script>Object.defineProperty(window, "axe", { set() { throw new Error("no axe here") }, get() { return undefined } })</script>'),
      '/away': (_req, res) => res.writeHead(302, { location: `${site.other}/` }).end(),
      '/csp': (_req, res) =>
        res
          .writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'content-security-policy': "default-src 'self'; script-src 'self'" })
          .end('<!doctype html><html lang="en"><head><title>csp</title></head><body><main><h1>strict</h1><a href="/cb?code=ab12cd"><img src="/pic.png"></a></main></body></html>'),
    });
  });
  afterAll(async () => {
    await pool.close();
    await site.close();
  });

  it('an img without alt is a critical image-alt with count and selectors; a clean page passes', async () => {
    const bad = (await capture()(job('/bad-a11y'))).audit!;
    expect(bad.a11y!.pass).toBe(false);
    const rule = bad.a11y!.rules.find((r) => r.id === 'image-alt')!;
    expect(rule).toMatchObject({ impact: 'critical', count: 2 });
    expect(rule.selectors.length).toBeGreaterThan(0);
    expect(rule.selectors.length).toBeLessThanOrEqual(3);
    expect(bad.a11y!.counts.critical).toBeGreaterThanOrEqual(2);
    expect(bad.a11y!.axe).toMatch(/^\d+\.\d+\.\d+$/);
    const clean = (await capture()(job('/clean'))).audit!;
    expect(clean.a11y!.pass).toBe(true);
    expect(clean.errors).toEqual([]);
  }, 60_000);

  it('vitals: LCP, a layout shift without input, TTFB, a long task', async () => {
    const v = (await capture()(job('/shift'))).audit!.vitals!;
    expect(v.lcpMs).toBeGreaterThan(0);
    expect(v.cls).toBeGreaterThan(0);
    expect(v.ttfbMs).toBeGreaterThanOrEqual(0);
    expect(v.longTasks.count).toBeGreaterThanOrEqual(1);
    expect(v.longTasks.totalMs).toBeGreaterThanOrEqual(100);
  }, 60_000);

  it('console errors with their text and a 404 by path without query', async () => {
    const a = (await capture()(job('/noisy'))).audit!;
    expect(a.console.errors).toBeGreaterThanOrEqual(1);
    expect(a.console.first.some((t) => t.includes('boom at https://x.test/a') && !t.includes('token'))).toBe(true);
    expect(a.requests.failed).toBeGreaterThanOrEqual(1);
    expect(a.requests.first).toContain(`GET ${site.origin}/missing 404`);
  }, 60_000);

  it('entry and total JS as sent, and the cache verdict of /assets/*', async () => {
    const a = (await capture()(job('/bundle'))).audit!;
    expect(a.js.entry).toBe(`${site.origin}/assets/index-abc123.js`);
    expect(a.js.entryEncoding).toBe('gzip');
    // 20 kB of one letter gzips to well under 1 kB: the size is the one on the wire.
    expect(a.js.entryBytes).toBeGreaterThan(0);
    expect(a.js.entryBytes).toBeLessThan(2_000);
    expect(a.js.files).toBe(2);
    expect(a.js.totalBytes).toBeGreaterThan(a.js.entryBytes!);
    expect(a.cache).toMatchObject({ pass: false, checked: 3, ok: 2, bad: [{ path: '/assets/plain.css', header: 'no-cache' }] });
    const none = (await capture()(job('/clean'))).audit!;
    expect(none.cache.pass).toBeNull();
    expect(none.js).toMatchObject({ entry: null, entryBytes: null, totalBytes: 0, files: 0 });
  }, 60_000);

  it('a phone width runs throttled: the profile says so and TTFB carries the latency', async () => {
    const phone = (await capture()(job('/clean', { width: 390 }))).audit!;
    expect(phone.profile).toEqual({ cpu: 4, latencyMs: 120 });
    expect(phone.errors).toEqual([]);
    expect(phone.vitals!.ttfbMs).toBeGreaterThanOrEqual(115);
    const desk = (await capture()(job('/clean'))).audit!;
    expect(desk.profile).toEqual({ cpu: 1, latencyMs: 0 });
  }, 60_000);

  it('pageOverflowPx: the document or the pinned main past one screen; 0 when it fits', async () => {
    const tall = (await capture()(job('/tall'))).audit!;
    expect(tall.pageOverflowPx).toBeGreaterThan(2000);
    const pinned = (await capture()(job('/pinned'))).audit!;
    expect(pinned.pageOverflowPx).toBeGreaterThan(2000);
    const fit = (await capture()(job('/clean'))).audit!;
    expect(fit.pageOverflowPx).toBe(0);
  }, 60_000);

  it('pageOverflowPx sees a clipped main and a clipped block, not a block that scrolls inside', async () => {
    expect((await capture()(job('/clipped'))).audit!.pageOverflowPx).toBeGreaterThan(2000);
    expect((await capture()(job('/clipped-block'))).audit!.pageOverflowPx).toBeGreaterThan(2000);
    expect((await capture()(job('/inner'))).audit!.pageOverflowPx).toBe(0);
  }, 60_000);

  it('a capture without audit carries none', async () => {
    const r = await capture()(job('/clean', { audit: false }));
    expect(r.audit).toBeUndefined();
  }, 30_000);

  it('audit still fails LEFT_ALLOWED_HOSTS off the list', async () => {
    const outcome = await capture()(job('/away')).then(
      () => 'ok',
      (e: unknown) => (e instanceof RunError ? e.code : String(e)),
    );
    expect(outcome).toBe('LEFT_ALLOWED_HOSTS');
  }, 30_000);

  it('a strict CSP does not stop axe, axe asks the network for nothing, no query reaches a selector', async () => {
    const asked: string[] = [];
    const listen = (req: { url?: string }) => void asked.push(req.url ?? '');
    site.server.on('request', listen);
    const a = (await capture()(job('/csp'))).audit!;
    site.server.off('request', listen);
    expect(a.errors).toEqual([]);
    const rule = a.a11y!.rules.find((r) => r.id === 'image-alt')!;
    expect(rule.selectors.join(' ')).not.toContain('code=');
    expect(asked.filter((u) => !['/csp', '/pic.png', '/health/ready', '/favicon.ico'].includes(u.split('?')[0]!))).toEqual([]);
  }, 60_000);

  it('axe that cannot run leaves a11y null, names it in errors, the shot stays', async () => {
    const r = await capture()(job('/no-axe'));
    expect(r.png.length).toBeGreaterThan(0);
    expect(r.audit!.a11y).toBeNull();
    expect(r.audit!.errors.some((e) => e.startsWith('axe:'))).toBe(true);
    expect(r.audit!.vitals).not.toBeNull();
  }, 60_000);
});
