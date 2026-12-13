import { createHash, randomUUID, timingSafeEqual } from 'node:crypto';
import { createReadStream } from 'node:fs';
import sharp, { type Metadata } from 'sharp';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import type { AppAuth } from '../auth/index.js';
import { differencePng } from './diff.js';
import type { Queue } from './queue.js';
import { NameTaken, type Repo } from './repo.js';
import { parseOverride, parseSet, runsOf, SET_NAME } from './sets.js';
import type { Store } from './store.js';
import { isPublicName, parseShootRequest, resolveTarget, TargetRefused } from './targets.js';
import { LIMITS, type Level, type Product, type Shot, type Source } from './types.js';

// /api/* of the contract. Shots of live products are private: every route needs the session or the CLI key.

const digest = (v: string) => createHash('sha256').update(v).digest();
/** Constant-time `Bearer <key>` check; an empty key never matches. */
export const keyMatches = (header: string | undefined, key: string): boolean => {
  const given = /^Bearer (.+)$/.exec(header ?? '')?.[1] ?? '';
  return key.length > 0 && given.length > 0 && timingSafeEqual(digest(given), digest(key));
};

export interface RouteDeps {
  repo: Repo;
  queue: Pick<Queue, 'enqueue'>;
  store: Store;
  auth: AppAuth | null;
  apiKey: string;
  /** Whether the robot has a stored state for a product. */
  signed: (product: string) => boolean;
}

type Who = { askedBy: string; key: boolean; level: Level };

/** What the session says; a missing or unknown level is `member`, never higher. */
const levelOf = (level: unknown): Level => (level === 'owner' || level === 'admin' ? level : 'member');

const problem = (reply: FastifyReply, status: number, code: string) => reply.code(status).send({ code });

/** The path a hook judges: the matched route, since the router decodes `/%61pi/` while `request.url` stays raw. */
export const routedPath = (request: FastifyRequest): string => request.routeOptions.url ?? request.url.split('?')[0]!;

const productsBody = z.strictObject({
  products: z
    .array(
      z.strictObject({
        id: z.string().regex(/^[a-z0-9][a-z0-9-]{0,62}$/),
        name: z.string().min(1).max(100),
        hosts: z.array(z.string().max(253).refine(isPublicName, 'a public DNS name')).max(20),
      }),
    )
    .max(500)
    .refine((list) => new Set(list.map((p) => p.id)).size === list.length, 'product ids must be unique'),
});

/** The body of `PUT /api/products` (and of PRODUCTS_FILE), hosts lowercased and unique; `null` when malformed. */
export function parseProducts(body: unknown): { id: string; name: string; hosts: string[] }[] | null {
  const parsed = productsBody.safeParse(body);
  if (!parsed.success) return null;
  return parsed.data.products.map((p) => ({ ...p, hosts: [...new Set(p.hosts.map((h) => h.toLowerCase()))] }));
}

