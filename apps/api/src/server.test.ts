import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { readEnv } from './env.js';
import { buildServer, type BuildServerOptions } from './server.js';

const env = readEnv({
  APP_VERSION: 'abc1234',
  NODE_ENV: 'test',
  SESSION_SECRET: 'x'.repeat(32),
  ADMIN_TOKEN: 't'.repeat(32),
});
const server = (checks: BuildServerOptions['checks']) => buildServer({ env, checks, auth: null, logger: false });

describe('the site face', () => {
  const dist = mkdtempSync(join(tmpdir(), 'web-dist-'));
  writeFileSync(join(dist, 'index.html'), '<!doctype html><html lang="en"><head><title>t</title></head><body></body></html>');
  writeFileSync(join(dist, 'icon.svg'), '<svg xmlns="http://www.w3.org/2000/svg"/>');
  writeFileSync(join(dist, 'robots.txt'), 'User-agent: *\nDisallow: /\n');
  mkdirSync(join(dist, 'assets'));
  writeFileSync(join(dist, 'assets/app.js'), '');
  writeFileSync(join(dist, 'assets/index-AbC123.js'), 'export {};');
  writeFileSync(join(dist, 'assets/index-AbC123.css'), 'body{}');
  writeFileSync(join(dist, 'theme.js'), '');
  const options: BuildServerOptions = { env: { ...env, webDist: dist }, checks: {}, auth: null, logger: false };
  const site = (routes?: string[]) => buildServer(routes ? { ...options, routes } : options);

  it('a known route gets the shell with 200', async () => {
    for (const url of ['/', '/?reason=no_access']) {
      const response = await site().inject({ method: 'GET', url });
      expect(response.statusCode).toBe(200);
      expect(response.headers['content-type']).toMatch(/^text\/html/);
      expect(response.body).not.toContain('data-status');
    }
    expect((await site(['/', '/projects']).inject({ method: 'GET', url: '/projects/42' })).statusCode).toBe(200);
  });

  it('an unknown page gets the shell with 404, marked for the not-found screen', async () => {
    const response = await site().inject({ method: 'GET', url: '/q-zz91x' });
    expect(response.statusCode).toBe(404);
    expect(response.headers['content-type']).toMatch(/^text\/html/);
    expect(response.body).toContain('<html data-status="404"');
    expect((await site(['/', '/projects']).inject({ method: 'GET', url: '/projectsx' })).statusCode).toBe(404);
  });

  it('a missing file or API path is a JSON 404, never the shell', async () => {
    for (const url of ['/assets/old-1234.js', '/api/nope', '/health/nope']) {
      const response = await site().inject({ method: 'GET', url });
      expect(response.statusCode).toBe(404);
      expect(response.headers['content-type']).toMatch(/^application\/json/);
    }
  });

  it('a missing hashed asset is a JSON 404 without immutable', async () => {
    const response = await site().inject({ method: 'GET', url: '/assets/old-1234.js' });
    expect(response.statusCode).toBe(404);
    expect(response.headers['content-type']).toMatch(/^application\/json/);
    expect(String(response.headers['cache-control'] ?? '')).not.toContain('immutable');
  });

  it('robots.txt is text, the favicon is an image', async () => {
    const robots = await site().inject({ method: 'GET', url: '/robots.txt' });
    expect(robots.statusCode).toBe(200);
    expect(robots.headers['content-type']).toMatch(/^text\/plain/);
    const icon = await site().inject({ method: 'GET', url: '/favicon.ico' });
    expect(icon.statusCode).toBe(200);
    expect(icon.headers['content-type']).toMatch(/^image\/svg\+xml/);
  });

  const directives = (value: unknown) =>
    String(value ?? '')
      .split(',')
      .map((d) => d.trim().toLowerCase());

  it('hashed assets under /assets/ are immutable for a year', async () => {
    for (const url of ['/assets/index-AbC123.js', '/assets/index-AbC123.css']) {
      const response = await site().inject({ method: 'GET', url });
      expect(response.statusCode, url).toBe(200);
      expect(response.headers['cache-control'], url).toBe('public, max-age=31536000, immutable');
    }
  });

  it('the shell and every other static file revalidate (no-cache, never no-store)', async () => {
    const answers: [string, number][] = [
      ['/', 200],
      ['/index.html', 200],
      ['/theme.js', 200],
      ['/robots.txt', 200],
      ['/icon.svg', 200],
      ['/q-zz91x', 404],
    ];
    for (const [url, status] of answers) {
      const response = await site().inject({ method: 'GET', url });
      expect(response.statusCode, url).toBe(status);
      const cache = directives(response.headers['cache-control']);
      expect(cache, url).toContain('no-cache');
      expect(cache, url).not.toContain('no-store');
      expect(cache, url).not.toContain('immutable');
    }
  });
});

