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
import { LIMITS } from './types.js';

const env = readEnv({ APP_VERSION: 'abc1234', NODE_ENV: 'test', SESSION_SECRET: 'x'.repeat(32), ADMIN_TOKEN: 't'.repeat(32) });
const apiKey = 'a'.repeat(40);
const mcpKey = 'm'.repeat(40);
// One cookie per level; `odd` carries a level the server never issues, `bare` none at all.
const levels: Record<string, unknown> = { 'shots=owner': 'owner', 'shots=admin': 'admin', 'shots=member': 'member', 'shots=odd': 'superuser', 'shots=bare': undefined };
const auth = {
  fastifyPlugin: async () => undefined,
  getPrincipal: async (headers: Record<string, unknown>) =>
    typeof headers.cookie === 'string' && headers.cookie in levels ? { userId: 'u1', email: 'o@example.com', name: null, level: levels[headers.cookie], sessionId: 's1' } : null,
  resolve: async () => ({ principal: null, signIn: 'ok' }),
  checks: {},
} as unknown as AppAuth;

const products = [
  { id: 'shop', name: 'shop', hosts: ['shop.example.com'] },
  { id: 'atlas', name: 'atlas', hosts: ['atlas.example.com'] },
];
function app() {
  const mem = memoryRepo(products);
  const enqueued: string[] = [];
  const store = createStore(mkdtempSync(join(tmpdir(), 'shots-')));
  const server = buildServer({
    env,
    checks: {},
    auth,
    logger: false,
    shots: { repo: mem.repo, queue: { enqueue: (id) => void enqueued.push(id) }, store, apiKey, mcpKey, signed: () => false },
  });
  const call = (who: string, method: 'GET' | 'POST' | 'PUT' | 'DELETE', url: string, payload?: object) =>
    server.inject({
      method,
      url,
      headers: who === 'key' ? { authorization: `Bearer ${apiKey}` } : { cookie: `shots=${who}`, origin: env.siteUrl },
      ...(payload ? { payload } : method === 'GET' || method === 'DELETE' ? {} : { payload: {} }),
    });
  return { ...mem, server, enqueued, store, call };
}

const body = (over: object = {}) => ({
  name: 'home',
  pages: [{ product: 'shop', path: '/' }, { product: 'atlas', path: '/robot#top' }],
  themes: ['light', 'dark'],
  widths: [390, 1440],
  fullPage: false,
  role: 'anon',
  ...over,
});

