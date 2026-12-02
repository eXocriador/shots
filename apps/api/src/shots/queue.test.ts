import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import sharp from 'sharp';
import { describe, expect, it } from 'vitest';
import { memoryRepo } from '../testing/memory-repo.js';
import type { Capture, CaptureJob, CaptureResult } from './capture.js';
import { createQueue, type Robot } from './queue.js';
import { createStore } from './store.js';
import { RunError } from './types.js';

const products = [{ id: 'shop', name: 'shop', hosts: ['shop.example.com'] }];
const png = await sharp({ create: { width: 4, height: 4, channels: 3, background: '#123456' } }).png().toBuffer();
const good: CaptureResult = { png, height: 900, clipped: false, consoleErrors: 0, finalUrl: 'https://shop.example.com/', signedOut: false, version: 'abc' };
const robot: Robot = { stateFor: async () => ({ cookies: [], origins: [] }), forget: async () => undefined };

function setup(capture: (job: CaptureJob) => Promise<CaptureResult>, over: Partial<Robot> = {}, queueOver: { gated?: boolean } = {}) {
  const { repo, runs, shots } = memoryRepo(products);
  const store = createStore(mkdtempSync(join(tmpdir(), 'shots-')));
  const idle: number[] = [];
  const events: string[] = [];
  const queue = createQueue({
    repo,
    store,
    capture: capture as Capture,
    browser: { idle: () => void idle.push(Date.now()) },
    robot: { ...robot, ...over },
    signInHost: 'id.example.com',
    log: (event) => void events.push(event),
    retryMs: 0,
    ...queueOver,
  });
  const ask = (request: object) => repo.createRun({ askedBy: 'key:cli', product: 'shop', path: '/', request: { product: 'shop', path: '/', ...request } });
  return { queue, runs, shots, ask, idle, events };
}

