import { existsSync, readFileSync } from 'node:fs';
import { join, relative, resolve, sep } from 'node:path';
import fastifyStatic from '@fastify/static';
import type { Person } from '@shots/contract';
import Fastify, { type FastifyError, type FastifyInstance, type FastifyReply } from 'fastify';
import { isAdmin, type AppAuth } from './auth/index.js';
import type { Env } from './env.js';
import { createHealth, type HealthCheck } from './lib/health.js';
import { registerMcp, type McpDeps } from './shots/mcp.js';
import { registerShotRoutes, routedPath, type RouteDeps } from './shots/routes.js';

export type Check = HealthCheck;
export type { Person } from '@shots/contract';

export interface BuildServerOptions {
  env: Env;
  checks: Record<string, Check>;
  // Checks outside this list report degraded, not dead. Default: every check.
  required?: string[];
  // Paths the SPA draws: `/` alone, any other entry with everything under it ('/projects' → '/projects/42').
  // Any other page path gets the shell with status 404, marked for the not-found screen. Add a screen's prefix here.
  routes?: string[];
  auth: AppAuth | null;
  // The admin view's rows: everyone who has signed in here.
  people?: () => Promise<Person[]>;
  /** /api/shots… and /mcp; absent → only the account and health routes (tests of the site face). */
  shots?: Omit<RouteDeps, 'auth'> & { mcpKey: string; waitMs?: McpDeps['waitMs'] };
  logger?: boolean;
}

async function send(reply: FastifyReply, response: Response): Promise<FastifyReply> {
  for (const [name, value] of response.headers) reply.header(name, value);
  return reply.code(response.status).send(await response.json());
}

function problem(reply: FastifyReply, status: number, code: string): FastifyReply {
  return reply.code(status).send({ detail: { code, params: {}, source: 'shots' } });
}

/** Trust the `count` proxies nearest to the server: hop 0 is the socket peer. */
const hops = (count: number) => (_address: string, hop: number) => hop < count;

