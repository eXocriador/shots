import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createAccountData } from './account-data.js';
import { freshDatabase, testDatabaseUrl } from './testing/db.js';

describe.skipIf(!testDatabaseUrl)('account data on Postgres', () => {
  let db: Awaited<ReturnType<typeof freshDatabase>>;
  let data: ReturnType<typeof createAccountData>;
  const ann = '11111111-1111-4111-8111-111111111111';
  const bob = '22222222-2222-4222-8222-222222222222';

  beforeAll(async () => {
    db = await freshDatabase();
    data = createAccountData(db.pool);
    for (const [id, email] of [[ann, 'ann@example.com'], [bob, 'bob@example.com']]) {
      await db.pool.query('INSERT INTO users (id, email, name, subject) VALUES ($1, $2, $2, $3)', [id, email, `sub-${email}`]);
      await db.pool.query(
        `INSERT INTO account_sessions (token_hash, user_id, level, refresh_token, expires_at)
         VALUES ('h' || $2::text, $1::uuid, 'member', '\\x00', now() + interval '1 day')`,
        [id, id],
      );
      await db.pool.query(`INSERT INTO runs (asked_by, product, path, request) VALUES ($1, 'shop', '/', '{}')`, [`owner:${id}`]);
    }
  });
  afterAll(async () => db?.drop());

  it('fails when a new table references users without ON DELETE CASCADE', async () => {
    const { rows } = await db.pool.query(
      `SELECT c.conrelid::regclass::text AS tbl FROM pg_constraint c
        WHERE c.contype = 'f' AND c.confrelid = 'users'::regclass AND c.confdeltype <> 'c'`,
    );
    expect(rows).toEqual([]);
  });

  it('exports only the person: the user row and their runs', async () => {
    const out = (await data.export('s', { userId: ann })) as { user: Record<string, unknown>; runs: unknown[] };
    expect(out.user).toMatchObject({ id: ann, email: 'ann@example.com' });
    expect(Object.keys(out.user)).not.toContain('subject');
    expect(out.runs).toHaveLength(1);
    expect(await data.export('s', { userId: null })).toEqual({ product: 'shots', user: null });
  });

  it('erases the person, keeps their run without the id, leaves the other person, and is idempotent', async () => {
    await data.erase('s', { userId: ann });
    await data.erase('s', { userId: ann });
    await data.erase('s', { userId: null });
    expect((await db.pool.query('SELECT 1 FROM users WHERE id = $1', [ann])).rowCount).toBe(0);
    expect((await db.pool.query('SELECT 1 FROM account_sessions WHERE user_id = $1', [ann])).rowCount).toBe(0);
    expect((await db.pool.query('SELECT 1 FROM runs WHERE asked_by = $1', [`owner:${ann}`])).rowCount).toBe(0);
    expect((await db.pool.query(`SELECT 1 FROM runs WHERE asked_by = 'owner:erased'`)).rowCount).toBe(1);
    expect((await db.pool.query('SELECT 1 FROM users WHERE id = $1', [bob])).rowCount).toBe(1);
    expect((await db.pool.query('SELECT 1 FROM runs WHERE asked_by = $1', [`owner:${bob}`])).rowCount).toBe(1);
    expect(((await data.export('s', { userId: bob })) as { runs: unknown[] }).runs).toHaveLength(1);
  });
});
