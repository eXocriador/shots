import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as Sentry from '@sentry/node';
import pg from 'pg';
import { createAccountData } from './account-data.js';
import { createAuth } from './auth/index.js';
import { readEnv, type Env } from './env.js';
import { createLogger } from './lib/log.js';
import { DATA_COLLECTION, scrubEvent } from './lib/sentry.js';
import { createRobot, loginStepOf } from './robot/session.js';
import { buildServer, type Check, type Person } from './server.js';
import { createBrowserPool } from './shots/browser.js';
import { createCapture } from './shots/capture.js';
import { createQueue } from './shots/queue.js';
import { createRepo } from './shots/repo.js';
import { readProductsFile } from './shots/products-file.js';
import { createStore } from './shots/store.js';

function fail(message: string): never {
  process.stderr.write(`${message}\n`);
  process.exit(2);
}

function loadEnv(): Env {
  try {
    return readEnv();
  } catch (error) {
    return fail(error instanceof Error ? error.message : String(error));
  }
}

const env = loadEnv();
if (!env.webDist) env.webDist = resolve(dirname(fileURLToPath(import.meta.url)), '../../web/dist');

const { logger, logInfo, logWarn, logError } = createLogger({ service: 'shots', level: env.logLevel });
if (env.sentryDsn) {
  Sentry.init({
    dsn: env.sentryDsn,
    release: env.version,
    environment: env.production ? 'production' : 'development',
    dataCollection: DATA_COLLECTION,
    // Errors only: no `sentry-trace`/`baggage` headers on the robot's and the OIDC calls.
    tracePropagationTargets: [],
    beforeSend: scrubEvent,
  });
}

if (!env.databaseUrl) fail('DATABASE_URL is not set: shots keeps runs, shots and sessions in Postgres.');

// PRODUCTS_FILE is read and checked before anything starts, so a bad file stops the boot with its name.
let seed: ReturnType<typeof readProductsFile> | null = null;
try {
  seed = env.productsFile ? readProductsFile(env.productsFile) : null;
} catch (error) {
  fail(error instanceof Error ? error.message : String(error));
}

const pool = new pg.Pool({ connectionString: env.databaseUrl, max: 5 });
const checks: Record<string, Check> = { postgres: async () => (await pool.query('SELECT 1')).rowCount === 1 };

const auth = createAuth({
  config: env.auth,
  pool,
  baseUrl: env.siteUrl,
  secret: env.sessionSecret,
  secureCookie: env.secureCookie,
  sessionDays: env.sessionDays,
  cookieName: 'shots',
  accountData: createAccountData(pool),
  log: logWarn,
});
Object.assign(checks, auth.checks);
const browser = createBrowserPool({ wsEndpoint: env.browserWs });
const repo = createRepo(pool);
const store = createStore(env.dataDir);
const { robot: r } = env;
const robot = createRobot({
  browser,
  login: loginStepOf(r.login, r.idp),
  idp: r.idp,
  checkPath: r.checkPath,
  email: r.email,
  password: r.password,
  stateKey: r.stateKey,
  dataDir: env.dataDir,
  log: logWarn,
});
const queue = createQueue({
  repo,
  store,
  capture: createCapture({ browser }),
  browser,
  robot,
  signInHost: r.idp ? new URL(r.idp).hostname : null,
  checkPath: r.checkPath,
  log: (event, fields) => logger.info({ event, ...fields }, event),
  gated: true,
});

const app = buildServer({
  env,
  // The SPA's own paths: anything else gets the shell with a 404 status.
  routes: ['/', '/gallery', '/shot', '/queue', '/sets', '/account'],
  checks,
  // A provider that is down only degrades: sessions confirmed in the last 12 h keep working.
  required: Object.keys(checks).filter((name) => name !== 'provider'),
  auth,
  shots: { repo, queue, store, apiKey: env.apiKey, mcpKey: env.mcpKey, signed: robot.has },
  people: async () =>
    (await pool.query<Person>('SELECT id, email, name, created_at AS "createdAt" FROM users ORDER BY created_at DESC LIMIT 200')).rows,
});
if (env.sentryDsn) Sentry.setupFastifyErrorHandler(app);

// Shutdown: the queue stops taking runs and gives the ones in hand a while (LIMITS.drainMs, inside the container's
// stop grace period); what is still in hand goes back to the queue for the next process. Then the rest closes.
let closing = false;
for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.on(signal, () => {
    if (closing) return;
    closing = true;
    void queue
      .stop()
      .catch((error: unknown) => logWarn('queue_stop_failed', { err: error instanceof Error ? error.message : String(error) }))
      .then(() => app.close())
      .then(() => browser.close())
      .then(() => pool.end())
      .finally(() => process.exit(0));
  });
}

try {
  await app.listen({ port: env.port, host: env.host });
  logger.info({ version: env.version, auth: env.auth.mode, checks: Object.keys(checks), browser: !!env.browserWs, robot: robot.configured }, 'shots api');
} catch (error) {
  logError('listen_failed', error);
  process.exit(1);
}

/** Retries `task` until it succeeds; Postgres may come up after the process. */
function retry(name: string, ms: number, task: () => Promise<void>) {
  void (async () => {
    for (;;) {
      try {
        return await task();
      } catch (error) {
        logWarn(`${name}_retry`, { err: error instanceof Error ? error.message : String(error) });
        await new Promise((done) => setTimeout(done, ms));
      }
    }
  })();
}

const products = seed;
if (products) retry('products_seed', 5000, async () => logInfo('products_seed', { count: await repo.replaceProducts(products) }));
retry('recover', 5000, () => queue.recover());
// The library (DATA_DIR/library) links shots stored before it existed or while a link failed. A view only.
retry('library_backfill', 30000, async () => logInfo('library_backfill', { added: await store.backfill(await repo.allShots()) }));