describe('access by level', () => {
  const adminLevels = ['owner', 'admin', 'key'];
  const memberLevels = ['member', 'odd', 'bare'];
  const nil = '00000000-0000-0000-0000-000000000000';

  it.each(memberLevels)('%s cannot shoot, edit sets, pin, delete or read runs: 403 FORBIDDEN', async (who) => {
    const { call } = app();
    const writes: ['POST' | 'PUT' | 'DELETE' | 'GET', string, object?][] = [
      ['POST', '/api/shots', { product: 'shop' }],
      ['POST', '/api/sets', body()],
      ['PUT', `/api/sets/${nil}`, body()],
      ['DELETE', `/api/sets/${nil}`],
      ['POST', `/api/sets/${nil}/shoot`, {}],
      ['POST', `/api/shots/${nil}/pin`, { pinned: true }],
      ['DELETE', `/api/shots/${nil}`],
      ['GET', '/api/runs'],
    ];
    for (const [method, url, payload] of writes) {
      const response = await call(who, method, url, payload);
      expect([method, url, response.statusCode, response.json()]).toEqual([method, url, 403, { code: 'FORBIDDEN' }]);
    }
  });

  it.each([...memberLevels, 'owner', 'admin'])('%s with a session cannot register products or import images: 403 key-only', async (who) => {
    const { call } = app();
    for (const [method, url, payload] of [
      ['PUT', '/api/products', { products: [] }],
      ['PUT', '/api/imports?product=shop&path=/&theme=dark', {}],
    ] as const) {
      const response = await call(who, method, url, payload);
      expect([url, response.statusCode, response.json()]).toEqual([url, 403, { code: 'key-only' }]);
    }
  });

  it.each(memberLevels)('%s cannot list people: 403 admin-only', async (who) => {
    const response = await app().call(who, 'GET', '/api/admin/people');
    expect([response.statusCode, response.json().detail?.code]).toEqual([403, 'admin-only']);
  });

  it.each(memberLevels)('%s reads the products and its own view only, with no session-free fallback', async (who) => {
    const { call } = app();
    expect((await call(who, 'GET', '/api/products')).statusCode).toBe(200);
    expect((await call(who, 'GET', '/api/sets')).statusCode).toBe(200);
    expect((await call(who, 'GET', '/api/shots')).statusCode).toBe(200);
    expect((await call(who, 'GET', `/api/runs/${nil}`)).statusCode).toBe(404);
  });

  it.each(adminLevels)('%s does everything', async (who) => {
    const { call, enqueued } = app();
    const made = await call(who, 'POST', '/api/sets', body({ name: `s-${who}` }));
    expect(made.statusCode).toBe(201);
    const id = made.json().set.id;
    expect((await call(who, 'PUT', `/api/sets/${id}`, body({ name: `s-${who}`, widths: [1440] }))).json().set.widths).toEqual([1440]);
    expect((await call(who, 'POST', `/api/sets/${id}/shoot`, {})).statusCode).toBe(202);
    expect(enqueued).toHaveLength(2);
    expect((await call(who, 'POST', '/api/shots', { product: 'shop' })).statusCode).toBe(202);
    expect((await call(who, 'GET', '/api/runs')).statusCode).toBe(200);
    expect((await call(who, 'DELETE', `/api/sets/${id}`)).json()).toEqual({ ok: true });
  });

  it('a member reads live anon shots and anon sets only; everything else is as if it did not exist', async () => {
    const t = app();
    const run = await t.repo.createRun({ askedBy: 'key:cli', product: 'shop', path: '/', request: {} });
    const add = (role: 'anon' | 'signed', source: 'live' | 'stand') =>
      t.repo.insertShot({ id: crypto.randomUUID(), runId: run.id, product: 'shop', path: '/', theme: 'dark', width: 1440, role, height: 900, fullPage: false, bytes: 1, version: null, consoleErrors: 0, clipped: false, source, set: null, original: 'png', file: 'shots/shop/x/y' });
    const open = await add('anon', 'live');
    const signed = await add('signed', 'live');
    const stand = await add('anon', 'stand');
    const ids = (r: { json: () => { shots: { id: string }[] } }) => r.json().shots.map((s) => s.id).sort();
    expect(ids(await t.call('member', 'GET', '/api/shots'))).toEqual([open.id]);
    expect(ids(await t.call('owner', 'GET', '/api/shots'))).toEqual([open.id, signed.id, stand.id].sort());
    expect((await t.call('member', 'GET', `/api/shots/${open.id}`)).statusCode).toBe(200);
    for (const hidden of [signed.id, stand.id]) {
      for (const suffix of ['', '/file', '/diff']) expect((await t.call('member', 'GET', `/api/shots/${hidden}${suffix}`)).statusCode).toBe(404);
    }
    await t.call('owner', 'POST', '/api/sets', body({ name: 'open' }));
    await t.call('owner', 'POST', '/api/sets', body({ name: 'private', role: 'signed' }));
    expect((await t.call('member', 'GET', '/api/sets')).json().sets.map((s: { name: string }) => s.name)).toEqual(['open']);
    expect((await t.call('owner', 'GET', '/api/sets')).json().sets.map((s: { name: string }) => s.name)).toEqual(['open', 'private']);
  });

  it('a member cannot read a signed or imported run', async () => {
    const t = app();
    const signed = await t.repo.createRun({ askedBy: 'key:cli', product: 'shop', path: '/', request: { role: 'signed' } });
    const imported = await t.repo.createDoneRun({ askedBy: 'key:cli', product: 'shop', path: '/', request: { imported: true, set: 'showcase' } });
    const plain = await t.repo.createRun({ askedBy: 'key:cli', product: 'shop', path: '/', request: { role: 'anon' } });
    expect((await t.call('member', 'GET', `/api/runs/${signed.id}`)).statusCode).toBe(404);
    expect((await t.call('member', 'GET', `/api/runs/${imported.id}`)).statusCode).toBe(404);
    expect((await t.call('member', 'GET', `/api/runs/${plain.id}`)).statusCode).toBe(200);
  });
});

