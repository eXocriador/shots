import { readFileSync } from 'node:fs';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import sharp from 'sharp';
import { describe, expect, it } from 'vitest';
import type { AppAuth } from '../auth/index.js';
import { readEnv } from '../env.js';
import { buildServer } from '../server.js';
import { memoryRepo } from '../testing/memory-repo.js';
import { createStore } from './store.js';

const env = readEnv({ APP_VERSION: 'abc1234', NODE_ENV: 'test', SESSION_SECRET: 'x'.repeat(32), ADMIN_TOKEN: 't'.repeat(32) });
const apiKey = 'a'.repeat(40);
const mcpKey = 'm'.repeat(40);
const cookie = 'shots=owner';
const auth = {
  fastifyPlugin: async () => undefined,
  getPrincipal: async (headers: Record<string, unknown>) =>
    headers.cookie === cookie ? { userId: 'u1', email: 'o@example.com', name: null, level: 'owner', sessionId: 's1' } : null,
  resolve: async () => ({ principal: null, signIn: 'ok' }),
  checks: {},
} as unknown as AppAuth;

function app() {
  const { repo, runs } = memoryRepo([{ id: 'shop', name: 'shop', hosts: ['shop.example.com'] }]);
  const enqueued: string[] = [];
  const server = buildServer({
    env,
    checks: {},
    auth,
    logger: false,
    shots: { repo, queue: { enqueue: (id) => void enqueued.push(id) }, store: createStore(mkdtempSync(join(tmpdir(), 'shots-'))), apiKey, mcpKey, signed: () => false },
  });
  return { server, runs, enqueued, repo };
}

const routes: [string, string][] = [
  ['POST', '/api/shots'],
  ['GET', '/api/runs/00000000-0000-0000-0000-000000000000'],
  ['GET', '/api/runs'],
  ['GET', '/api/shots'],
  ['GET', '/api/shots/00000000-0000-0000-0000-000000000000'],
  ['GET', '/api/shots/00000000-0000-0000-0000-000000000000/file'],
  ['POST', '/api/shots/00000000-0000-0000-0000-000000000000/pin'],
  ['DELETE', '/api/shots/00000000-0000-0000-0000-000000000000'],
  ['GET', '/api/shots/00000000-0000-0000-0000-000000000000/diff'],
  ['GET', '/api/sets'],
  ['POST', '/api/sets'],
  ['PUT', '/api/sets/00000000-0000-0000-0000-000000000000'],
  ['DELETE', '/api/sets/00000000-0000-0000-0000-000000000000'],
  ['POST', '/api/sets/00000000-0000-0000-0000-000000000000/shoot'],
  ['GET', '/api/products'],
  ['PUT', '/api/products'],
  ['PUT', '/api/imports?product=shop&path=/showcase/1&theme=dark&set=showcase'],
];