describe('the queue', () => {
  it('runs every variant, stores them, and leaves the browser idle', async () => {
    const t = setup(async () => good);
    const run = await t.ask({ themes: ['light', 'dark'], widths: [390, 1440] });
    t.queue.enqueue(run.id);
    await t.queue.idle();
    expect(t.runs.get(run.id)).toMatchObject({ state: 'done', error: null });
    expect(t.shots.map((s) => `${s.theme}-${s.width}`)).toEqual(['light-390', 'light-1440', 'dark-390', 'dark-1440']);
    expect(t.idle.length).toBeGreaterThan(0);
  });

  it('BROWSER_UNAVAILABLE twice fails that run with its reason, the next queued run still starts', async () => {
    // Two runs go at once: the first one's width is the one that fails.
    const t = setup(async (job) => {
      if (job.width === 390) throw new RunError('BROWSER_UNAVAILABLE', 'shots-browser went away');
      return good;
    });
    const first = await t.ask({ widths: [390] });
    const second = await t.ask({ widths: [1440] });
    t.queue.enqueue(first.id);
    t.queue.enqueue(second.id);
    await t.queue.idle();
    expect(t.runs.get(first.id)).toMatchObject({
      state: 'failed',
      error: 'BROWSER_UNAVAILABLE',
      errorDetail: 'shots-browser went away (tried 2 times)',
      attempts: 2,
    });
    expect(t.runs.get(second.id)).toMatchObject({ state: 'done' });
  });

  it('a transient failure is tried once more from the start, and the run is done', async () => {
    let calls = 0;
    const t = setup(async () => {
      calls += 1;
      if (calls === 2) throw new RunError('STEP_FAILED', 'step 1 (click "#go"): Timeout 5000ms exceeded.');
      return good;
    });
    const run = await t.ask({ widths: [390, 1440] });
    t.queue.enqueue(run.id);
    await t.queue.idle();
    expect(t.runs.get(run.id)).toMatchObject({ state: 'done', attempts: 2, error: null });
    expect(calls).toBe(4);
    expect(t.shots).toHaveLength(2);
    expect(t.events).toContain('run_retry');
  });

  it('LEFT_ALLOWED_HOSTS and SIGN_IN_FAILED are never tried again', async () => {
    let calls = 0;
    const t = setup(async () => {
      calls += 1;
      throw new RunError('LEFT_ALLOWED_HOSTS', 'left the allowed hosts for https://evil.test/');
    });
    const run = await t.ask({});
    t.queue.enqueue(run.id);
    await t.queue.idle();
    expect(calls).toBe(1);
    expect(t.runs.get(run.id)).toMatchObject({ state: 'failed', errorDetail: 'left the allowed hosts for https://evil.test/' });
  });

  it('gated: nothing runs before recover()', async () => {
    let calls = 0;
    const t = setup(async () => (calls++, good), {}, { gated: true });
    const run = await t.ask({});
    t.queue.enqueue(run.id);
    await new Promise((r) => setTimeout(r, 20));
    expect(calls).toBe(0);
    expect(t.runs.get(run.id)).toMatchObject({ state: 'queued' });
    await t.queue.recover();
    await t.queue.idle();
    expect(t.runs.get(run.id)).toMatchObject({ state: 'done' });
  });

  it('stop(): a run in hand past the grace goes back to the queue and writes nothing', async () => {
    let release!: () => void;
    const t = setup(() => new Promise<CaptureResult>((done) => (release = () => done(good))));
    const run = await t.ask({});
    const next = await t.ask({});
    t.queue.enqueue(run.id);
    t.queue.enqueue(next.id);
    await new Promise((r) => setTimeout(r, 10));
    await t.queue.stop(20);
    expect(t.runs.get(run.id)).toMatchObject({ state: 'queued', startedAt: null });
    release();
    await new Promise((r) => setTimeout(r, 20));
    expect(t.shots).toHaveLength(0);
    expect(t.runs.get(run.id)).toMatchObject({ state: 'queued' });
  });

  it('a run is all or nothing: LEFT_ALLOWED_HOSTS on the second variant stores nothing', async () => {
    let calls = 0;
    const t = setup(async () => {
      calls += 1;
      if (calls === 2) throw new RunError('LEFT_ALLOWED_HOSTS');
      return good;
    });
    const run = await t.ask({ widths: [390, 1440] });
    t.queue.enqueue(run.id);
    await t.queue.idle();
    expect(t.runs.get(run.id)).toMatchObject({ state: 'failed', error: 'LEFT_ALLOWED_HOSTS' });
    expect(t.shots).toHaveLength(0);
  });

  it('two runs at a time, never three', async () => {
    let running = 0;
    let peak = 0;
    const t = setup(async () => {
      running += 1;
      peak = Math.max(peak, running);
      await new Promise((r) => setTimeout(r, 20));
      running -= 1;
      return good;
    });
    for (let i = 0; i < 5; i += 1) t.queue.enqueue((await t.ask({})).id);
    await t.queue.idle();
    expect(peak).toBe(2);
  });

  it('recover(): a running row with attempts left runs again, one without is RESTARTED, queued ones run', async () => {
    const t = setup(async () => good);
    const stale = await t.ask({});
    Object.assign(t.runs.get(stale.id)!, { state: 'running', attempts: 1 });
    const dead = await t.ask({});
    Object.assign(t.runs.get(dead.id)!, { state: 'running', attempts: 2 });
    const waiting = await t.ask({});
    await t.queue.recover();
    await t.queue.idle();
    expect(t.runs.get(stale.id)).toMatchObject({ state: 'done', attempts: 2 });
    expect(t.runs.get(dead.id)).toMatchObject({ state: 'failed', error: 'RESTARTED' });
    expect(t.runs.get(waiting.id)).toMatchObject({ state: 'done' });
  });

  it('steps and full page are variants of their own: each compares with its own previous shot', async () => {
    const t = setup(async () => good);
    for (const request of [{}, { steps: [{ click: '#open' }] }, { fullPage: true }, {}]) {
      t.queue.enqueue((await t.ask(request)).id);
      await t.queue.idle();
    }
    expect(t.shots.map((s) => s.variant.replace(/-[0-9a-f]{8}$/, ''))).toEqual(['view', 'view:s1', 'full', 'view']);
    expect(t.shots.map((s) => s.changed)).toEqual([null, null, null, 0]);
  });

  it('signed: a stale state is re-made once, then the shot is stored', async () => {
    let captures = 0;
    let signIns = 0;
    const t = setup(
      async (job) => {
        captures += 1;
        expect(job.signInHost).toBe('id.example.com');
        return captures === 1 ? { ...good, signedOut: true, png: Buffer.alloc(0) } : good;
      },
      { stateFor: async () => (signIns++, { cookies: [], origins: [] }) },
    );
    const run = await t.ask({ role: 'signed' });
    t.queue.enqueue(run.id);
    await t.queue.idle();
    expect(t.runs.get(run.id)).toMatchObject({ state: 'done' });
    expect(signIns).toBe(2);
    expect(t.shots).toHaveLength(1);
  });

  it('signed: still signed out after a fresh sign-in is SIGN_IN_FAILED and nothing is stored', async () => {
    const t = setup(async () => ({ ...good, signedOut: true, png: Buffer.alloc(0) }));
    const run = await t.ask({ role: 'signed' });
    t.queue.enqueue(run.id);
    await t.queue.idle();
    expect(t.runs.get(run.id)).toMatchObject({ state: 'failed', error: 'SIGN_IN_FAILED' });
    expect(t.shots).toHaveLength(0);
  });

  it('signed: a robot that cannot sign in fails SIGN_IN_FAILED before the browser is asked', async () => {
    let captures = 0;
    const t = setup(
      async () => (captures++, good),
      { stateFor: async () => Promise.reject(new RunError('SIGN_IN_FAILED')) },
    );
    const run = await t.ask({ role: 'signed' });
    t.queue.enqueue(run.id);
    await t.queue.idle();
    expect(t.runs.get(run.id)).toMatchObject({ state: 'failed', error: 'SIGN_IN_FAILED' });
    expect(captures).toBe(0);
  });
  describe('changed', () => {
    const image = (width: number, height: number, background: string) => sharp({ create: { width, height, channels: 3, background } }).png().toBuffer();
    const twice = async (first: Buffer, second: Buffer) => {
      const frames = [first, second];
      const t = setup(async () => ({ ...good, png: frames.shift()! }));
      for (let i = 0; i < 2; i += 1) {
        t.queue.enqueue((await t.ask({})).id);
        await t.queue.idle();
      }
      return t;
    };

    it('the first shot has no previous: null', async () => {
      const t = await twice(await image(40, 40, '#123456'), await image(40, 40, '#123456'));
      expect(t.shots[0]!.changed).toBeNull();
    });

    it('identical bytes: 0', async () => {
      const a = await image(40, 40, '#123456');
      const t = await twice(a, a);
      expect(t.shots[1]!.changed).toBe(0);
    });

    it('a changed image: above 0', async () => {
      const t = await twice(await image(40, 40, '#000000'), await image(40, 40, '#ffffff'));
      expect(t.shots[1]!.changed).toBe(1);
    });

    it('another width: null, and the run is still done', async () => {
      const t = await twice(await image(40, 40, '#000000'), await image(50, 40, '#000000'));
      expect(t.shots[1]!.changed).toBeNull();
      expect([...t.runs.values()].map((r) => r.state)).toEqual(['done', 'done']);
    });

    it('a page that grew: the shared rows compare, the new rows count as changed', async () => {
      const t = await twice(await image(40, 40, '#000000'), await image(40, 50, '#000000'));
      expect(t.shots[1]!.changed).toBeCloseTo(10 / 50, 5);
      expect([...t.runs.values()].map((r) => r.state)).toEqual(['done', 'done']);
    });

    it('an unreadable previous file never fails the run', async () => {
      const t = setup(async () => ({ ...good, png: await image(10, 10, '#000') }));
      t.queue.enqueue((await t.ask({})).id);
      await t.queue.idle();
      t.shots[0]!.file = 'shots/shop/gone/missing';
      t.queue.enqueue((await t.ask({})).id);
      await t.queue.idle();
      expect(t.shots[1]!.changed).toBeNull();
      expect([...t.runs.values()].map((r) => r.state)).toEqual(['done', 'done']);
    });
  });

  it('a run of a set stores its shots under the set name', async () => {
    const t = setup(async () => good);
    const run = await t.ask({ set: 'home' });
    t.queue.enqueue(run.id);
    await t.queue.idle();
    expect(t.shots.map((x) => [x.set, x.source])).toEqual([['home', 'live']]);
  });
});

