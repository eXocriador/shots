import { existsSync } from 'node:fs';
import { lstat, mkdir, rename, rm, writeFile } from 'node:fs/promises';
import { dirname, join, resolve, sep } from 'node:path';
import sharp from 'sharp';
import { createLibrary, type LibraryShot } from './library.js';
import type { Repo, VariantKey } from './repo.js';

// Files: DATA_DIR/shots/<product>/<yyyy-mm>/<id>.png and .webp, plus <id>.thumb.webp once a strip asked for it.
// The row keeps the path without the extension. DATA_DIR/library is a readable view of the WebPs (library.ts).

/** A strip's frame: 640 px wide, a tall page cut to its top. */
const THUMB = { width: 640, height: 1400 } as const;

const PRODUCT = /^[a-z0-9][a-z0-9-]{0,62}$/;
const ID = /^[0-9a-f-]{36}$/;

export function createStore(dataDir: string) {
  const root = resolve(dataDir);
  const library = createLibrary(join(root, 'library'));
  /** The absolute file of a stored path; refuses anything that would leave DATA_DIR. */
  const fileOf = (file: string, format: 'png' | 'webp'): string => {
    const full = resolve(root, `${file}.${format}`);
    if (!full.startsWith(root + sep)) throw new Error('file outside DATA_DIR');
    return full;
  };

  return {
    root,
    fileOf,
    library,

    /** Writes the PNG original and a WebP (quality 82) beside it; `id` is the shot's future row id. */
    async saveShot(shot: { id: string; product: string; at?: Date }, png: Buffer): Promise<{ file: string; bytes: number }> {
      if (!PRODUCT.test(shot.product) || !ID.test(shot.id)) throw new Error('bad shot key');
      const month = (shot.at ?? new Date()).toISOString().slice(0, 7);
      const file = join('shots', shot.product, month, shot.id);
      const webp = await sharp(png).webp({ quality: 82 }).toBuffer();
      await mkdir(dirname(fileOf(file, 'png')), { recursive: true });
      await writeFile(fileOf(file, 'png'), png, { mode: 0o640 });
      await writeFile(fileOf(file, 'webp'), webp, { mode: 0o640 });
      return { file, bytes: png.length };
    },

    /** An imported image as it came (PNG or WebP); the other format is made on the first ask. */
    async saveOriginal(shot: { id: string; product: string; at?: Date }, image: Buffer, format: 'png' | 'webp'): Promise<{ file: string; bytes: number }> {
      if (!PRODUCT.test(shot.product) || !ID.test(shot.id)) throw new Error('bad shot key');
      const file = join('shots', shot.product, (shot.at ?? new Date()).toISOString().slice(0, 7), shot.id);
      await mkdir(dirname(fileOf(file, format)), { recursive: true });
      await writeFile(fileOf(file, format), image, { mode: 0o640 });
      return { file, bytes: image.length };
    },

    /** The file of a format, made from the original when it is not on disk yet; null when the original is gone too. */
    async ensure(shot: { file: string; original: 'png' | 'webp' }, format: 'png' | 'webp'): Promise<string | null> {
      const wanted = fileOf(shot.file, format);
      if (existsSync(wanted)) return wanted;
      const source = fileOf(shot.file, shot.original);
      if (format === shot.original || !existsSync(source)) return null;
      const image = sharp(source);
      const out = await (format === 'webp' ? image.webp({ quality: 82 }) : image.png()).toBuffer();
      const tmp = `${wanted}.${process.pid}.tmp`;
      await writeFile(tmp, out, { mode: 0o640 });
      await rename(tmp, wanted);
      return wanted;
    },

    /** The small WebP a strip draws, made from the original on the first ask; null when the original is gone. */
    async thumb(shot: { file: string; original: 'png' | 'webp' }): Promise<string | null> {
      const wanted = `${fileOf(shot.file, 'webp').slice(0, -'.webp'.length)}.thumb.webp`;
      if (existsSync(wanted)) return wanted;
      const source = fileOf(shot.file, shot.original);
      if (!existsSync(source)) return null;
      const meta = await sharp(source).metadata();
      const width = Math.min(THUMB.width, meta.width);
      const height = Math.round((meta.height * width) / meta.width);
      const small = sharp(source).resize({ width });
      const out = await (height > THUMB.height ? small.extract({ left: 0, top: 0, width, height: THUMB.height }) : small).webp({ quality: 78 }).toBuffer();
      // A strip may ask for the same thumb twice at once: each write has its own file.
      const tmp = `${wanted}.${process.pid}.${Math.random().toString(36).slice(2)}.tmp`;
      await writeFile(tmp, out, { mode: 0o640 });
      await rename(tmp, wanted);
      return wanted;
    },

    /** Links a stored shot into the library, making its WebP first when the original is a PNG import. */
    async link(shot: LibraryShot & { file: string; original: 'png' | 'webp' }): Promise<string | null> {
      const webp = await this.ensure(shot, 'webp');
      return webp ? library.link(webp, shot) : null;
    },

    /** Links every shot the library lacks; returns how many. Entries of files that are gone are dropped first. */
    async backfill(shots: (LibraryShot & { file: string; original: 'png' | 'webp' })[]): Promise<number> {
      const linked = await library.scan();
      let added = 0;
      for (const shot of shots) {
        // One unreadable file skips that shot, never the rest.
        try {
          const webp = await this.ensure(shot, 'webp');
          if (!webp || linked.has((await lstat(webp)).ino)) continue;
          await library.link(webp, shot);
          added += 1;
        } catch {
          continue;
        }
      }
      return added;
    },

    async remove(file: string): Promise<void> {
      // The library entry goes first: it is found by the WebP's inode.
      const product = file.split('/')[1];
      const ino = await lstat(fileOf(file, 'webp')).then((s) => s.ino, () => null);
      if (product && ino !== null) await library.drop(product, ino).catch(() => undefined);
      const thumb = `${fileOf(file, 'webp').slice(0, -'.webp'.length)}.thumb.webp`;
      await Promise.all([...(['png', 'webp'] as const).map((f) => fileOf(file, f)), thumb].map((path) => rm(path, { force: true })));
    },

    /** Keeps the newest 10 of a variant plus every pinned one; returns how many went. */
    async prune(repo: Repo, key: VariantKey, keep = 10): Promise<number> {
      const files = await repo.prune(key, keep);
      for (const file of files) await this.remove(file).catch(() => undefined);
      return files.length;
    },
  };
}

export type Store = ReturnType<typeof createStore>;
