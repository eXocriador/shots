import type { Pool } from 'pg';

// The provider's erase and export (auth/account.ts). A person is their `users` row (sessions cascade) and
// the runs they asked for: `runs.asked_by` is `owner:<users.id>`. The screenshots show demo data and stay, and so do the
// runs, which lose the id (`owner:erased`) so the library still lists what was shot.

const ERASED = 'owner:erased';

export function createAccountData(pool: Pool) {
  return {
    /** Idempotent: `userId` null (no row here) is done. */
    async erase(_sub: string, { userId }: { userId: string | null }) {
      if (!userId) return;
      const db = await pool.connect();
      try {
        await db.query('BEGIN');
        await db.query('UPDATE runs SET asked_by = $2 WHERE asked_by = $1', [`owner:${userId}`, ERASED]);
        await db.query('DELETE FROM users WHERE id = $1', [userId]);
        await db.query('COMMIT');
      } catch (error) {
        await db.query('ROLLBACK').catch(() => {});
        throw error;
      } finally {
        db.release();
      }
    },

    /** The person's rows as JSON: the `users` row and the runs they asked for. */
    async export(_sub: string, { userId }: { userId: string | null }) {
      if (!userId) return { product: 'shots', user: null };
      const [user] = (await pool.query('SELECT id, email, name, created_at FROM users WHERE id = $1', [userId])).rows;
      if (!user) return { product: 'shots', user: null };
      const { rows: runs } = await pool.query(
        'SELECT id, created_at, product, path, request, state, error, started_at, finished_at FROM runs WHERE asked_by = $1 ORDER BY created_at',
        [`owner:${userId}`],
      );
      return { product: 'shots', user, runs };
    },
  };
}