describe('/api/sets', () => {
  it('201 with the set, listed by name; hosts and paths are checked like a shoot', async () => {
    const { call } = app();
    const made = (await call('key', 'POST', '/api/sets', body())).json().set;
    expect(made).toMatchObject({ name: 'home', themes: ['light', 'dark'], widths: [390, 1440], fullPage: false, role: 'anon', lastRunAt: null });
    expect(made.pages).toEqual([{ product: 'shop', path: '/' }, { product: 'atlas', path: '/robot#top' }]);
    await call('key', 'POST', '/api/sets', body({ name: 'about' }));
    expect((await call('key', 'GET', '/api/sets')).json().sets.map((s: { name: string }) => s.name)).toEqual(['about', 'home']);
  });

  it('409 NAME_TAKEN; PUT onto another set’s name too', async () => {
    const { call } = app();
    await call('key', 'POST', '/api/sets', body());
    const second = (await call('key', 'POST', '/api/sets', body({ name: 'other' }))).json().set;
    const dupe = await call('key', 'POST', '/api/sets', body());
    expect([dupe.statusCode, dupe.json()]).toEqual([409, { code: 'NAME_TAKEN' }]);
    expect((await call('key', 'PUT', `/api/sets/${second.id}`, body())).statusCode).toBe(409);
    expect((await call('key', 'PUT', `/api/sets/${'0'.repeat(8)}-0000-0000-0000-000000000000`, body())).statusCode).toBe(404);
  });

  it.each([
    ['a page on a foreign host', { pages: [{ product: 'shop', path: '/' }, { product: 'evil', path: '/' }] }, 'UNKNOWN_HOST'],
    ['a page path without a slash', { pages: [{ product: 'shop', path: '/' }, { product: 'atlas', path: 'x' }] }, 'BAD_REQUEST'],
    ['a page with a url', { pages: [{ product: 'shop', path: '/', url: 'https://evil.test/' }] }, 'BAD_REQUEST'],
    ['no pages', { pages: [] }, 'BAD_REQUEST'],
    ['41 pages', { pages: Array.from({ length: LIMITS.setPages + 1 }, () => ({ product: 'shop', path: '/' })) }, 'BAD_REQUEST'],
    ['a bad name', { name: 'Bad_Name' }, 'BAD_REQUEST'],
    ['a narrow width', { widths: [100] }, 'BAD_REQUEST'],
    ['no role', { role: undefined }, 'BAD_REQUEST'],
    ['an extra key', { extra: 1 }, 'BAD_REQUEST'],
  ])('%s: 400 %s and nothing is stored', async (_name, over, code) => {
    const { call, sets } = app();
    const response = await call('key', 'POST', '/api/sets', body(over));
    expect([response.statusCode, response.json()]).toEqual([400, { code }]);
    expect(sets.size).toBe(0);
  });

  it('a set with one bad page is refused whole on PUT too', async () => {
    const { call } = app();
    const set = (await call('key', 'POST', '/api/sets', body())).json().set;
    const bad = await call('key', 'PUT', `/api/sets/${set.id}`, body({ pages: [{ product: 'shop', path: '/' }, { product: 'nope', path: '/' }] }));
    expect(bad.statusCode).toBe(400);
    expect((await call('key', 'GET', '/api/sets')).json().sets[0].pages).toHaveLength(2);
  });

  it('shoot: one run per page with the set name, override for this run, lastRunAt set; shots stay on delete', async () => {
    const { call, runs, enqueued } = app();
    const set = (await call('key', 'POST', '/api/sets', body())).json().set;
    const response = await call('key', 'POST', `/api/sets/${set.id}/shoot`, { themes: ['dark'], widths: [1440] });
    expect(response.statusCode).toBe(202);
    const made = response.json().runs;
    expect(made).toHaveLength(2);
    expect(made.map((r: { product: string; path: string }) => [r.product, r.path])).toEqual([['shop', '/'], ['atlas', '/robot#top']]);
    expect(made[0].request).toMatchObject({ set: 'home', themes: ['dark'], widths: [1440], role: 'anon', fullPage: false });
    expect(enqueued).toEqual(made.map((r: { id: string }) => r.id));
    expect(runs.size).toBe(2);
    expect((await call('key', 'GET', '/api/sets')).json().sets[0].lastRunAt).not.toBeNull();
    expect((await call('key', 'POST', `/api/sets/${set.id}/shoot`, { widths: [5] })).statusCode).toBe(400);
    expect((await call('key', 'DELETE', `/api/sets/${set.id}`)).statusCode).toBe(200);
    expect((await call('key', 'POST', `/api/sets/${set.id}/shoot`, {})).statusCode).toBe(404);
  });

  it('a set named like an imported stand set is told apart by source', async () => {
    const t = app();
    const set = (await t.call('key', 'POST', '/api/sets', body({ name: 'showcase' }))).json().set;
    const stand = await t.repo.insertShot({ id: crypto.randomUUID(), runId: (await t.repo.createDoneRun({ askedBy: 'k', product: 'shop', path: '/', request: { imported: true, set: 'showcase' } })).id, product: 'shop', path: '/', theme: 'dark', width: 1440, role: 'anon', height: 1, fullPage: false, bytes: 1, version: null, consoleErrors: 0, clipped: false, source: 'stand', set: 'showcase', original: 'webp', file: 'shots/x/y/z' });
    const live = await t.repo.insertShot({ id: crypto.randomUUID(), runId: (await t.call('key', 'POST', `/api/sets/${set.id}/shoot`, {})).json().runs[0].id, product: 'shop', path: '/', theme: 'dark', width: 1440, role: 'anon', height: 1, fullPage: false, bytes: 1, version: null, consoleErrors: 0, clipped: false, source: 'live', set: 'showcase', original: 'png', file: 'shots/x/y/w' });
    const ids = async (q: string) => (await t.call('key', 'GET', `/api/shots?set=showcase&${q}`)).json().shots.map((s: { id: string }) => s.id);
    expect(await ids('source=stand')).toEqual([stand.id]);
    expect(await ids('source=live')).toEqual([live.id]);
  });
});

