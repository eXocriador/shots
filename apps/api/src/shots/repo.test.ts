import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import sharp from 'sharp';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { freshDatabase, testDatabaseUrl } from '../testing/db.js';
import { createRepo, NameTaken, type Repo } from './repo.js';
import { createStore } from './store.js';

describe.skipIf(!testDatabaseUrl)('repo on Postgres', () => {
  let db: Awaited<ReturnType<typeof freshDatabase>>;
  let repo: Repo;
  const store = createStore(mkdtempSync(join(tmpdir(), 'shots-')));
  const key = { product: 'shop', path: '/map', theme: 'dark' as const, width: 1440, role: 'anon' as const, source: 'live' as const, variant: 'view' };

  beforeAll(async () => {
    db = await freshDatabase();
    repo = createRepo(db.pool);
  });
  afterAll(async () => db?.drop());

  it('replaces the product list as a whole', async () => {
    await repo.replaceProducts([{ id: 'a', name: 'A', hosts: ['a.test'] }]);
    expect(await repo.replaceProducts([{ id: 'shop', name: 'shop', hosts: ['shop.example.com'] }])).toBe(1);
    expect(await repo.products()).toEqual([{ id: 'shop', name: 'shop', hosts: ['shop.example.com'] }]);
  });

  it('claims a queued run once; boot queues it again while attempts last, then RESTARTED', async () => {
    const run = await repo.createRun({ askedBy: 'key:cli', product: 'shop', path: '/map', request: { product: 'shop', path: '/map' } });
    expect(run).toMatchObject({ state: 'queued', error: null, errorDetail: null, attempts: 0, request: { path: '/map' } });
    expect(await repo.claim(run.id)).toMatchObject({ state: 'running', attempts: 1 });
    expect(await repo.claim(run.id)).toBeNull();
    expect(await repo.runs({ active: true, limit: 10 })).toHaveLength(1);
    expect(await repo.recoverRunning()).toEqual({ requeued: 1, failed: 0 });
    expect(await repo.run(run.id)).toMatchObject({ state: 'queued', startedAt: null });
    await repo.claim(run.id);
    expect(await repo.recoverRunning()).toEqual({ requeued: 0, failed: 1 });
    expect(await repo.run(run.id)).toMatchObject({ state: 'failed', error: 'RESTARTED', attempts: 2 });
    expect(await repo.run('not-a-uuid')).toBeNull();
  });

  it('a failure keeps its detail; requeue gives a run in hand back', async () => {
    const run = await repo.createRun({ askedBy: 'key:cli', product: 'shop', path: '/', request: {} });
    await repo.claim(run.id);
    expect(await repo.requeue([run.id])).toBe(1);
    await repo.claim(run.id);
    await repo.retake(run.id);
    await repo.finish(run.id, 'failed', 'STEP_FAILED', `step 1 (click "#go"): ${'x'.repeat(700)}`);
    const done = (await repo.run(run.id))!;
    expect(done).toMatchObject({ state: 'failed', error: 'STEP_FAILED', attempts: 3 });
    expect(done.errorDetail).toHaveLength(600);
  });

  it('audit: stored as jsonb, read with one run or one shot, left out of lists; null without', async () => {
    const run = await repo.createRun({ askedBy: 'key:cli', product: 'docs', path: '/audit', request: { audit: true } });
    const base = { runId: run.id, product: 'docs', path: '/audit', theme: 'dark' as const, width: 390, role: 'anon' as const, height: 844, bytes: 1, version: null, consoleErrors: 0, clipped: false, source: 'live' as const, set: null, original: 'png' as const, fullPage: false };
    const audit = { profile: { cpu: 4, latencyMs: 120 }, a11y: null, vitals: { lcpMs: 1200, cls: 0.05, ttfbMs: 300, longTasks: { count: 2, totalMs: 180 } },
      console: { errors: 1, first: ['x'] }, requests: { failed: 0, first: [] }, js: { entry: null, entryBytes: null, entryEncoding: null, totalBytes: 0, files: 0 },
      cache: { pass: null, checked: 0, ok: 0, bad: [] }, errors: ['axe: no'] };
    const withAudit = await repo.insertShot({ ...base, id: crypto.randomUUID(), file: 'shots/docs/a/1', audit });
    const without = await repo.insertShot({ ...base, id: crypto.randomUUID(), file: 'shots/docs/a/2' });
    expect(withAudit.audit).toEqual(audit);
    expect(without.audit).toBeNull();
    expect((await repo.shot(withAudit.id))!.audit).toEqual(audit);
    expect((await repo.shotsOfRun(run.id)).map((s) => s.audit)).toEqual([audit, null]);
    expect((await repo.shots({ path: '/audit', limit: 5 }))[0]).not.toHaveProperty('audit');
  });

  it('variant: view or full, and the steps by count and hash; previous stays inside its variant', async () => {
    const steps = [{ click: '#open' }, { wait: 500 }];
    const run = await repo.createRun({ askedBy: 'key:cli', product: 'docs', path: '/v', request: { steps } });
    const base = { runId: run.id, product: 'docs', path: '/v', theme: 'dark' as const, width: 1440, role: 'anon' as const, height: 900, bytes: 1, version: null, consoleErrors: 0, clipped: false, source: 'live' as const, set: null, original: 'png' as const };
    const plain = await repo.insertShot({ ...base, id: crypto.randomUUID(), fullPage: false, file: 'shots/docs/v/1' });
    const stepped = await repo.insertShot({ ...base, id: crypto.randomUUID(), fullPage: false, steps, file: 'shots/docs/v/2' });
    const full = await repo.insertShot({ ...base, id: crypto.randomUUID(), fullPage: true, file: 'shots/docs/v/3' });
    const again = await repo.insertShot({ ...base, id: crypto.randomUUID(), fullPage: false, steps, file: 'shots/docs/v/4' });
    expect(plain.variant).toBe('view');
    expect(stepped.variant).toMatch(/^view:s2-[0-9a-f]{8}$/);
    expect(full.variant).toBe('full');
    expect(again.variant).toBe(stepped.variant);
    expect((await repo.previous(again))?.id).toBe(stepped.id);
    expect(await repo.previous(full)).toBeNull();
    // The backfill's text of the steps is the insert's: one function in SQL.
    const [row] = (await db.pool.query<{ v: string }>("SELECT shot_variant(false, request -> 'steps') AS v FROM runs WHERE id = $1", [run.id])).rows;
    expect(row!.v).toBe(stepped.variant);
  });

  it('previous, paging and prune: newest 10 plus pinned', async () => {
    const run = await repo.createRun({ askedBy: 'key:cli', product: 'shop', path: '/map', request: {} });
    const png = await sharp({ create: { width: 2, height: 2, channels: 3, background: '#000' } }).png().toBuffer();
    const ids: string[] = [];
    for (let i = 0; i < 13; i += 1) {
      const id = crypto.randomUUID();
      const { file, bytes } = await store.saveShot({ id, product: 'shop' }, png);
      await repo.insertShot({ id, runId: run.id, ...key, set: null, original: 'png', height: 900, fullPage: false, bytes, version: null, consoleErrors: 0, clipped: false, file });
      ids.push(id);
    }
    expect(await repo.pin(ids[0]!, true)).toBe(true);
    const newest = (await repo.shot(ids[12]!))!;
    expect((await repo.previous(newest))?.id).toBe(ids[11]);
    const page = await repo.shots({ product: 'shop', limit: 5 });
    expect(page.map((s) => s.id)).toEqual(ids.slice(8).reverse());
    const next = await repo.shots({ product: 'shop', before: page.at(-1)!.createdAt, limit: 5 });
    expect(next[0]?.id).not.toBe(page.at(-1)!.id);

    expect(await store.prune(repo, key, 10)).toBe(2);
    const left = (await repo.shots({ product: 'shop', limit: 60 })).map((s) => s.id);
    expect(left).toHaveLength(11);
    expect(left).toContain(ids[0]);
    expect(left).not.toContain(ids[1]);
    expect(left).not.toContain(ids[2]);
  });

  it('previous and retention keep live and stand apart; filters by source and set', async () => {
    const run = await repo.createDoneRun({ askedBy: 'key:cli', product: 'shop', path: '/', request: { imported: true, set: 'showcase' } });
    expect(run).toMatchObject({ state: 'done', request: { imported: true, set: 'showcase' } });
    const add = async (source: 'live' | 'stand') =>
      repo.insertShot({
        id: crypto.randomUUID(),
        runId: run.id,
        product: 'shop',
        path: '/',
        theme: 'light',
        width: 1440,
        role: 'anon',
        height: 900,
        fullPage: false,
        bytes: 1,
        version: null,
        consoleErrors: 0,
        clipped: false,
        source,
        set: source === 'stand' ? 'showcase' : null,
        original: source === 'stand' ? 'webp' : 'png',
        file: `shots/shop/x/${source}`,
      });
    const live = await add('live');
    const stand = await add('stand');
    const live2 = await add('live');
    expect(stand).toMatchObject({ source: 'stand', set: 'showcase' });
    expect(await repo.previous(stand)).toBeNull();
    expect((await repo.previous(live2))?.id).toBe(live.id);
    expect((await repo.shots({ source: 'stand', limit: 60 })).map((s) => s.id)).toEqual([stand.id]);
    expect((await repo.shots({ set: 'showcase', limit: 60 })).map((s) => s.id)).toEqual([stand.id]);
    expect(await repo.prune({ product: 'shop', path: '/', theme: 'light', width: 1440, role: 'anon', source: 'stand', variant: 'view' }, 0)).toEqual([`shots/shop/x/stand`]);
    expect((await repo.shots({ product: 'shop', path: '/', limit: 60 })).map((s) => s.id)).toEqual([live2.id, live.id]);
    expect((await repo.shot(live.id))?.original).toBe('png');
  });
  it('changed: stored once, filtered above 0.001, null counts as unchanged', async () => {
    const run = await repo.createRun({ askedBy: 'key:cli', product: 'shop', path: '/c', request: {} });
    const add = (path: string) =>
      repo.insertShot({ id: crypto.randomUUID(), runId: run.id, product: 'shop', path, theme: 'dark', width: 1440, role: 'anon', height: 900, fullPage: false, bytes: 1, version: null, consoleErrors: 0, clipped: false, source: 'live', set: null, original: 'png', file: `shots/shop/x/${path}` });
    const a = await add('/c1');
    const b = await add('/c2');
    const c = await add('/c3');
    expect(a.changed).toBeNull();
    await repo.setChanged(a.id, 0.0005);
    await repo.setChanged(b.id, 0.2);
    expect((await repo.shot(b.id))?.changed).toBe(0.2);
    expect((await repo.shots({ product: 'shop', changed: true, limit: 60 })).map((s) => s.id)).toEqual([b.id]);
    await repo.insertShot({ id: crypto.randomUUID(), runId: run.id, product: 'shop', path: '/signed', theme: 'dark', width: 1440, role: 'signed', height: 900, fullPage: false, bytes: 1, version: null, consoleErrors: 0, clipped: false, source: 'live', set: null, original: 'png', file: 'shots/shop/x/signed' });
    const visible = (await repo.shots({ product: 'shop', path: undefined, anonLiveOnly: true, limit: 60 })).map((s) => s.path);
    expect(visible).not.toContain('/signed');
    expect(c.id).toBeTruthy();
  });

  it('sets: unique names, update, delete, run time; queuedCount', async () => {
    const input = { name: 'home', pages: [{ product: 'shop', path: '/' }], themes: ['dark' as const], widths: [1440], fullPage: false, role: 'anon' as const };
    const one = await repo.createSet(input);
    expect(one).toMatchObject({ name: 'home', pages: [{ product: 'shop', path: '/' }], themes: ['dark'], widths: [1440], lastRunAt: null });
    await expect(repo.createSet(input)).rejects.toBeInstanceOf(NameTaken);
    const two = await repo.createSet({ ...input, name: 'map' });
    await expect(repo.updateSet(two.id, { ...input, name: 'home' })).rejects.toBeInstanceOf(NameTaken);
    expect(await repo.updateSet(one.id, { ...input, widths: [390] })).toMatchObject({ name: 'home', widths: [390] });
    expect(await repo.updateSet('00000000-0000-0000-0000-000000000000', input)).toBeNull();
    await repo.touchSet(one.id);
    expect((await repo.set(one.id))?.lastRunAt).not.toBeNull();
    expect((await repo.sets()).map((x) => x.name)).toEqual(['home', 'map']);
    expect(await repo.deleteSet(one.id)).toBe(true);
    expect(await repo.deleteSet(one.id)).toBe(false);
    expect(await repo.deleteSet('nope')).toBe(false);
    expect(await repo.queuedCount()).toBeGreaterThanOrEqual(0);
  });
});
