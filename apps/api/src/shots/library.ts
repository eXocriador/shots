import { link, lstat, mkdir, readdir, rmdir, unlink } from 'node:fs/promises';
import { join } from 'node:path';
import type { Role, Source, Theme } from './types.js';

// DATA_DIR/library/<product>/<page>/<YYYY-MM-DD>_<HH-MM-SS>_<width>_<theme>[_signed][_stand-<set>].webp, UTC:
// a readable view of the store for the Files app. Each entry is a hard link to the stored WebP, so it costs no space.
// Nothing reads from here: the rows and the store stay the truth, and a lost library is rebuilt by `backfill`.

export interface LibraryShot {
  product: string;
  path: string;
  theme: Theme;
  width: number;
  role: Role;
  source: Source;
  set: string | null;
  createdAt: string;
}

const UNSAFE = /[^a-z0-9._-]/g;
const PAGE_MAX = 80;
/** A name collision tries `-2` … this. */
const SUFFIX_MAX = 100;

/** The page folder: `home` for `/`, else the path without its leading slash, `/` → `_`, unsafe → `-`, at most 80. */
export function pageName(path: string): string {
  const bare = path.replace(/^\/+/, '');
  if (!bare) return 'home';
  // A leading dot would hide the folder or climb out of the product (`.`, `..`).
  const page = bare.toLowerCase().replaceAll('/', '_').replace(UNSAFE, '-').replace(/^\./, '-').slice(0, PAGE_MAX);
  return page;
}

/** The file name without a collision suffix and extension. */
export function entryName(shot: LibraryShot): string {
  const at = shot.createdAt.slice(0, 19).replace('T', '_').replaceAll(':', '-');
  const parts = [at, String(shot.width), shot.theme];
  if (shot.role === 'signed') parts.push('signed');
  if (shot.source === 'stand') parts.push(`stand-${(shot.set ?? 'none').toLowerCase().replace(UNSAFE, '-')}`);
  return parts.join('_');
}

const missing = (error: unknown) => (error as NodeJS.ErrnoException).code === 'ENOENT';

async function list(dir: string): Promise<string[]> {
  try {
    return await readdir(dir);
  } catch (error) {
    if (missing(error)) return [];
    throw error;
  }
}

export function createLibrary(root: string) {
  return {
    root,

    /** Links `source` (the stored WebP) under its readable name; returns the entry, or the existing one of the same file. */
    async link(source: string, shot: LibraryShot): Promise<string> {
      const { ino } = await lstat(source);
      const dir = join(root, shot.product, pageName(shot.path));
      const base = entryName(shot);
      let made = false;
      for (let n = 1; n <= SUFFIX_MAX; n += 1) {
        const entry = join(dir, `${base}${n === 1 ? '' : `-${n}`}.webp`);
        try {
          await link(source, entry);
          return entry;
        } catch (error) {
          const code = (error as NodeJS.ErrnoException).code;
          // A prune of the last entry may remove the folder between these two calls: make it and try the same name.
          if (code === 'ENOENT' && !made) {
            await mkdir(dir, { recursive: true });
            made = true;
            n -= 1;
            continue;
          }
          if (code !== 'EEXIST') throw error;
          if ((await lstat(entry)).ino === ino) return entry;
        }
      }
      throw new Error('library: no free name');
    },

    /** Removes the product's entries of inode `ino`, then the folders left empty. */
    async drop(product: string, ino: number): Promise<void> {
      const productDir = join(root, product);
      for (const page of await list(productDir)) {
        const pageDir = join(productDir, page);
        for (const name of await list(pageDir)) {
          const entry = join(pageDir, name);
          const stat = await lstat(entry).catch(() => null);
          if (stat?.isFile() && stat.ino === ino) await unlink(entry).catch(() => undefined);
        }
        // Not empty, or a link landed meanwhile: the folder stays.
        await rmdir(pageDir).catch(() => undefined);
      }
      await rmdir(productDir).catch(() => undefined);
    },

    /** Every linked inode; an entry whose store file is gone (one link left) is removed on the way. */
    async scan(): Promise<Set<number>> {
      const seen = new Set<number>();
      for (const product of await list(root)) {
        const productDir = join(root, product);
        for (const page of await list(productDir)) {
          const pageDir = join(productDir, page);
          for (const name of await list(pageDir)) {
            const entry = join(pageDir, name);
            const stat = await lstat(entry).catch(() => null);
            if (!stat?.isFile()) continue;
            if (stat.nlink < 2) await unlink(entry).catch(() => undefined);
            else seen.add(stat.ino);
          }
          await rmdir(pageDir).catch(() => undefined);
        }
        await rmdir(productDir).catch(() => undefined);
      }
      return seen;
    },
  };
}

export type Library = ReturnType<typeof createLibrary>;
