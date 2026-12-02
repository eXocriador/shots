import { createHash, randomUUID } from 'node:crypto';
import { NameTaken, type NewShot, type Repo, type SetInput, type VariantKey } from '../shots/repo.js';
import { LIMITS, type Run, type Shot, type ShotSet } from '../shots/types.js';

/** `shot_variant` of the migration, near enough for tests: the hash text differs from jsonb's, the shape does not. */
const variantOf = (fullPage: boolean, steps: unknown[] | undefined) =>
  (fullPage ? 'full' : 'view') + (steps?.length ? `:s${steps.length}-${createHash('md5').update(JSON.stringify(steps)).digest('hex').slice(0, 8)}` : '');

/** The queue's view of the repo in memory, for tests that need no Postgres. */
export function memoryRepo(products: { id: string; name: string; hosts: string[] }[]) {
  const runs = new Map<string, Run>();
  const shots: (Shot & { file: string; original: 'png' | 'webp' })[] = [];
  const sets = new Map<string, ShotSet>();
  let tick = 0;
  const now = () => new Date(Date.UTC(2026, 10, 21, 12, 0, 0, tick++)).toISOString();

  const repo = {
    products: async () => products,
    createRun: async (r: Pick<Run, 'askedBy' | 'product' | 'path' | 'request'>) => {
      const run: Run = { id: randomUUID(), createdAt: now(), state: 'queued', error: null, errorDetail: null, attempts: 0, startedAt: null, finishedAt: null, ...r };
      runs.set(run.id, run);
      return run;
    },
    createDoneRun: async (r: Pick<Run, 'askedBy' | 'product' | 'path' | 'request'>) => {
      const at = now();
      const run: Run = { id: randomUUID(), createdAt: at, state: 'done', error: null, errorDetail: null, attempts: 0, startedAt: at, finishedAt: at, ...r };
      runs.set(run.id, run);
      return run;
    },
    shot: async (id: string) => shots.find((s) => s.id === id) ?? null,
    allShots: async () => [...shots],
    shots: async (o: { product?: string; source?: string; set?: string; changed?: boolean; anonLiveOnly?: boolean; limit: number }) =>
      shots
        .filter(
          (s) =>
            (!o.product || s.product === o.product) &&
            (!o.source || s.source === o.source) &&
            (!o.set || s.set === o.set) &&
            (!o.changed || (s.changed ?? 0) > LIMITS.changedMin) &&
            (!o.anonLiveOnly || (s.role === 'anon' && s.source === 'live')),
        )
        .reverse()
        .slice(0, o.limit)
        // Lists leave the audit out, as the SQL does.
        .map(({ audit: _audit, ...rest }) => rest),
    previous: async (s: Shot) =>
      shots
        .filter((x) => x.createdAt < s.createdAt && x.product === s.product && x.path === s.path && x.theme === s.theme && x.width === s.width && x.role === s.role && x.source === s.source && x.variant === s.variant)
        .at(-1) ?? null,
    run: async (id: string) => runs.get(id) ?? null,
    runs: async (o: { active: boolean; limit: number }) =>
      [...runs.values()].filter((r) => !o.active || r.state === 'queued' || r.state === 'running').reverse().slice(0, o.limit),
    shotsOfRun: async (runId: string) => shots.filter((s) => s.runId === runId),
    claim: async (id: string) => {
      const run = runs.get(id);
      if (!run || run.state !== 'queued') return null;
      Object.assign(run, { state: 'running', startedAt: now(), attempts: run.attempts + 1 });
      return { ...run };
    },
    retake: async (id: string) => {
      const run = runs.get(id);
      if (run?.state === 'running') run.attempts += 1;
    },
    finish: async (id: string, state: 'done' | 'failed', error: string | null, detail: string | null = null) => {
      const run = runs.get(id);
      if (run?.state === 'running') Object.assign(run, { state, error, errorDetail: detail, finishedAt: now() });
    },
    requeue: async (ids: string[]) => {
      let n = 0;
      for (const id of ids) {
        const run = runs.get(id);
        if (run?.state !== 'running') continue;
        Object.assign(run, { state: 'queued', startedAt: null });
        n += 1;
      }
      return n;
    },
    recoverRunning: async () => {
      let requeued = 0;
      let failed = 0;
      for (const run of runs.values()) {
        if (run.state !== 'running') continue;
        if (run.attempts < LIMITS.attempts) {
          Object.assign(run, { state: 'queued', startedAt: null });
          requeued += 1;
        } else {
          Object.assign(run, { state: 'failed', error: 'RESTARTED', finishedAt: now() });
          failed += 1;
        }
      }
      return { requeued, failed };
    },
    queued: async () => [...runs.values()].filter((r) => r.state === 'queued').map((r) => r.id),
    insertShot: async (s: NewShot) => {
      const { steps, ...rest } = s;
      const shot = { ...rest, audit: rest.audit ?? null, variant: variantOf(s.fullPage, steps), pinned: false, changed: null, createdAt: now() };
      shots.push(shot);
      return shot;
    },
    setChanged: async (id: string, changed: number | null) => {
      const shot = shots.find((s) => s.id === id);
      if (shot) shot.changed = changed;
    },
    queuedCount: async () => [...runs.values()].filter((r) => r.state === 'queued').length,
    sets: async () => [...sets.values()].sort((a, b) => a.name.localeCompare(b.name)),
    set: async (id: string) => sets.get(id) ?? null,
    createSet: async (s: SetInput) => {
      if ([...sets.values()].some((x) => x.name === s.name)) throw new NameTaken();
      const at = now();
      const set: ShotSet = { id: randomUUID(), ...s, createdAt: at, updatedAt: at, lastRunAt: null };
      sets.set(set.id, set);
      return set;
    },
    updateSet: async (id: string, s: SetInput) => {
      const old = sets.get(id);
      if (!old) return null;
      if ([...sets.values()].some((x) => x.id !== id && x.name === s.name)) throw new NameTaken();
      const set = { ...old, ...s, updatedAt: now() };
      sets.set(id, set);
      return set;
    },
    deleteSet: async (id: string) => sets.delete(id),
    touchSet: async (id: string) => {
      const set = sets.get(id);
      if (set) set.lastRunAt = now();
    },
    prune: async (_key: VariantKey, _keep: number) => [] as string[],
  };
  return { repo: repo as unknown as Repo, runs, shots, sets };
}
