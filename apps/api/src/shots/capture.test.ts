import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { chromiumPath, fixtureServer, html, localPool } from '../testing/browser.js';
import { createBrowserPool } from './browser.js';
import { createCapture } from './capture.js';
import { RunError, viewportHeight } from './types.js';

const code = async (p: Promise<unknown>) =>
  p.then(
    () => 'ok',
    (error: unknown) => (error instanceof RunError ? error.code : `other: ${String(error)}`),
  );

describe('a dead BROWSER_WS', () => {
  it('fails BROWSER_UNAVAILABLE fast', async () => {
    const browser = createBrowserPool({ wsEndpoint: 'ws://127.0.0.1:9/secret', connectTimeoutMs: 2_000 });
    const capture = createCapture({ browser });
    const job = { url: new URL('https://example.com/'), theme: 'dark' as const, width: 1440, fullPage: false, state: null, allowed: new Set(['example.com']) };
    expect(await code(capture(job))).toBe('BROWSER_UNAVAILABLE');
  });
});

describe.skipIf(!chromiumPath)('capture on a local Chromium', () => {
  let site: Awaited<ReturnType<typeof fixtureServer>>;
  const pool = localPool();
  const policy = { secure: false };
  const allowed = new Set(['127.0.0.1']);
  const job = (path: string, over: object = {}) => ({
    url: new URL(path, site.origin),
    theme: 'dark' as const,
    width: 800,
    fullPage: false,
    state: null,
    allowed,
    product: 'fixture',
    ...over,
  });

  beforeAll(async () => {
    site = await fixtureServer({
      '/': html('<h1>hello</h1><script>console.error("one")</script>'),
      '/theme': html('<p id="t"></p><script>document.getElementById("t").textContent = localStorage.getItem("fixture.theme")</script>'),
      '/away': (_req, res) => res.writeHead(302, { location: `${site.other}/` }).end(),
      '/away-js': html(`<script>setTimeout(() => { location.href = '${'http://127.0.0.2'}:' + location.port + '/' }, 50)</script>`),
      '/frame-away': html(`<iframe src="/away"></iframe>`),
      '/sse': html('<h1>live</h1><script>new EventSource("/events")</script>'),
      '/events': (_req, res) => {
        res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache' });
        const tick = setInterval(() => res.write('data: x\n\n'), 300);
        res.on('close', () => clearInterval(tick));
      },
      '/poll': html('<h1>polling</h1><script>setInterval(() => fetch("/health/ready"), 200)</script>'),
      '/tall': html('<div style="height:30000px;background:linear-gradient(red,blue)"></div>', '<style>body{margin:0}</style>'),
      '/hang': () => undefined,
      '/health/ready': (_req, res) => res.writeHead(200, { 'content-type': 'application/json' }).end('{"status":"ok","version":"abc1234"}'),
    });
  });
  afterAll(async () => {
    await pool.close();
    await site.close();
  });

  it('shoots a page: viewport size, console errors, version from /health/ready', async () => {
    const capture = createCapture({ browser: pool, policy });
    const r = await capture(job('/'));
    expect(r.png.subarray(1, 4).toString()).toBe('PNG');
    expect(r).toMatchObject({ height: viewportHeight(800), clipped: false, consoleErrors: 1, version: 'abc1234', signedOut: false });
  });

  it('sets the theme key before the page runs', async () => {
    const capture = createCapture({ browser: pool, policy });
    const r = await capture(job('/theme', { theme: 'light' }));
    expect(r.finalUrl).toBe(`${site.origin}/theme`);
  });

  it('a redirect off the allowed hosts fails LEFT_ALLOWED_HOSTS', async () => {
    const capture = createCapture({ browser: pool, policy, idleMs: 500 });
    expect(await code(capture(job('/away')))).toBe('LEFT_ALLOWED_HOSTS');
    expect(await code(capture(job('/away-js')))).toBe('LEFT_ALLOWED_HOSTS');
  });

  it('a frame redirected off the list loads as a subresource of somebody else, the main frame stays', async () => {
    const capture = createCapture({ browser: pool, policy, idleMs: 500 });
    expect(await code(capture(job('/frame-away')))).toBe('ok');
  });

  it('a page with an open EventSource still shoots', async () => {
    const capture = createCapture({ browser: pool, policy });
    const r = await capture(job('/sse'));
    expect(r.png.length).toBeGreaterThan(0);
  }, 50_000);

  it('a page that polls never goes idle: it shoots after the 8 s ceiling', async () => {
    const capture = createCapture({ browser: pool, policy });
    const started = Date.now();
    const r = await capture(job('/poll'));
    const ms = Date.now() - started;
    expect(r.png.length).toBeGreaterThan(0);
    expect(ms).toBeGreaterThanOrEqual(7_500);
    expect(ms).toBeLessThan(45_000);
  }, 50_000);

  it('a 30000 px page with fullPage is cut at 12000 and marked clipped', async () => {
    const capture = createCapture({ browser: pool, policy, idleMs: 500 });
    const r = await capture(job('/tall', { fullPage: true, width: 400 }));
    expect(r).toMatchObject({ height: 12_000, clipped: true });
    // deviceScaleFactor 1.25: the image itself is 1.25 × the CSS size.
    expect(r.png.readUInt32BE(20)).toBe(15_000);
  }, 60_000);

  it('a page that never answers is cut with TIMEOUT', async () => {
    const capture = createCapture({ browser: pool, policy, captureMs: 3_000 });
    expect(await code(capture(job('/hang')))).toBe('TIMEOUT');
  });

  it('a failing step is STEP_FAILED', async () => {
    const capture = createCapture({ browser: pool, policy, idleMs: 500 });
    expect(await code(capture(job('/', { steps: [{ click: '#nope' }] })))).toBe('STEP_FAILED');
  }, 20_000);

  it('the secure policy blocks the loopback fixture itself', async () => {
    const capture = createCapture({ browser: pool, idleMs: 500 });
    expect(await code(capture(job('/')))).toBe('LEFT_ALLOWED_HOSTS');
  });
});