export function buildServer(options: BuildServerOptions): FastifyInstance {
  const { env, checks, logger = true } = options;
  const app = Fastify({
    // The request log never carries a query string: an OIDC callback's `code` and `state` live there.
    logger: logger
      ? {
          level: env.logLevel,
          serializers: {
            req: (request: { method: string; url: string; ip: string }) => ({ method: request.method, url: request.url.split('?')[0] ?? request.url, ip: request.ip }),
          },
        }
      : false,
    // How many proxies in front may set X-Forwarded-For (request.ip, the device list, the sign-in limit). 0: none.
    trustProxy: typeof env.trustProxy === 'number' ? hops(env.trustProxy) : env.trustProxy,
  });

  // A 5xx never carries the error's own text (a database, file or browser message); the log keeps it. 4xx answers
  // (validation, a refused body) are Fastify's own: rethrown to its default handler.
  app.setErrorHandler((error: FastifyError, request, reply) => {
    if ((error.statusCode ?? 500) < 500) throw error;
    request.log.error({ err: error }, 'request failed');
    return problem(reply, 500, 'internal');
  });

  // Security headers on every answer, the SPA's and the API's: the page loads only its own scripts, styles, fonts
  // and images, and is never framed. A reverse proxy may set stricter ones; these hold without it.
  const formAction = env.auth.mode === 'oidc' ? `'self' ${new URL(env.auth.issuer).origin}` : "'self'";
  const securityHeaders = {
    'content-security-policy': [
      "default-src 'self'",
      "script-src 'self'",
      "style-src 'self' 'unsafe-inline'",
      "img-src 'self' data: blob:",
      "font-src 'self' data:",
      "connect-src 'self'",
      "object-src 'none'",
      "base-uri 'self'",
      "frame-ancestors 'none'",
      `form-action ${formAction}`,
    ].join('; '),
    'x-frame-options': 'DENY',
    'x-content-type-options': 'nosniff',
    'referrer-policy': 'strict-origin-when-cross-origin',
    'permissions-policy': 'accelerometer=(), camera=(), geolocation=(), gyroscope=(), magnetometer=(), microphone=(), payment=(), usb=()',
  };
  app.addHook('onSend', async (_request, reply, payload) => {
    for (const [name, value] of Object.entries(securityHeaders)) if (!reply.hasHeader(name)) void reply.header(name, value);
    return payload;
  });

  const health = createHealth({ version: env.version, checks, required: options.required ?? Object.keys(checks) });
  app.get('/health/live', async (_request, reply) => send(reply, health.live()));
  app.get('/health/ready', async (_request, reply) => send(reply, await health.ready()));

  const { auth } = options;
  if (auth) void app.register(auth.fastifyPlugin);

  // CSRF: the cookie is SameSite=Lax, so a sibling host could still POST. Every non-GET /api/* must carry the app's
  // own Origin; a missing Origin passes only with `Sec-Fetch-Site: same-origin`. `/api/account/*` checks its own.
  app.addHook('onRequest', async (request, reply) => {
    if (request.method === 'GET' || request.method === 'HEAD' || request.method === 'OPTIONS') return;
    const path = routedPath(request);
    if (!path.startsWith('/api/') || path.startsWith('/api/account/')) return;
    // A Bearer key carries no ambient authority; routes take it instead of the cookie, never beside it.
    if (request.headers.authorization !== undefined) return;
    const given = request.headers.origin;
    if (given ? given !== env.siteUrl : request.headers['sec-fetch-site'] !== 'same-origin') return problem(reply, 403, 'invalid-origin');
  });

  // `signIn: 'unavailable'`: the provider has not confirmed the session for 12 h; the page says so instead of a
  // sign-in loop. `auth` tells the sign-in screen which form to draw.
  app.get('/api/account/me', async (request) => {
    const { principal, signIn } = auth ? await auth.resolve(request.headers) : { principal: null, signIn: 'ok' as const };
    return {
      user: principal
        ? { id: principal.userId, email: principal.email, name: principal.name, level: principal.level, sessionId: principal.sessionId }
        : null,
      signIn,
      auth: auth?.info ?? { mode: 'token' },
      account: env.auth.mode === 'oidc' ? env.auth.issuer : null,
    };
  });

  app.get('/api/admin/people', async (request, reply) => {
    const principal = auth ? await auth.getPrincipal(request.headers) : null;
    if (!principal) return problem(reply, 401, 'signed-out');
    if (!isAdmin(principal)) return problem(reply, 403, 'admin-only');
    return { people: options.people ? await options.people() : [] };
  });

  if (options.shots) {
    const { mcpKey, waitMs, ...routes } = options.shots;
    registerShotRoutes(app, { ...routes, auth });
    registerMcp(app, { key: mcpKey, repo: routes.repo, queue: routes.queue, store: routes.store, signed: routes.signed, ...(waitMs ? { waitMs } : {}) });
  }

  // Static files are routes of their own (`wildcard: false`): robots.txt, icon.svg, assets/*. The shell is read once;
  // a deploy is a new process.
  const index = env.webDist ? join(env.webDist, 'index.html') : '';
  const shell = index && existsSync(index) ? readFileSync(index, 'utf8') : null;
  const missing = shell?.replace('<html', '<html data-status="404"') ?? null;
  if (shell) {
    void app.register(fastifyStatic, {
      root: env.webDist,
      wildcard: false,
      index: false,
      // Vite names every file under assets/ by its content hash, so a change is a new name; anything else revalidates.
      // Keep public/ out of an `assets/` folder: Vite would copy it there unhashed and it would stick for a year.
      setHeaders: (res, path) => {
        const hashed = relative(resolve(env.webDist), path).split(sep)[0] === 'assets';
        void res.header('cache-control', hashed ? 'public, max-age=31536000, immutable' : 'no-cache');
      },
    });
    // Browsers and checkers still ask for /favicon.ico; the answer is the icon itself, never the shell.
    if (existsSync(join(env.webDist, 'icon.svg'))) app.get('/favicon.ico', async (_request, reply) => reply.sendFile('icon.svg'));
  }
  const routes = options.routes ?? ['/'];
  const known = (path: string) => routes.some((route) => (route === '/' ? path === '/' : path === route || path.startsWith(`${route}/`)));

  app.setNotFoundHandler(async (request, reply) => {
    const path = request.url.split('?')[0] ?? '/';
    // A page is a GET outside the API with no file extension: a missing asset or /api/x stays a JSON 404.
    const page =
      (request.method === 'GET' || request.method === 'HEAD') &&
      !/^\/(api|health)(\/|$)/.test(path) &&
      !/\.[a-z0-9]+$/i.test(path);
    if (!page || !shell || !missing) return problem(reply, 404, 'not-found');
    const found = known(path);
    return reply
      .code(found ? 200 : 404)
      .type('text/html; charset=utf-8')
      .header('cache-control', 'no-cache')
      .send(found ? shell : missing);
  });

  return app;
}
