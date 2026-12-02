import { existsSync, mkdtempSync, readdirSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import sharp from 'sharp';
import { describe, expect, it } from 'vitest';
import { memoryRepo } from '../testing/memory-repo.js';
import type { Repo } from './repo.js';
import { entryName, pageName, type LibraryShot } from './library.js';
import { createQueue } from './queue.js';
import { createStore } from './store.js';

const png = await sharp({ create: { width: 4, height: 4, channels: 3, background: '#123456' } }).png().toBuffer();
const webpImage = await sharp(png).webp().toBuffer();
const base: LibraryShot = { product: 'shop', path: '/', theme: 'dark', width: 1440, role: 'anon', source: 'live', set: null, createdAt: '2026-11-22T08:36:01.123Z' };

async function stored(store: ReturnType<typeof createStore>, over: Partial<LibraryShot> = {}) {
  const shot = { ...base, ...over, id: crypto.randomUUID() };
  const { file } = await store.saveShot({ id: shot.id, product: shot.product }, png);
  return { ...shot, file, original: 'png' as const };
}

const tree = (dir: string): string[] =>
  existsSync(dir) ? readdirSync(dir, { recursive: true, encoding: 'utf8' }).filter((p) => statSync(join(dir, p)).isFile()).sort() : [];

describe('library names', () => {
  it('a page folder per path', () => {
    expect(pageName('/')).toBe('home');
    expect(pageName('/map')).toBe('map');
    expect(pageName('/docs/guide/')).toBe('docs_guide_');
    expect(pageName('/files#media/photos')).toBe('files-media_photos');
    expect(pageName('/Search?q=a b&x=%20')).toBe('search-q-a-b-x--20');
    expect(pageName('/..')).toBe('-.');
    expect(pageName('/.hidden')).toBe('-hidden');
    expect(pageName(`/${'a/'.repeat(60)}`)).toHaveLength(80);
  });

  it('a file per shot: time, width, theme, then signed and stand set', () => {
    expect(entryName(base)).toBe('2026-11-22_08-36-01_1440_dark');
    expect(entryName({ ...base, theme: 'light', width: 390, role: 'signed' })).toBe('2026-11-22_08-36-01_390_light_signed');
    expect(entryName({ ...base, source: 'stand', set: 'showcase' })).toBe('2026-11-22_08-36-01_1440_dark_stand-showcase');
  });
});

describe('the library on disk', () => {
  it('links a stored shot as the same inode, a collision gets -2, a second link of the same file is a no-op', async () => {
    const store = createStore(mkdtempSync(join(tmpdir(), 'shots-')));
    const one = await stored(store, { path: '/map#layers' });
    const entry = (await store.link(one))!;
    expect(entry).toBe(join(store.root, 'library/shop/map-layers/2026-11-22_08-36-01_1440_dark.webp'));
    expect(statSync(entry).ino).toBe(statSync(store.fileOf(one.file, 'webp')).ino);
    expect(await store.link(one)).toBe(entry);
    const two = await stored(store, { path: '/map#layers' });
    expect(await store.link(two)).toBe(join(store.root, 'library/shop/map-layers/2026-11-22_08-36-01_1440_dark-2.webp'));
  });

  it('an imported PNG gets its WebP made and linked', async () => {
    const store = createStore(mkdtempSync(join(tmpdir(), 'shots-')));
    const id = crypto.randomUUID();
    const { file } = await store.saveOriginal({ id, product: 'shop' }, png, 'png');
    const entry = await store.link({ ...base, source: 'stand', set: 'showcase', path: '/showcase/1', file, original: 'png' });
    expect(entry).toBe(join(store.root, 'library/shop/showcase_1/2026-11-22_08-36-01_1440_dark_stand-showcase.webp'));
    expect(existsSync(store.fileOf(file, 'webp'))).toBe(true);
  });

  it('remove and prune unlink the entry and drop folders left empty', async () => {
    const store = createStore(mkdtempSync(join(tmpdir(), 'shots-')));
    const keep = await stored(store, { path: '/map' });
    const gone = await stored(store, { path: '/map', createdAt: '2026-11-22T09:00:00.000Z' });
    const pruned = await stored(store, { product: 'docs', path: '/week' });
    for (const s of [keep, gone, pruned]) await store.link(s);

    await store.remove(gone.file);
    expect(tree(join(store.root, 'library'))).toEqual(['docs/week/2026-11-22_08-36-01_1440_dark.webp', 'shop/map/2026-11-22_08-36-01_1440_dark.webp']);

    const repo = { prune: async () => [pruned.file] } as unknown as Repo;
    expect(await store.prune(repo, { product: 'docs', path: '/week', theme: 'dark', width: 1440, role: 'anon', source: 'live', variant: 'view' })).toBe(1);
    expect(existsSync(join(store.root, 'library/docs'))).toBe(false);
    expect(tree(join(store.root, 'library'))).toEqual(['shop/map/2026-11-22_08-36-01_1440_dark.webp']);
  });

  it('backfill links what is missing once, drops entries whose file is gone, and skips a shot without files', async () => {
    const store = createStore(mkdtempSync(join(tmpdir(), 'shots-')));
    const a = await stored(store, { path: '/a' });
    const b = await stored(store, { path: '/b', role: 'signed' });
    const stray = await stored(store, { path: '/stray' });
    await store.link(a);
    await store.link(stray);
    // The store file went without the library hearing of it.
    for (const f of ['png', 'webp'] as const) rmSync(store.fileOf(stray.file, f));
    const lost = { ...base, id: crypto.randomUUID(), path: '/lost', file: 'shots/shop/2026-11/00000000-0000-0000-0000-000000000000', original: 'png' as const };

    expect(await store.backfill([a, b, lost])).toBe(1);
    expect(await store.backfill([a, b, lost])).toBe(0);
    expect(tree(join(store.root, 'library'))).toEqual(['shop/a/2026-11-22_08-36-01_1440_dark.webp', 'shop/b/2026-11-22_08-36-01_1440_dark_signed.webp']);
  });

  it('the queue links every shot it stores', async () => {
    const { repo, shots } = memoryRepo([{ id: 'shop', name: 'shop', hosts: ['shop.example.com'] }]);
    const store = createStore(mkdtempSync(join(tmpdir(), 'shots-')));
    const queue = createQueue({
      repo,
      store,
      capture: (async () => ({ png, height: 900, clipped: false, consoleErrors: 0, finalUrl: 'https://shop.example.com/', signedOut: false, version: 'abc' })) as never,
      browser: { idle: () => undefined },
      robot: { stateFor: async () => ({ cookies: [], origins: [] }), forget: async () => undefined },
      signInHost: 'id.example.com',
      log: () => undefined,
    });
    const run = await repo.createRun({ askedBy: 'key:cli', product: 'shop', path: '/', request: { product: 'shop', path: '/', themes: ['light', 'dark'], widths: [390] } });
    queue.enqueue(run.id);
    await queue.idle();
    expect(shots).toHaveLength(2);
    expect(tree(join(store.root, 'library/shop/home'))).toHaveLength(2);
    for (const s of shots) {
      const ino = statSync(store.fileOf(s.file, 'webp')).ino;
      expect(tree(join(store.root, 'library/shop/home')).some((p) => statSync(join(store.root, 'library/shop/home', p)).ino === ino)).toBe(true);
    }
  });

  it('an imported WebP links as it came', async () => {
    const store = createStore(mkdtempSync(join(tmpdir(), 'shots-')));
    const id = crypto.randomUUID();
    const { file } = await store.saveOriginal({ id, product: 'shop' }, webpImage, 'webp');
    const entry = (await store.link({ ...base, file, original: 'webp' }))!;
    expect(statSync(entry).ino).toBe(statSync(store.fileOf(file, 'webp')).ino);
  });
});