export function registerShotRoutes(app: FastifyInstance, deps: RouteDeps): void {
  const { repo, queue, store, auth } = deps;

  // Image bodies are read whole (8 MB at most) and checked by sharp in PUT /api/imports; no other route takes them.
  app.addContentTypeParser(['image/png', 'image/webp'], { parseAs: 'buffer', bodyLimit: LIMITS.importBytes }, (_request, body, done) => done(null, body));

  /** A Bearer header is the key and only the key: a wrong one never falls back to the cookie. */
  async function who(request: FastifyRequest): Promise<Who | null> {
    const header = request.headers.authorization;
    if (header !== undefined) return keyMatches(header, deps.apiKey) ? { askedBy: 'key:cli', key: true, level: 'admin' } : null;
    const principal = auth ? await auth.getPrincipal(request.headers) : null;
    return principal ? { askedBy: `owner:${principal.userId}`, key: false, level: levelOf(principal.level) } : null;
  }

  app.addHook('onRequest', async (request, reply) => {
    const path = routedPath(request);
    if (!path.startsWith('/api/') || path.startsWith('/api/account/') || path.startsWith('/api/admin/')) return;
    const found = await who(request);
    if (!found) return problem(reply, 401, 'signed-out');
    request.who = found;
  });

  const isMember = (request: FastifyRequest) => request.who!.level === 'member';
  /** A member reads live shots of the anon role only; anything else answers as if it did not exist. */
  const visible = (request: FastifyRequest, shot: Pick<Shot, 'role' | 'source'>) => !isMember(request) || (shot.role === 'anon' && shot.source === 'live');
  const forbidden = (reply: FastifyReply) => problem(reply, 403, 'FORBIDDEN');

  const products = async (): Promise<Product[]> => (await repo.products()).map((p) => ({ ...p, signed: deps.signed(p.id) }));

  app.post('/api/shots', async (request, reply) => {
    if (isMember(request)) return forbidden(reply);
    try {
      const shoot = parseShootRequest(request.body);
      const target = resolveTarget(shoot, await products());
      if ((await repo.queuedCount()) >= LIMITS.queuedMax) return problem(reply, 429, 'QUEUE_FULL');
      const run = await repo.createRun({ askedBy: request.who!.askedBy, product: target.product, path: target.path, request: shoot });
      queue.enqueue(run.id);
      return reply.code(202).send({ run });
    } catch (error) {
      if (error instanceof TargetRefused) return reply.code(400).send({ code: error.code });
      throw error;
    }
  });

  app.get<{ Params: { id: string } }>('/api/runs/:id', async (request, reply) => {
    const run = await repo.run(request.params.id);
    // A member's view of a run: only a plain anon shoot exists for them.
    if (!run || (isMember(request) && ('imported' in run.request || run.request.role === 'signed'))) return problem(reply, 404, 'not-found');
    return { run, shots: (await repo.shotsOfRun(run.id)).filter((s) => visible(request, s)) };
  });

  app.get<{ Querystring: { active?: string; limit?: string } }>('/api/runs', async (request, reply) => {
    if (isMember(request)) return forbidden(reply);
    const limit = clamp(request.query.limit, 30, LIMITS.runsMax);
    return { runs: await repo.runs({ active: request.query.active === '1', limit }) };
  });

  app.get<{ Querystring: { product?: string; path?: string; source?: string; set?: string; before?: string; changed?: string; limit?: string } }>('/api/shots', async (request, reply) => {
    const { product, path, before, source, set } = request.query;
    if (before !== undefined && Number.isNaN(Date.parse(before))) return problem(reply, 400, 'BAD_REQUEST');
    if (source !== undefined && source !== 'live' && source !== 'stand') return problem(reply, 400, 'BAD_REQUEST');
    if (set !== undefined && !SET.test(set)) return problem(reply, 400, 'BAD_REQUEST');
    const limit = clamp(request.query.limit, 24, LIMITS.shotsMax);
    const shots = await repo.shots({ product, path, source: source as Source | undefined, set, before, limit, changed: request.query.changed === '1', anonLiveOnly: isMember(request) });
    return { shots, next: shots.length === limit ? shots.at(-1)!.createdAt : null };
  });

  app.get<{ Params: { id: string } }>('/api/shots/:id', async (request, reply) => {
    const found = await repo.shot(request.params.id);
    if (!found || !visible(request, found)) return problem(reply, 404, 'not-found');
    const { file: _file, original: _original, ...shot } = found;
    return { shot, previous: await repo.previous(shot) };
  });

  app.get<{ Params: { id: string }; Querystring: { format?: string } }>('/api/shots/:id/file', async (request, reply) => {
    const format = request.query.format ?? 'webp';
    if (format !== 'webp' && format !== 'png' && format !== 'thumb') return problem(reply, 400, 'BAD_REQUEST');
    const found = await repo.shot(request.params.id);
    const path = found && visible(request, found) ? await (format === 'thumb' ? store.thumb(found) : store.ensure(found, format)) : null;
    if (!path) return problem(reply, 404, 'not-found');
    return reply
      .type(format === 'png' ? 'image/png' : 'image/webp')
      .header('cache-control', 'private, max-age=31536000, immutable')
      .header('content-disposition', `inline; filename="${found!.product}-${found!.width}-${found!.theme}.${format === 'thumb' ? 'webp' : format}"`)
      .header('x-content-type-options', 'nosniff')
      .send(createReadStream(path));
  });

  // The shot dimmed, differing pixels in one flat colour. "No previous" covers another size too: nothing to compare.
  app.get<{ Params: { id: string } }>('/api/shots/:id/diff', async (request, reply) => {
    const found = await repo.shot(request.params.id);
    if (!found || !visible(request, found)) return problem(reply, 404, 'not-found');
    const previous = await repo.previous(found);
    const previousFile = previous ? await repo.shot(previous.id) : null;
    const [a, b] = previousFile ? [store.fileOf(previousFile.file, previousFile.original), store.fileOf(found.file, found.original)] : [null, null];
    const png = a && b ? await differencePng(a, b) : null;
    if (!png) return problem(reply, 404, 'NO_PREVIOUS');
    return reply.type('image/png').header('cache-control', 'private, max-age=31536000, immutable').header('x-content-type-options', 'nosniff').send(png);
  });

  app.post<{ Params: { id: string } }>('/api/shots/:id/pin', async (request, reply) => {
    if (isMember(request)) return forbidden(reply);
    const body = z.strictObject({ pinned: z.boolean() }).safeParse(request.body);
    if (!body.success) return problem(reply, 400, 'BAD_REQUEST');
    if (!(await repo.pin(request.params.id, body.data.pinned))) return problem(reply, 404, 'not-found');
    return { ok: true };
  });

  app.delete<{ Params: { id: string } }>('/api/shots/:id', async (request, reply) => {
    if (isMember(request)) return forbidden(reply);
    const file = await repo.deleteShot(request.params.id);
    if (!file) return problem(reply, 404, 'not-found');
    await store.remove(file).catch(() => undefined);
    return { ok: true };
  });

  // A stand's shot, made outside the service: the image itself is the body. Key only, like PUT /api/products.
  app.put<{ Querystring: Record<string, string | undefined> }>('/api/imports', { bodyLimit: LIMITS.importBytes }, async (request, reply) => {
    if (!request.who!.key) return problem(reply, 403, 'key-only');
    const q = importQuery.safeParse(request.query);
    if (!q.success) return problem(reply, 400, 'BAD_REQUEST');
    const { product, path, theme, set, version } = q.data;
    if (!(await repo.products()).some((p) => p.id === product)) return problem(reply, 400, 'UNKNOWN_HOST');
    const type = (request.headers['content-type'] ?? '').split(';')[0]!.trim();
    const format = type === 'image/png' ? 'png' : type === 'image/webp' ? 'webp' : null;
    const body = request.body;
    if (!format || !Buffer.isBuffer(body) || body.length === 0) return problem(reply, 400, 'BAD_IMAGE');
    let meta: Metadata;
    try {
      meta = await sharp(body, { limitInputPixels: IMPORT_PIXELS }).metadata();
      // A header alone is not an image: the whole file must decode.
      await sharp(body, { limitInputPixels: IMPORT_PIXELS }).stats();
    } catch {
      return problem(reply, 400, 'BAD_IMAGE');
    }
    const { width, height } = meta;
    if (meta.format !== format || !width || !height || width > IMPORT_SIDE || height > IMPORT_SIDE) return problem(reply, 400, 'BAD_IMAGE');

    const run = await repo.createDoneRun({ askedBy: request.who!.askedBy, product, path, request: { imported: true, set } });
    const id = randomUUID();
    const { file, bytes } = await store.saveOriginal({ id, product }, body, format);
    const shot = await repo.insertShot({
      id,
      runId: run.id,
      product,
      path,
      theme,
      width,
      height,
      fullPage: false,
      role: 'anon',
      bytes,
      version: version ?? null,
      consoleErrors: 0,
      clipped: false,
      source: 'stand',
      set,
      original: format,
      file,
    });
    await store.link({ ...shot, file, original: format }).catch((error: unknown) => request.log.warn({ event: 'library_link_failed', shot: id, err: String(error) }));
    await store.prune(repo, { product, path, theme, width, role: 'anon', source: 'stand', variant: shot.variant }, LIMITS.keep);
    return reply.code(201).send({ shot });
  });

  // Saved sets. A member sees the anon ones and changes nothing.
  app.get('/api/sets', async (request) => ({ sets: (await repo.sets()).filter((s) => !isMember(request) || s.role === 'anon') }));

  const setInput = async (body: unknown) => parseSet(body, await products());
  const setFailure = (reply: FastifyReply, error: unknown) => {
    if (error instanceof TargetRefused) return reply.code(400).send({ code: error.code });
    if (error instanceof NameTaken) return problem(reply, 409, 'NAME_TAKEN');
    throw error;
  };

  app.post('/api/sets', async (request, reply) => {
    if (isMember(request)) return forbidden(reply);
    try {
      return reply.code(201).send({ set: await repo.createSet(await setInput(request.body)) });
    } catch (error) {
      return setFailure(reply, error);
    }
  });

  app.put<{ Params: { id: string } }>('/api/sets/:id', async (request, reply) => {
    if (isMember(request)) return forbidden(reply);
    try {
      const set = await repo.updateSet(request.params.id, await setInput(request.body));
      return set ? { set } : problem(reply, 404, 'not-found');
    } catch (error) {
      return setFailure(reply, error);
    }
  });

  app.delete<{ Params: { id: string } }>('/api/sets/:id', async (request, reply) => {
    if (isMember(request)) return forbidden(reply);
    return (await repo.deleteSet(request.params.id)) ? { ok: true } : problem(reply, 404, 'not-found');
  });

  app.post<{ Params: { id: string } }>('/api/sets/:id/shoot', async (request, reply) => {
    if (isMember(request)) return forbidden(reply);
    const set = await repo.set(request.params.id);
    if (!set) return problem(reply, 404, 'not-found');
    try {
      const planned = runsOf(set, parseOverride(request.body), await products());
      if ((await repo.queuedCount()) + planned.length > LIMITS.queuedMax) return problem(reply, 429, 'QUEUE_FULL');
      const runs = [];
      for (const p of planned) runs.push(await repo.createRun({ askedBy: request.who!.askedBy, ...p }));
      for (const run of runs) queue.enqueue(run.id);
      await repo.touchSet(set.id);
      return reply.code(202).send({ runs });
    } catch (error) {
      return setFailure(reply, error);
    }
  });

  app.get('/api/products', async () => ({ products: await products() }));

  // The list comes from a script with the API key (or PRODUCTS_FILE at boot), never from a browser session.
  app.put('/api/products', async (request, reply) => {
    if (!request.who!.key) return problem(reply, 403, 'key-only');
    const list = parseProducts(request.body);
    if (!list) return problem(reply, 400, 'BAD_REQUEST');
    return { ok: true, count: await repo.replaceProducts(list) };
  });
}

const SET = SET_NAME;
const IMPORT_SIDE = 16_384;
const IMPORT_PIXELS = 100_000_000;
const importQuery = z.object({
  product: z.string().regex(/^[a-z0-9][a-z0-9-]{0,62}$/),
  path: z
    .string()
    .max(2000)
    .refine((p) => p.startsWith('/') && !p.startsWith('//') && !/[\s\\]/.test(p)),
  theme: z.enum(['light', 'dark']),
  set: z.string().regex(SET),
  version: z.string().regex(/^[A-Za-z0-9._-]{1,80}$/).optional(),
});

function clamp(raw: string | undefined, fallback: number, max: number): number {
  const n = raw === undefined ? fallback : Number.parseInt(raw, 10);
  return Number.isFinite(n) && n > 0 ? Math.min(n, max) : fallback;
}

declare module 'fastify' {
  interface FastifyRequest {
    who?: Who;
  }
}