describe('the queue cap', () => {
  it('429 QUEUE_FULL on a shoot and on a set past 200 queued runs', async () => {
    const t = app();
    const set = (await t.call('key', 'POST', '/api/sets', body())).json().set;
    for (let i = 0; i < LIMITS.queuedMax - 1; i += 1) await t.repo.createRun({ askedBy: 'k', product: 'shop', path: '/', request: {} });
    // 199 queued: one more shot fits, a two-page set does not.
    const full = await t.call('key', 'POST', `/api/sets/${set.id}/shoot`, {});
    expect([full.statusCode, full.json()]).toEqual([429, { code: 'QUEUE_FULL' }]);
    expect((await t.call('key', 'POST', '/api/shots', { product: 'shop' })).statusCode).toBe(202);
    const over = await t.call('key', 'POST', '/api/shots', { product: 'shop' });
    expect([over.statusCode, over.json()]).toEqual([429, { code: 'QUEUE_FULL' }]);
  });
});

describe('changed filter and difference', () => {
  const png = (width: number, color: string) => sharp({ create: { width, height: 20, channels: 3, background: color } }).png().toBuffer();
  async function store(t: ReturnType<typeof app>, image: Buffer, changed: number | null = null) {
    const run = await t.repo.createRun({ askedBy: 'k', product: 'shop', path: '/', request: {} });
    const id = crypto.randomUUID();
    const { file, bytes } = await t.store.saveShot({ id, product: 'shop' }, image);
    const shot = await t.repo.insertShot({ id, runId: run.id, product: 'shop', path: '/', theme: 'dark', width: 1440, role: 'anon', height: 20, fullPage: false, bytes, version: null, consoleErrors: 0, clipped: false, source: 'live', set: null, original: 'png', file });
    await t.repo.setChanged(id, changed);
    return shot;
  }

  it('?changed=1 lists only shots above 0.001', async () => {
    const t = app();
    const quiet = await store(t, await png(30, '#000'), 0.0005);
    const loud = await store(t, await png(30, '#fff'), 0.4);
    await store(t, await png(30, '#fff'), null);
    expect((await t.call('key', 'GET', '/api/shots?changed=1')).json().shots.map((s: { id: string }) => s.id)).toEqual([loud.id]);
    expect((await t.call('key', 'GET', '/api/shots')).json().shots).toHaveLength(3);
    expect(quiet.id).toBeTruthy();
  });

  it('diff: 404 NO_PREVIOUS without a previous', async () => {
    const t = app();
    const only = await store(t, await png(30, '#000'));
    const response = await t.call('key', 'GET', `/api/shots/${only.id}/diff`);
    expect([response.statusCode, response.json()]).toEqual([404, { code: 'NO_PREVIOUS' }]);
  });

  it('diff: a PNG of the shot’s size with the changed pixels flat-coloured', async () => {
    const t = app();
    await store(t, await png(30, '#000000'));
    const second = await store(t, await png(30, '#ffffff'));
    const response = await t.call('key', 'GET', `/api/shots/${second.id}/diff`);
    expect(response.statusCode).toBe(200);
    expect(response.headers['content-type']).toBe('image/png');
    const { data, info } = await sharp(response.rawPayload).raw().toBuffer({ resolveWithObject: true });
    expect([info.width, info.height]).toEqual([30, 20]);
    expect([...data.subarray(0, 3)]).toEqual([255, 40, 90]);
  });

  it('diff: another size has nothing to compare, NO_PREVIOUS', async () => {
    const t = app();
    await store(t, await png(30, '#000'));
    const second = await store(t, await png(40, '#000'));
    expect((await t.call('key', 'GET', `/api/shots/${second.id}/diff`)).json()).toEqual({ code: 'NO_PREVIOUS' });
  });
});

