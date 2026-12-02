import type { Pool } from 'pg';
import { LIMITS } from './types.js';
import type { Product, Role, Run, RunRequest, RunState, SetPage, Shot, ShotAudit, ShotSet, Source, Theme } from './types.js';

// All SQL of the product. Times leave as ISO strings, ids as text.

const RUN = `id::text, created_at AS "createdAt", asked_by AS "askedBy", product, path, request, state, error,
  error_detail AS "errorDetail", attempts, started_at AS "startedAt", finished_at AS "finishedAt"`;
const SHOT = `id::text, run_id::text AS "runId", product, path, theme, width, height, full_page AS "fullPage", role, bytes,
  version, console_errors AS "consoleErrors", clipped, pinned, source, set_name AS "set", variant, changed, created_at AS "createdAt"`;
/** One run or one shot: the audit rides along. Lists leave it out. */
const SHOT_AUDIT = `${SHOT}, audit`;
const SET_COLS = `id::text, name, pages, themes, widths, full_page AS "fullPage", role, created_at AS "createdAt", updated_at AS "updatedAt",
  last_run_at AS "lastRunAt"`;
const set = (r: Record<string, unknown>): ShotSet => ({
  ...(r as unknown as ShotSet),
  createdAt: iso(r.createdAt)!,
  updatedAt: iso(r.updatedAt)!,
  lastRunAt: iso(r.lastRunAt),
});

export interface SetInput {
  name: string;
  pages: SetPage[];
  themes: Theme[];
  widths: number[];
  fullPage: boolean;
  role: Role;
}

/** A set name that is already taken. */
export class NameTaken extends Error {}
const taken = (error: unknown): boolean => typeof error === 'object' && error !== null && (error as { code?: string }).code === '23505';

const iso = (v: unknown): string | null => (v instanceof Date ? v.toISOString() : typeof v === 'string' ? v : null);
const run = (r: Record<string, unknown>): Run => ({
  ...(r as unknown as Run),
  createdAt: iso(r.createdAt)!,
  startedAt: iso(r.startedAt),
  finishedAt: iso(r.finishedAt),
});
const shot = (r: Record<string, unknown>): Shot => ({ ...(r as unknown as Shot), createdAt: iso(r.createdAt)! });

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** An id from a URL: anything else is "not found", never a SQL cast error. */
export const isId = (id: string): boolean => UUID.test(id);

export interface NewShot {
  id: string;
  runId: string;
  product: string;
  path: string;
  theme: Theme;
  width: number;
  height: number;
  fullPage: boolean;
  role: Role;
  bytes: number;
  version: string | null;
  consoleErrors: number;
  clipped: boolean;
  source: Source;
  set: string | null;
  /** Which format is on disk from the start; the other is made on demand. */
  original: 'png' | 'webp';
  file: string;
  /** Steps taken before the picture: with fullPage they make the variant (`shot_variant` in SQL). */
  steps?: unknown[] | undefined;
  /** The live audit, when the run asked for it. */
  audit?: ShotAudit | null | undefined;
}

export interface VariantKey {
  product: string;
  path: string;
  theme: Theme;
  width: number;
  role: Role;
  source: Source;
  variant: string;
}