describe('health', () => {
  it('/health/live: 200 and the image version, no dependency', async () => {
    const response = await server({ postgres: async () => false }).inject({ method: 'GET', url: '/health/live' });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({ version: 'abc1234' });
  });

  it('/health/ready: 200 when every check is alive', async () => {
    const response = await server({ postgres: async () => true, redis: async () => true }).inject({
      method: 'GET',
      url: '/health/ready',
    });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({ version: 'abc1234' });
  });

  it('/health/ready: 503 when a required check fails or throws', async () => {
    const dead = await server({ postgres: async () => false }).inject({ method: 'GET', url: '/health/ready' });
    expect(dead.statusCode).toBe(503);
    const threw = await server({
      redis: async () => {
        throw new Error('ECONNREFUSED');
      },
    }).inject({ method: 'GET', url: '/health/ready' });
    expect(threw.statusCode).toBe(503);
  });
});

describe('sign-in routes without a session', () => {
  it('/api/account/me: user is null', async () => {
    const response = await server({}).inject({ method: 'GET', url: '/api/account/me' });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ user: null, signIn: 'ok', auth: { mode: 'token' }, account: null });
  });

  it('/api/admin/people: 401', async () => {
    const response = await server({}).inject({ method: 'GET', url: '/api/admin/people' });
    expect(response.statusCode).toBe(401);
  });
});

describe('/health/ready with sign-in', () => {
  it('a provider that is away only degrades: 200 while signin and postgres hold', async () => {
    const app = buildServer({
      env,
      checks: { postgres: async () => true, signin: async () => true, provider: async () => false },
      required: ['postgres', 'signin'],
      auth: null,
      logger: false,
    });
    const response = await app.inject({ method: 'GET', url: '/health/ready' });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({ checks: { provider: 'fail', signin: 'ok' } });
  });
});

describe('errors', () => {
  it('a 5xx answers a bare code, never the error text', async () => {
    const app = server({});
    app.get('/api/boom', async () => {
      throw new Error('connect ECONNREFUSED 10.0.0.5:5432 /app/data/secret-path');
    });
    const response = await app.inject({ method: 'GET', url: '/api/boom' });
    expect(response.statusCode).toBe(500);
    expect(response.json()).toEqual({ detail: { code: 'internal', params: {}, source: 'shots' } });
    expect(response.body).not.toContain('ECONNREFUSED');
  });

  it('a 4xx keeps its own answer', async () => {
    const app = server({});
    app.post('/api/strict', { schema: { body: { type: 'object', required: ['name'] } } }, async () => ({ ok: true }));
    const response = await app.inject({ method: 'POST', url: '/api/strict', payload: {}, headers: { authorization: 'Bearer x' } });
    expect(response.statusCode).toBe(400);
    expect(response.json()).toMatchObject({ statusCode: 400 });
  });
});

describe('security headers', () => {
  it('every answer carries the CSP, frame, sniff, referrer and permissions headers', async () => {
    const app = server({});
    for (const url of ['/health/live', '/api/nope']) {
      const response = await app.inject({ method: 'GET', url });
      expect(response.headers['content-security-policy']).toContain("frame-ancestors 'none'");
      expect(response.headers['content-security-policy']).toContain("script-src 'self'");
      expect(response.headers['x-frame-options']).toBe('DENY');
      expect(response.headers['x-content-type-options']).toBe('nosniff');
      expect(response.headers['referrer-policy']).toBe('strict-origin-when-cross-origin');
      expect(response.headers['permissions-policy']).toContain('camera=()');
    }
  });

  it('in OIDC mode the sign-in form may post to the issuer', async () => {
    const oidc = readEnv({ ...{ APP_VERSION: 'abc1234', NODE_ENV: 'test', SESSION_SECRET: 'x'.repeat(32) }, AUTH_MODE: 'oidc', OIDC_ISSUER: 'https://id.example.com/realm', OIDC_CLIENT_ID: 'c', OIDC_CLIENT_SECRET: 's', OIDC_LEVEL_CLAIM: 'level' });
    const app = buildServer({ env: oidc, checks: {}, auth: null, logger: false });
    const response = await app.inject({ method: 'GET', url: '/health/live' });
    expect(response.headers['content-security-policy']).toContain("form-action 'self' https://id.example.com");
  });
});