describe('MCP sets', () => {
  const rpc = (t: ReturnType<typeof app>, name: string, args: object) =>
    t.server.inject({ method: 'POST', url: '/mcp', headers: { authorization: `Bearer ${mcpKey}` }, payload: { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } } });

  it('list_sets and shoot_set (no wait) make one run per page asked by key:mcp', async () => {
    const t = app();
    await t.call('key', 'POST', '/api/sets', body());
    const list = JSON.parse((await rpc(t, 'list_sets', {})).json().result.content[0].text);
    expect(list.sets.map((s: { name: string }) => s.name)).toEqual(['home']);
    const shot = JSON.parse((await rpc(t, 'shoot_set', { name: 'home', wait: false })).json().result.content[0].text);
    expect(shot.runs).toHaveLength(2);
    expect(shot.runs[0]).toMatchObject({ askedBy: 'key:mcp', request: { set: 'home' } });
    const missing = (await rpc(t, 'shoot_set', { name: 'nope', wait: false })).json().result;
    expect(missing).toMatchObject({ isError: true, content: [{ text: expect.stringMatching(/^not_found/) }] });
  });
  it('shoot refuses QUEUE_FULL past the cap, as the API does', async () => {
    const t = app();
    for (let i = 0; i < LIMITS.queuedMax - 1; i += 1) await t.repo.createRun({ askedBy: 'k', product: 'shop', path: '/', request: {} });
    const last = (await rpc(t, 'shoot', { product: 'shop', wait: false })).json().result;
    expect(last.isError).toBeFalsy();
    const over = (await rpc(t, 'shoot', { product: 'shop', wait: false })).json().result;
    expect(over).toMatchObject({ isError: true, content: [{ text: expect.stringMatching(/^QUEUE_FULL/) }] });
  });

  it('a batch past 10 messages is refused whole; a batch within it is answered in order and capped like single calls', async () => {
    const t = app();
    const call = (id: number) => ({ jsonrpc: '2.0', id, method: 'tools/call', params: { name: 'shoot', arguments: { product: 'shop', wait: false } } });
    const batch = (n: number) => t.server.inject({ method: 'POST', url: '/mcp', headers: { authorization: `Bearer ${mcpKey}` }, payload: Array.from({ length: n }, (_, i) => call(i + 1)) });
    const tooBig = await batch(11);
    expect(tooBig.statusCode).toBe(400);
    expect(tooBig.json()).toMatchObject({ error: { code: -32600 } });
    expect((await t.repo.queuedCount())).toBe(0);
    for (let i = 0; i < LIMITS.queuedMax - 2; i += 1) await t.repo.createRun({ askedBy: 'k', product: 'shop', path: '/', request: {} });
    const answers = (await batch(4)).json() as { id: number; result: { isError?: boolean; content: { text: string }[] } }[];
    expect(answers.map((a) => a.id)).toEqual([1, 2, 3, 4]);
    expect(answers.map((a) => Boolean(a.result.isError))).toEqual([false, false, true, true]);
    expect(await t.repo.queuedCount()).toBe(LIMITS.queuedMax);
  });
});