describe('/api/* needs the session or the key', () => {
  it('the list above holds every /api route routes.ts registers', () => {
    const source = readFileSync(new URL('./routes.ts', import.meta.url), 'utf8');
    const registered = [...source.matchAll(/app\.(get|post|put|delete)(?:<[^>]*>)?\('(\/api\/[^']*)'/g)].map(([, m, path]) => `${m!.toUpperCase()} ${path}`);
    const listed = new Set(routes.map(([m, url]) => `${m} ${url.split('?')[0]!.replace(/\/[0-9a-f-]{36}|\/[a-z]+-\d+(?=\/|$)/g, '/:id')}`));
    expect(registered.length).toBeGreaterThan(10);
    expect(registered.filter((r) => !listed.has(r))).toEqual([]);
  });

  it.each(routes)('%s %s: 401 without either, 401 with a wrong key even beside a good cookie', async (method, url) => {
    const { server } = app();
    const site = { origin: env.siteUrl };
    const body = method === 'GET' ? {} : { payload: {} };
    expect((await server.inject({ method: method as 'GET', url, headers: site, ...body })).statusCode).toBe(401);
    const wrong = await server.inject({ method: method as 'GET', url, headers: { ...site, cookie, authorization: `Bearer ${'b'.repeat(40)}` }, ...body });
    expect(wrong.statusCode).toBe(401);
  });

  it('the cookie works from the site origin; the key works without one', async () => {
    const { server } = app();
    expect((await server.inject({ method: 'GET', url: '/api/products', headers: { cookie } })).json()).toEqual({ products: [{ id: 'shop', name: 'shop', hosts: ['shop.example.com'], signed: false }] });
    expect((await server.inject({ method: 'GET', url: '/api/runs', headers: { authorization: `Bearer ${apiKey}` } })).statusCode).toBe(200);
    // A cookie POST from another origin is still refused before auth.
    expect((await server.inject({ method: 'POST', url: '/api/shots', headers: { cookie, origin: 'https://evil.example.com' }, payload: {} })).statusCode).toBe(403);
  });

  it('a percent-encoded /api path reaches the same route and is refused the same way', async () => {
    const { server } = app();
    const anonymous = await server.inject({ method: 'GET', url: '/%61pi/products' });
    expect(anonymous.statusCode).toBe(401);
    expect(anonymous.json()).toEqual({ code: 'signed-out' });
    const foreign = await server.inject({ method: 'POST', url: '/%61pi/shots', headers: { cookie, origin: 'https://evil.example.com' }, payload: {} });
    expect(foreign.statusCode).toBe(403);
    expect(foreign.json()).toEqual({ detail: { code: 'invalid-origin', params: {}, source: 'shots' } });
    // The encoded path is a real route: with the key it answers as the plain one does.
    expect((await server.inject({ method: 'GET', url: '/%61pi/products', headers: { authorization: `Bearer ${apiKey}` } })).statusCode).toBe(200);
  });
});

describe('POST /api/shots', () => {
  const post = (payload: object) => app().server.inject({ method: 'POST', url: '/api/shots', headers: { authorization: `Bearer ${apiKey}` }, payload });

  it('202 with the queued run, asked by the key', async () => {
    const { server, enqueued } = app();
    const response = await server.inject({ method: 'POST', url: '/api/shots', headers: { authorization: `Bearer ${apiKey}` }, payload: { product: 'shop', path: '/map', themes: ['light', 'dark'] } });
    expect(response.statusCode).toBe(202);
    expect(response.json().run).toMatchObject({ askedBy: 'key:cli', product: 'shop', path: '/map', state: 'queued', request: { themes: ['light', 'dark'], widths: [1440] } });
    expect(enqueued).toEqual([response.json().run.id]);
  });

  it.each([
    [{ url: 'https://evil.test/' }, 'UNKNOWN_HOST'],
    [{ url: 'https://status-web:3000/' }, 'UNKNOWN_HOST'],
    [{ url: 'http://shop.example.com/' }, 'BAD_SCHEME'],
    [{ product: 'shop', widths: [100] }, 'BAD_REQUEST'],
    [{ product: 'shop', path: 'map' }, 'BAD_REQUEST'],
  ])('%j → 400 %s', async (payload, code) => {
    const response = await post(payload);
    expect(response.statusCode).toBe(400);
    expect(response.json()).toEqual({ code });
  });
});

describe('PUT /api/products', () => {
  const body = { products: [{ id: 'shop', name: 'shop', hosts: ['shop.example.com'] }] };

  it('refuses a cookie, takes the key', async () => {
    const { server } = app();
    expect((await server.inject({ method: 'PUT', url: '/api/products', headers: { cookie, origin: env.siteUrl }, payload: body })).statusCode).toBe(403);
  });

  it('refuses hosts that are not public names', async () => {
    const { server } = app();
    for (const host of ['localhost', 'status-web', '10.0.0.1', 'Shop.example.com']) {
      const response = await server.inject({ method: 'PUT', url: '/api/products', headers: { authorization: `Bearer ${apiKey}` }, payload: { products: [{ id: 'x', name: 'x', hosts: [host] }] } });
      expect(response.statusCode).toBe(400);
    }
  });
});

describe('/mcp', () => {
  const rpc = (server: ReturnType<typeof app>['server'], method: string, params?: object, key = mcpKey) =>
    server.inject({ method: 'POST', url: '/mcp', headers: { authorization: `Bearer ${key}` }, payload: { jsonrpc: '2.0', id: 1, method, params } });

  it('401 without the MCP key; the API key is not it', async () => {
    const { server } = app();
    expect((await rpc(server, 'tools/list', {}, apiKey)).statusCode).toBe(401);
  });

  it('lists six tools and refuses a foreign host with its code', async () => {
    const { server } = app();
    const tools = (await rpc(server, 'tools/list')).json().result.tools.map((t: { name: string }) => t.name);
    expect(tools).toEqual(['shoot', 'get_run', 'list_shots', 'get_shot', 'list_sets', 'shoot_set']);
    const refused = (await rpc(server, 'tools/call', { name: 'shoot', arguments: { url: 'https://evil.test/' } })).json().result;
    expect(refused).toMatchObject({ isError: true, content: [{ text: expect.stringMatching(/^UNKNOWN_HOST/) }] });
  });

  it('list_shots takes source and set, and refuses others', async () => {
    const { server } = app();
    const ok = (await rpc(server, 'tools/call', { name: 'list_shots', arguments: { source: 'stand', set: 'shop-showcase' } })).json().result;
    expect(JSON.parse(ok.content[0].text)).toEqual({ shots: [], next: null });
    const bad = (await rpc(server, 'tools/call', { name: 'list_shots', arguments: { source: 'other' } })).json().result;
    expect(bad).toMatchObject({ isError: true, content: [{ text: expect.stringMatching(/^bad_arguments/) }] });
  });

  it('shoot without wait queues the run asked by key:mcp', async () => {
    const { server, enqueued } = app();
    const result = (await rpc(server, 'tools/call', { name: 'shoot', arguments: { product: 'shop', wait: false } })).json().result;
    expect(JSON.parse(result.content[0].text).run).toMatchObject({ askedBy: 'key:mcp', state: 'queued' });
    expect(enqueued).toHaveLength(1);
  });
});

describe('PUT /api/imports', () => {
  const url = (q = 'product=shop&path=/showcase/1&theme=light&set=shop-showcase&version=abc1234') => `/api/imports?${q}`;
  const image = (format: 'png' | 'webp', width = 1800, height = 1125) =>
    sharp({ create: { width, height, channels: 3, background: '#335577' } })[format]().toBuffer();
  const put = (server: ReturnType<typeof app>['server'], body: Buffer, type: string, q?: string, headers: Record<string, string> = { authorization: `Bearer ${apiKey}` }) =>
    server.inject({ method: 'PUT', url: url(q), headers: { 'content-type': type, ...headers }, payload: body });

  it('201: width and height come from the bytes, source stand, one done run asked by the key', async () => {
    const { server, runs } = app();
    const response = await put(server, await image('webp', 1800, 1125), 'image/webp');
    expect(response.statusCode).toBe(201);
    const { shot } = response.json();
    expect(shot).toMatchObject({ product: 'shop', path: '/showcase/1', theme: 'light', width: 1800, height: 1125, source: 'stand', set: 'shop-showcase', version: 'abc1234', role: 'anon' });
    expect([...runs.values()]).toMatchObject([{ state: 'done', askedBy: 'key:cli', request: { imported: true, set: 'shop-showcase' } }]);
    // The original stays WebP; PNG is made on the first ask.
    const webp = await server.inject({ method: 'GET', url: `/api/shots/${shot.id}/file`, headers: { authorization: `Bearer ${apiKey}` } });
    expect(webp.headers['content-type']).toBe('image/webp');
    const png = await server.inject({ method: 'GET', url: `/api/shots/${shot.id}/file?format=png`, headers: { authorization: `Bearer ${apiKey}` } });
    expect(png.statusCode).toBe(200);
    expect((await sharp(png.rawPayload).metadata()).format).toBe('png');
    // A strip's frame: 640 px wide, made on the first ask.
    const thumb = await server.inject({ method: 'GET', url: `/api/shots/${shot.id}/file?format=thumb`, headers: { authorization: `Bearer ${apiKey}` } });
    expect(thumb.headers['content-type']).toBe('image/webp');
    expect(await sharp(thumb.rawPayload).metadata()).toMatchObject({ format: 'webp', width: 640, height: 400 });
  });

  it('refuses a cookie', async () => {
    const { server } = app();
    expect((await put(server, await image('png'), 'image/png', undefined, { cookie, origin: env.siteUrl })).statusCode).toBe(403);
  });

  it('refuses an unknown product with UNKNOWN_HOST', async () => {
    const { server } = app();
    const response = await put(server, await image('png'), 'image/png', 'product=nope&path=/showcase/1&theme=dark&set=s');
    expect(response.statusCode).toBe(400);
    expect(response.json()).toEqual({ code: 'UNKNOWN_HOST' });
  });

  it.each([
    ['not an image', () => Promise.resolve(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>')), 'image/png'],
    ['a PNG sent as WebP', () => image('png'), 'image/webp'],
    ['a truncated PNG', async () => (await image('png')).subarray(0, 200), 'image/png'],
    ['a JPEG', () => sharp({ create: { width: 10, height: 10, channels: 3, background: '#000' } }).jpeg().toBuffer(), 'image/png'],
  ])('refuses %s with BAD_IMAGE', async (_name, make, type) => {
    const { server } = app();
    const response = await put(server, await make(), type);
    expect(response.statusCode).toBe(400);
    expect(response.json()).toEqual({ code: 'BAD_IMAGE' });
  });

  it('a body of another type never reaches the route as an image', async () => {
    const { server } = app();
    const response = await put(server, Buffer.from('x'), 'text/plain');
    expect(response.statusCode).toBeGreaterThanOrEqual(400);
    expect(response.statusCode).toBeLessThan(500);
  });

  it.each(['path=showcase&theme=dark&set=s', 'path=/x&theme=blue&set=s', 'path=/x&theme=dark&set=Bad_Set', 'path=/x&theme=dark', 'path=//evil&theme=dark&set=s'])(
    'refuses query %s with BAD_REQUEST',
    async (q) => {
      const { server } = app();
      const response = await put(server, await image('png'), 'image/png', `product=shop&${q}`);
      expect(response.statusCode).toBe(400);
      expect(response.json()).toEqual({ code: 'BAD_REQUEST' });
    },
  );

  it('over 8 MB is refused before the route', async () => {
    const { server } = app();
    const response = await put(server, Buffer.alloc(8 * 1024 * 1024 + 1), 'image/png');
    expect(response.statusCode).toBe(413);
  });

  it('GET /api/shots filters by source and set; previous never crosses sources', async () => {
    const { server } = app();
    const first = (await put(server, await image('png', 1440, 900), 'image/png', 'product=shop&path=/&theme=dark&set=one')).json().shot;
    const second = (await put(server, await image('png', 1440, 900), 'image/png', 'product=shop&path=/&theme=dark&set=two')).json().shot;
    const key = { authorization: `Bearer ${apiKey}` };
    const stand = (await server.inject({ method: 'GET', url: '/api/shots?source=stand&set=two', headers: key })).json();
    expect(stand.shots.map((s: { id: string }) => s.id)).toEqual([second.id]);
    expect((await server.inject({ method: 'GET', url: '/api/shots?source=live', headers: key })).json().shots).toEqual([]);
    expect((await server.inject({ method: 'GET', url: '/api/shots?source=other', headers: key })).statusCode).toBe(400);
    expect((await server.inject({ method: 'GET', url: `/api/shots/${second.id}`, headers: key })).json().previous?.id).toBe(first.id);
  });
});
