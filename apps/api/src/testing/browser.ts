import { existsSync, readdirSync } from 'node:fs';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright-core';
import { createBrowserPool } from '../shots/browser.js';

// Browser tests run against a local Chromium: SHOTS_TEST_CHROMIUM, the Playwright image's /ms-playwright, or the
// host cache. The product image has no browser, so there they skip with a line saying why.

function findChromium(): string | null {
  const given = process.env.SHOTS_TEST_CHROMIUM;
  if (given) return existsSync(given) ? given : null;
  for (const root of ['/ms-playwright', join(homedir(), '.cache/ms-playwright')]) {
    if (!existsSync(root)) continue;
    for (const dir of readdirSync(root).filter((d) => d.startsWith('chromium_headless_shell-')).sort().reverse()) {
      const exe = join(root, dir, 'chrome-headless-shell-linux64/chrome-headless-shell');
      if (existsSync(exe)) return exe;
    }
  }
  return null;
}

export const chromiumPath = findChromium();
if (!chromiumPath) {
  process.stdout.write('browser tests skipped: no Chromium (set SHOTS_TEST_CHROMIUM or run with the Playwright browser cache)\n');
}

export const localPool = (idleMs = 60_000) =>
  createBrowserPool({ launch: () => chromium.launch({ executablePath: chromiumPath!, headless: true }), idleMs });

export type Handler = (req: IncomingMessage, res: ServerResponse) => void;

/** A fixture server on 127.0.0.1; `other` is a second loopback name (127.0.0.2) off the allowed list. */
export async function fixtureServer(routes: Record<string, Handler>) {
  const server = createServer((req, res) => {
    const path = (req.url ?? '/').split('?')[0]!;
    const handler = routes[path];
    if (handler) return handler(req, res);
    res.writeHead(404, { 'content-type': 'text/html' }).end('<!doctype html><title>404</title><h1>not found</h1>');
  });
  await new Promise<void>((resolve) => server.listen(0, '0.0.0.0', resolve));
  const { port } = server.address() as AddressInfo;
  return {
    server,
    port,
    origin: `http://127.0.0.1:${port}`,
    other: `http://127.0.0.2:${port}`,
    close: () =>
      new Promise<void>((resolve) => {
        server.closeAllConnections();
        server.close(() => resolve());
      }),
  };
}

export const html = (body: string, head = ''): Handler => (_req, res) => {
  res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }).end(`<!doctype html><html><head>${head}</head><body>${body}</body></html>`);
};