describe('the queue and the audit', () => {
  const measured = { profile: { cpu: 4, latencyMs: 120 }, a11y: null, vitals: null, console: { errors: 0, first: [] }, requests: { failed: 0, first: [] },
    js: { entry: null, entryBytes: null, entryEncoding: null, totalBytes: 0, files: 0 }, cache: { pass: null, checked: 0, ok: 0, bad: [] }, errors: [] };

  it('an audit run asks every capture for it and stores each one with its shot', async () => {
    const jobs: CaptureJob[] = [];
    const t = setup(async (job) => (jobs.push(job), { ...good, ...(job.audit ? { audit: { ...measured, profile: { cpu: job.width < 600 ? 4 : 1, latencyMs: 0 } } } : {}) }));
    const run = await t.ask({ widths: [390, 1440], audit: true });
    t.queue.enqueue(run.id);
    await t.queue.idle();
    expect(jobs.map((j) => j.audit)).toEqual([true, true]);
    expect(t.shots.map((s) => s.audit?.profile.cpu)).toEqual([4, 1]);
  });

  it('a plain run asks for no audit and stores none', async () => {
    const jobs: CaptureJob[] = [];
    const t = setup(async (job) => (jobs.push(job), good));
    const run = await t.ask({ widths: [390] });
    t.queue.enqueue(run.id);
    await t.queue.idle();
    expect(jobs[0]!.audit).toBeUndefined();
    expect(t.shots[0]!.audit).toBeNull();
  });
});
