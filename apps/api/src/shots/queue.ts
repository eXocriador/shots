import { randomUUID } from 'node:crypto';
import type { BrowserPool } from './browser.js';
import type { Capture, CaptureResult, StorageState } from './capture.js';
import { changedShare } from './diff.js';
import type { Repo } from './repo.js';
import type { Store } from './store.js';
import { allowedHosts, resolveTarget } from './targets.js';
import { LIMITS, RunError, type Product, type Role, type Run, type RunErrorCode, type ShootRequest, type Shot, type Theme } from './types.js';

// Runs one after another, `concurrency` at a time; the variants of one run go in sequence. A run is all or
// nothing: shots are written only after every variant came out right. A transient failure (the page, a step, the
// browser, the clock) is tried once more from the start; a run in hand at shutdown goes back to the queue.

/** Failures worth a second attempt: a slow page, a step that raced the page, a browser that went away. */
const RETRY = new Set<RunErrorCode>(['TIMEOUT', 'NAVIGATION_FAILED', 'STEP_FAILED', 'BROWSER_UNAVAILABLE']);

export interface Robot {
  stateFor(product: Product): Promise<StorageState>;
  forget(product: string): Promise<void>;
}

export interface QueueDeps {
  repo: Repo;
  store: Store;
  capture: Capture;
  browser: Pick<BrowserPool, 'idle'>;
  robot: Robot;
  /** The identity provider's host, where a stale robot session lands; `null` when the products sign in on their own pages. */
  signInHost: string | null;
  /** A JSON endpoint on each product whose `{user: null}` means signed out; `null`: not checked. */
  checkPath?: string | null;
  log: (event: string, fields: Record<string, unknown>) => void;
  concurrency?: number;
  /** Pause before a second attempt; tests set 0. */
  retryMs?: number;
  /** Take nothing before `recover()` (the process at boot); tests start at once. */
  gated?: boolean;
}

type Captured = { theme: Theme; width: number; result: CaptureResult };