// Who carries `audit` and who sends it.
describe('audit through the API and MCP', () => {
  const audit = {
    profile: { cpu: 1, latencyMs: 0 },
    a11y: { pass: true, axe: '4.14.1', counts: { critical: 0, serious: 0, moderate: 0, minor: 0 }, rules: [] },
    vitals: { lcpMs: 900, cls: 0, ttfbMs: 80, longTasks: { count: 0, totalMs: 0 } },
    console: { errors: 0, first: [] },
    requests: { failed: 0, first: [] },
    js: { entry: 'https://shop.example.com/assets/index-a.js', entryBytes: 90_000, entryEncoding: 'br', totalBytes: 120_000, files: 3 },
    cache: { pass: true, checked: 4, ok: 4, bad: [] },
    errors: [],
  };
  const rpc = (server: ReturnType<typeof app>['server'], name: string, args: object) =>
    server.inject({ method: 'POST', url: '/mcp', headers: { authorization: `Bearer ${mcpKey}` }, payload: { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } } });
  const out = (r: { json(): { result: { content: { text: string }[] } } }) => JSON.parse(r.json().result.content[0]!.text);

  async function audited() {
    const t = app();
    const run = await t.repo.createRun({ askedBy: 'key:cli', product: 'shop', path: '/', request: { product: 'shop', path: '/', audit: true } });
    const png = await sharp({ create: { width: 4, height: 4, channels: 3, background: '#123456' } }).png().toBuffer();
    const id = '00000000-0000-4000-8000-000000000001';
    const { file, bytes } = await t.store.saveShot({ id, product: 'shop' }, png);
    await t.repo.insertShot({
      id, runId: run.id, product: 'shop', path: '/', theme: 'dark', width: 1440, height: 900, fullPage: false, role: 'anon', bytes,
      version: null, consoleErrors: 0, clipped: false, source: 'live', set: null, original: 'png', file, audit,
    });
    return { ...t, run, id };
  }

  it('one run and one shot carry the audit (HTTP and MCP); lists do not', async () => {
    const { call, server, run, id } = await audited();
    expect((await call('key', 'GET', `/api/runs/${run.id}`)).json().shots[0].audit).toEqual(audit);
    expect((await call('key', 'GET', `/api/shots/${id}`)).json().shot.audit).toEqual(audit);
    expect((await call('key', 'GET', '/api/shots')).json().shots[0]).not.toHaveProperty('audit');
    expect(out(await rpc(server, 'get_run', { id: run.id })).shots[0].audit).toEqual(audit);
    expect(out(await rpc(server, 'get_shot', { id })).shot.audit).toEqual(audit);
    expect(out(await rpc(server, 'list_shots', {})).shots[0]).not.toHaveProperty('audit');
  });

  it('audit: true reaches the run from POST /api/shots, a set shoot, MCP shoot and shoot_set', async () => {
    const { call, server } = app();
    expect((await call('key', 'POST', '/api/shots', { product: 'shop', audit: true })).json().run.request.audit).toBe(true);
    expect((await call('key', 'POST', '/api/shots', { product: 'shop' })).json().run.request).not.toHaveProperty('audit');
    const set = (await call('key', 'POST', '/api/sets', body())).json().set;
    const runs = (await call('key', 'POST', `/api/sets/${set.id}/shoot`, { audit: true })).json().runs;
    expect(runs.every((r: { request: { audit?: boolean } }) => r.request.audit === true)).toBe(true);
    expect(out(await rpc(server, 'shoot', { product: 'shop', audit: true, wait: false })).run.request.audit).toBe(true);
    const viaMcp = out(await rpc(server, 'shoot_set', { name: 'home', audit: true, wait: false })).runs;
    expect(viaMcp.every((r: { request: { audit?: boolean } }) => r.request.audit === true)).toBe(true);
    const plain = out(await rpc(server, 'shoot_set', { name: 'home', wait: false })).runs;
    expect(plain.every((r: { request: { audit?: boolean } }) => r.request.audit === undefined)).toBe(true);
  });
});