export function createRepo(pool: Pool) {
  const q = async <T extends Record<string, unknown>>(sql: string, params: unknown[] = []) => (await pool.query<T>(sql, params)).rows;

  return {
    async products(): Promise<Omit<Product, 'signed'>[]> {
      return q<{ id: string; name: string; hosts: string[] }>('SELECT id, name, hosts FROM products ORDER BY id');
    },

    /** The whole list at once: what `PUT /api/products` sends is the truth. */
    async replaceProducts(list: { id: string; name: string; hosts: string[] }[]): Promise<number> {
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        await client.query('DELETE FROM products');
        for (const p of list) await client.query('INSERT INTO products (id, name, hosts) VALUES ($1, $2, $3)', [p.id, p.name, p.hosts]);
        await client.query('COMMIT');
        return list.length;
      } catch (error) {
        await client.query('ROLLBACK').catch(() => undefined);
        throw error;
      } finally {
        client.release();
      }
    },

    async createRun(r: { askedBy: string; product: string; path: string; request: RunRequest }): Promise<Run> {
      const [row] = await q(`INSERT INTO runs (asked_by, product, path, request) VALUES ($1, $2, $3, $4) RETURNING ${RUN}`, [
        r.askedBy,
        r.product,
        r.path,
        JSON.stringify(r.request),
      ]);
      return run(row!);
    },

    /** An import: the run is born done. */
    async createDoneRun(r: { askedBy: string; product: string; path: string; request: RunRequest }): Promise<Run> {
      const [row] = await q(
        `INSERT INTO runs (asked_by, product, path, request, state, started_at, finished_at)
         VALUES ($1, $2, $3, $4, 'done', now(), now()) RETURNING ${RUN}`,
        [r.askedBy, r.product, r.path, JSON.stringify(r.request)],
      );
      return run(row!);
    },

    async run(id: string): Promise<Run | null> {
      if (!isId(id)) return null;
      const [row] = await q(`SELECT ${RUN} FROM runs WHERE id = $1`, [id]);
      return row ? run(row) : null;
    },

    async runs(o: { active: boolean; limit: number }): Promise<Run[]> {
      const where = o.active ? "WHERE state IN ('queued', 'running')" : '';
      return (await q(`SELECT ${RUN} FROM runs ${where} ORDER BY created_at DESC, id DESC LIMIT $1`, [o.limit])).map(run);
    },

    /** queued → running, one more attempt; null when somebody else took it or it is gone. */
    async claim(id: string): Promise<Run | null> {
      const [row] = await q(
        `UPDATE runs SET state = 'running', started_at = now(), attempts = attempts + 1 WHERE id = $1 AND state = 'queued' RETURNING ${RUN}`,
        [id],
      );
      return row ? run(row) : null;
    },

    /** Another attempt of a running run counts as taken again. */
    async retake(id: string): Promise<void> {
      await q("UPDATE runs SET attempts = attempts + 1 WHERE id = $1 AND state = 'running'", [id]);
    },

    async finish(id: string, state: Extract<RunState, 'done' | 'failed'>, error: string | null, detail: string | null = null): Promise<void> {
      await q("UPDATE runs SET state = $2, error = $3, error_detail = $4, finished_at = now() WHERE id = $1 AND state = 'running'", [
        id,
        state,
        error,
        detail === null ? null : detail.slice(0, LIMITS.errorDetail),
      ]);
    },

    /** A run in hand at shutdown goes back to the queue: the next process takes it from the start. */
    async requeue(ids: string[]): Promise<number> {
      if (!ids.length) return 0;
      return (await q("UPDATE runs SET state = 'queued', started_at = NULL WHERE id = ANY($1::uuid[]) AND state = 'running' RETURNING id", [ids])).length;
    },

    /**
     * At boot a run left `running` died with the old process: queued again while it has attempts left, failed
     * `RESTARTED` after that (a page that kills the process must not kill it forever).
     */
    async recoverRunning(): Promise<{ requeued: number; failed: number }> {
      const requeued = await q(
        "UPDATE runs SET state = 'queued', started_at = NULL WHERE state = 'running' AND attempts < $1 RETURNING id",
        [LIMITS.attempts],
      );
      const failed = await q(
        `UPDATE runs SET state = 'failed', error = 'RESTARTED', error_detail = 'the service restarted while the run was in hand, on every attempt',
           finished_at = now() WHERE state = 'running' RETURNING id`,
      );
      return { requeued: requeued.length, failed: failed.length };
    },

    async queued(): Promise<string[]> {
      return (await q<{ id: string }>("SELECT id::text FROM runs WHERE state = 'queued' ORDER BY created_at, id")).map((r) => r.id);
    },

    async insertShot(s: NewShot): Promise<Shot> {
      const [row] = await q(
        `INSERT INTO shots (id, run_id, product, path, theme, width, height, full_page, role, bytes, version, console_errors, clipped, file,
                            source, set_name, original, variant, audit)
         VALUES ($14, $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $15, $16, $17, shot_variant($7, $18::jsonb), $19::jsonb) RETURNING ${SHOT_AUDIT}`,
        [
          s.runId,
          s.product,
          s.path,
          s.theme,
          s.width,
          s.height,
          s.fullPage,
          s.role,
          s.bytes,
          s.version,
          s.consoleErrors,
          s.clipped,
          s.file,
          s.id,
          s.source,
          s.set,
          s.original,
          s.steps?.length ? JSON.stringify(s.steps) : null,
          s.audit ? JSON.stringify(s.audit) : null,
        ],
      );
      return shot(row!);
    },

    async shotsOfRun(runId: string): Promise<Shot[]> {
      if (!isId(runId)) return [];
      return (await q(`SELECT ${SHOT_AUDIT} FROM shots WHERE run_id = $1 ORDER BY theme, width`, [runId])).map(shot);
    },

    async shots(o: {
      product?: string | undefined;
      path?: string | undefined;
      source?: Source | undefined;
      set?: string | undefined;
      before?: string | undefined;
      /** Only shots with `changed` above the threshold. */
      changed?: boolean | undefined;
      /** What a `member` may read: live shots of the anon role. */
      anonLiveOnly?: boolean | undefined;
      limit: number;
    }): Promise<Shot[]> {
      const where: string[] = [];
      const params: unknown[] = [];
      const add = (sql: string, value: unknown) => {
        params.push(value);
        where.push(sql.replace('?', `$${params.length}`));
      };
      if (o.product) add('product = ?', o.product);
      if (o.path) add('path = ?', o.path);
      if (o.source) add('source = ?', o.source);
      if (o.set) add('set_name = ?', o.set);
      if (o.before) add('created_at < ?', o.before);
      if (o.changed) add('changed > ?', LIMITS.changedMin);
      if (o.anonLiveOnly) where.push("role = 'anon' AND source = 'live'");
      params.push(o.limit);
      const sql = `SELECT ${SHOT} FROM shots ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY created_at DESC, id DESC LIMIT $${params.length}`;
      return (await q(sql, params)).map(shot);
    },

    async shot(id: string): Promise<(Shot & { file: string; original: 'png' | 'webp' }) | null> {
      if (!isId(id)) return null;
      const [row] = await q(`SELECT ${SHOT_AUDIT}, file, original FROM shots WHERE id = $1`, [id]);
      return row ? { ...shot(row), file: String(row.file), original: row.original === 'webp' ? 'webp' : 'png' } : null;
    },

    /** Every shot with its file, oldest first: the library backfill. */
    async allShots(): Promise<(Shot & { file: string; original: 'png' | 'webp' })[]> {
      const rows = await q(`SELECT ${SHOT}, file, original FROM shots ORDER BY created_at, id`);
      return rows.map((row) => ({ ...shot(row), file: String(row.file), original: row.original === 'webp' ? 'webp' : 'png' }));
    },

    /** The shot before this one of the same variant: product, path, theme, width, role, source and `variant`. */
    async previous(s: Shot): Promise<Shot | null> {
      const [row] = await q(
        `SELECT ${SHOT} FROM shots WHERE product = $1 AND path = $2 AND theme = $3 AND width = $4 AND role = $5 AND source = $8
           AND variant = $9 AND (created_at, id) < ($6, $7::uuid) ORDER BY created_at DESC, id DESC LIMIT 1`,
        [s.product, s.path, s.theme, s.width, s.role, s.createdAt, s.id, s.source, s.variant],
      );
      return row ? shot(row) : null;
    },

    /** Written once, after the shot is stored. */
    async setChanged(id: string, changed: number | null): Promise<void> {
      await q('UPDATE shots SET changed = $2 WHERE id = $1', [id, changed]);
    },

    async queuedCount(): Promise<number> {
      return Number((await q<{ n: string }>("SELECT count(*) AS n FROM runs WHERE state = 'queued'"))[0]!.n);
    },

    async sets(): Promise<ShotSet[]> {
      return (await q(`SELECT ${SET_COLS} FROM sets ORDER BY name`)).map(set);
    },

    async set(id: string): Promise<ShotSet | null> {
      if (!isId(id)) return null;
      const [row] = await q(`SELECT ${SET_COLS} FROM sets WHERE id = $1`, [id]);
      return row ? set(row) : null;
    },

    /** Throws NameTaken on a duplicate name. */
    async createSet(s: SetInput): Promise<ShotSet> {
      try {
        const [row] = await q(
          `INSERT INTO sets (name, pages, themes, widths, full_page, role) VALUES ($1, $2, $3, $4, $5, $6) RETURNING ${SET_COLS}`,
          [s.name, JSON.stringify(s.pages), JSON.stringify(s.themes), JSON.stringify(s.widths), s.fullPage, s.role],
        );
        return set(row!);
      } catch (error) {
        throw taken(error) ? new NameTaken() : error;
      }
    },

    /** null when there is no such set; throws NameTaken when the new name belongs to another set. */
    async updateSet(id: string, s: SetInput): Promise<ShotSet | null> {
      if (!isId(id)) return null;
      try {
        const [row] = await q(
          `UPDATE sets SET name = $2, pages = $3, themes = $4, widths = $5, full_page = $6, role = $7, updated_at = now()
           WHERE id = $1 RETURNING ${SET_COLS}`,
          [id, s.name, JSON.stringify(s.pages), JSON.stringify(s.themes), JSON.stringify(s.widths), s.fullPage, s.role],
        );
        return row ? set(row) : null;
      } catch (error) {
        throw taken(error) ? new NameTaken() : error;
      }
    },

    async deleteSet(id: string): Promise<boolean> {
      if (!isId(id)) return false;
      return (await q('DELETE FROM sets WHERE id = $1 RETURNING id', [id])).length === 1;
    },

    async touchSet(id: string): Promise<void> {
      await q('UPDATE sets SET last_run_at = now() WHERE id = $1', [id]);
    },

    async pin(id: string, pinned: boolean): Promise<boolean> {
      if (!isId(id)) return false;
      return (await q('UPDATE shots SET pinned = $2 WHERE id = $1 RETURNING id', [id, pinned])).length === 1;
    },

    async deleteShot(id: string): Promise<string | null> {
      if (!isId(id)) return null;
      const [row] = await q<{ file: string }>('DELETE FROM shots WHERE id = $1 RETURNING file', [id]);
      return row?.file ?? null;
    },

    /** Deletes the unpinned shots of the variant past the newest `keep` unpinned ones; returns the files to remove. */
    async prune(key: VariantKey, keep: number): Promise<string[]> {
      const rows = await q<{ file: string }>(
        `DELETE FROM shots WHERE id IN (
           SELECT id FROM shots WHERE product = $1 AND path = $2 AND theme = $3 AND width = $4 AND role = $5 AND source = $7
             AND variant = $8 AND NOT pinned
           ORDER BY created_at DESC, id DESC OFFSET $6
         ) RETURNING file`,
        [key.product, key.path, key.theme, key.width, key.role, keep, key.source, key.variant],
      );
      return rows.map((r) => r.file);
    },
  };
}

export type Repo = ReturnType<typeof createRepo>;