export function createQueue(deps: QueueDeps) {
  const { repo, store, capture, browser, robot, signInHost, log } = deps;
  const checkPath = deps.checkPath ?? null;
  const concurrency = deps.concurrency ?? LIMITS.concurrency;
  const retryMs = deps.retryMs ?? 2_000;
  const pending: string[] = [];
  const seen = new Set<string>();
  /** Runs in hand now. */
  const inHand = new Set<string>();
  let active = 0;
  let drained: (() => void)[] = [];
  /** Nothing is taken before boot recovery: a run claimed earlier would be failed as left over from the old process. */
  let started = !deps.gated;
  /** SIGTERM: nothing new is taken, and a run still in hand writes nothing (it is queued again). */
  let stopping = false;

  /** The share of pixels that differ from the previous shot of the variant; never fails the run. */
  async function markChanged(shot: Shot): Promise<void> {
    try {
      const previous = await repo.previous(shot);
      const before = previous ? await repo.shot(previous.id) : null;
      const now = await repo.shot(shot.id);
      if (!before || !now) return;
      const changed = await changedShare(store.fileOf(before.file, before.original), store.fileOf(now.file, now.original));
      await repo.setChanged(shot.id, changed);
    } catch (error) {
      log('changed_failed', { shot: shot.id, err: error instanceof Error ? error.message : String(error) });
    }
  }

  async function shoot(run: Run): Promise<void> {
    if ('imported' in run.request) throw new RunError('NAVIGATION_FAILED', 'an import is never queued');
    const request: ShootRequest & { set?: string } = run.request;
    const rows = await repo.products();
    const products: Product[] = rows.map((p) => ({ ...p, signed: false }));
    const target = resolveTarget(request, products);
    const product = products.find((p) => p.id === target.product)!;
    const allowed = allowedHosts(products);
    const role: Role = request.role ?? 'anon';
    const signed = role === 'signed';
    let state: StorageState | null = signed ? await robot.stateFor(product) : null;
    let renewed = false;

    const captured: Captured[] = [];
    for (const theme of request.themes ?? ['dark']) {
      for (const width of request.widths ?? [1440]) {
        const job = {
          url: target.url,
          theme,
          width,
          fullPage: request.fullPage ?? false,
          waitFor: request.waitFor,
          steps: request.steps,
          state,
          allowed,
          product: product.id,
          ...(signed && signInHost ? { signInHost } : {}),
          ...(signed && checkPath ? { checkPath } : {}),
          ...(request.audit ? { audit: true } : {}),
        };
        let result = await capture(job);
        if (result.signedOut) {
          // One fresh sign-in per run; a second "signed out" means the robot has no way in.
          if (renewed) throw new RunError('SIGN_IN_FAILED', 'the robot is signed out after a fresh sign-in');
          renewed = true;
          await robot.forget(product.id);
          state = await robot.stateFor(product);
          result = await capture({ ...job, state });
          if (result.signedOut) throw new RunError('SIGN_IN_FAILED', 'the robot is signed out after a fresh sign-in');
        }
        captured.push({ theme, width, result });
      }
    }

    if (stopping) throw new Stopped();
    for (const { theme, width, result } of captured) {
      const id = randomUUID();
      const { file, bytes } = await store.saveShot({ id, product: product.id }, result.png);
      const shot = await repo.insertShot({
        id,
        runId: run.id,
        product: product.id,
        path: target.path,
        theme,
        width,
        height: result.height,
        fullPage: request.fullPage ?? false,
        role,
        source: 'live',
        set: request.set ?? null,
        original: 'png',
        bytes,
        version: result.version,
        consoleErrors: result.consoleErrors,
        clipped: result.clipped,
        file,
        steps: request.steps,
        audit: result.audit ?? null,
      });
      await store.link({ ...shot, file, original: 'png' }).catch((error: unknown) => log('library_link_failed', { shot: id, err: String(error) }));
      await markChanged(shot);
      await store.prune(repo, { product: product.id, path: target.path, theme, width, role, source: 'live', variant: shot.variant }, LIMITS.keep);
    }
  }

  async function work(id: string): Promise<void> {
    const run = await repo.claim(id);
    if (!run) return;
    const began = Date.now();
    let attempts = run.attempts;
    for (;;) {
      try {
        await shoot(run);
        await repo.finish(id, 'done', null);
        log('run_done', { run: id, product: run.product, attempts, ms: Date.now() - began });
        return;
      } catch (error) {
        if (error instanceof Stopped) return;
        const code: RunErrorCode = error instanceof RunError ? error.code : 'NAVIGATION_FAILED';
        const detail = error instanceof Error ? error.message : String(error);
        if (!(error instanceof RunError)) log('run_crashed', { run: id, err: detail });
        if (RETRY.has(code) && attempts < LIMITS.attempts && !stopping) {
          log('run_retry', { run: id, product: run.product, code, detail, attempts });
          await new Promise((done) => setTimeout(done, retryMs));
          await repo.retake(id);
          attempts += 1;
          continue;
        }
        if (stopping) return; // queued again by stop(); the next process tries it
        const said = detail === code ? null : attempts > 1 ? `${detail} (tried ${attempts} times)` : detail;
        await repo.finish(id, 'failed', code, said);
        log('run_failed', { run: id, product: run.product, code, detail, attempts, ms: Date.now() - began });
        return;
      }
    }
  }

  function pump(): void {
    while (started && !stopping && active < concurrency && pending.length) {
      const id = pending.shift()!;
      active += 1;
      inHand.add(id);
      void work(id)
        .catch((error: unknown) => log('queue_error', { run: id, err: error instanceof Error ? error.message : String(error) }))
        .finally(() => {
          active -= 1;
          inHand.delete(id);
          seen.delete(id);
          pump();
        });
    }
    if (active === 0 && (pending.length === 0 || stopping)) {
      browser.idle();
      const waiting = drained;
      drained = [];
      for (const done of waiting) done();
    }
  }

  return {
    enqueue(runId: string): void {
      if (seen.has(runId)) return;
      seen.add(runId);
      pending.push(runId);
      pump();
    },
    /** At boot: `running` rows died with the old process and are queued again (or failed); then the queue starts. */
    async recover(): Promise<void> {
      const { requeued, failed } = await repo.recoverRunning();
      if (requeued || failed) log('runs_restarted', { requeued, failed });
      for (const id of await repo.queued()) this.enqueue(id);
      started = true;
      pump();
    },
    /** Resolves when nothing runs and nothing waits (tests, shutdown). */
    idle(): Promise<void> {
      if (active === 0 && (pending.length === 0 || stopping)) return Promise.resolve();
      return new Promise((resolve) => drained.push(resolve));
    },
    /**
     * SIGTERM: takes nothing new, gives the runs in hand `ms` to finish, then puts the rest back in the queue for the
     * next process. Queued runs stay queued.
     */
    async stop(ms: number = LIMITS.drainMs): Promise<void> {
      stopping = true;
      let timer: NodeJS.Timeout | undefined;
      await Promise.race([this.idle(), new Promise<void>((done) => (timer = setTimeout(done, ms)))]);
      clearTimeout(timer);
      const left = [...inHand];
      if (left.length) log('runs_requeued', { count: await repo.requeue(left) });
    },
  };
}

/** A run abandoned at shutdown: it writes nothing and is not finished. */
class Stopped extends Error {}

export type Queue = ReturnType<typeof createQueue>;
