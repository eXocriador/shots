import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { BrowserContext } from 'playwright-core';
import type { RobotLogin } from '../env.js';
import { guardContext, type BrowserPool } from '../shots/browser.js';
import { saysSignedOut, type StorageState } from '../shots/capture.js';
import type { RequestPolicy } from '../shots/targets.js';
import { RunError, type Product } from '../shots/types.js';

// The robot: one account that signed shots sign in as. A login step (ROBOT_LOGIN) gets it into a product; the
// browser state that comes out is kept per product, encrypted. Never logged: the password, cookies, the state.

/** One way into a product. It throws `RunError('SIGN_IN_FAILED')` when it is refused; the robot checks the landing. */
export interface LoginStep {
  /** `permits` is the guard's check: a request made through `context.request` must pass it first. */
  run(o: { context: BrowserContext; origin: string; email: string; password: string; permits: (url: string) => Promise<boolean> }): Promise<void>;
}

/** The product's own login form: open the start path, fill both fields, submit, wait to leave the form. */
export function formLogin(c: { startPath: string; user: string; password: string; submit: string }): LoginStep {
  return {
    async run({ context, origin, email, password }) {
      const page = await context.newPage();
      await page.goto(new URL(c.startPath, origin).href, { waitUntil: 'load', timeout: 30_000 });
      await page.locator(c.user).first().fill(email, { timeout: 10_000 });
      await page.locator(c.password).first().fill(password, { timeout: 10_000 });
      const start = page.url();
      await Promise.all([
        page.waitForURL((url) => url.href !== start, { timeout: 30_000, waitUntil: 'load' }).catch(() => undefined),
        page.locator(c.submit).first().click({ timeout: 10_000 }),
      ]);
      await page.waitForLoadState('load', { timeout: 30_000 }).catch(() => undefined);
      // Still on a page with the password field: the product refused the robot (or the submit never went).
      if (await page.locator(c.password).first().isVisible().catch(() => false)) throw new RunError('SIGN_IN_FAILED', 'the login form is still shown after submit');
    },
  };
}

/**
 * A password sign-in at an identity provider that takes `{email, password}` as JSON and sets its own session cookie,
 * then the product's sign-in start, which the provider answers at once for a signed-in browser.
 */
export function idpJsonLogin(c: { idp: string; signInPath: string; startPath: string }): LoginStep {
  const idp = new URL(c.idp);
  return {
    async run({ context, origin, email, password, permits }) {
      const signIn = new URL(c.signInPath, idp.origin).href;
      if (!(await permits(signIn))) throw new RunError('SIGN_IN_FAILED', 'the identity provider is not a public allowed host');
      const answer = await context.request
        .post(signIn, {
          data: { email, password },
          headers: { origin: idp.origin },
          maxRedirects: 0,
          failOnStatusCode: false,
          timeout: 15_000,
        })
        .catch(() => null);
      if (!answer?.ok()) throw new RunError('SIGN_IN_FAILED', `the identity provider refused the robot (${answer?.status() ?? 'no answer'})`);
      const page = await context.newPage();
      const start = new URL(c.startPath, origin);
      start.searchParams.set('rd', '/');
      start.searchParams.set('login_hint', email);
      await page.goto(start.href, { waitUntil: 'load', timeout: 30_000 }).catch(() => undefined);
    },
  };
}

export function loginStepOf(login: RobotLogin, idp: string | null): LoginStep | null {
  if (login.kind === 'form') return formLogin(login);
  if (login.kind === 'idp-json' && idp) return idpJsonLogin({ idp, signInPath: login.signInPath, startPath: login.startPath });
  return null;
}

export interface RobotOptions {
  browser: BrowserPool;
  /** How the robot gets in; `null`: signed shots fail SIGN_IN_FAILED. */
  login: LoginStep | null;
  /** The identity provider's origin, allowed during sign-in; `null` when the products sign in on their own pages. */
  idp: string | null;
  /** A JSON endpoint on the product whose `{user: null}` means signed out. */
  checkPath?: string | null;
  email: string;
  password: string;
  stateKey: string;
  dataDir: string;
  /** A product host's origin; tests map hosts to loopback ports. */
  originOf?: (host: string) => string;
  policy?: RequestPolicy;
  log?: (event: string, fields: Record<string, unknown>) => void;
}

const PRODUCT = /^[a-z0-9][a-z0-9-]{0,62}$/;

export function createRobot(options: RobotOptions) {
  const { browser, email, password, policy } = options;
  const { login } = options;
  const idpHost = options.idp ? new URL(options.idp).hostname : null;
  const originOf = options.originOf ?? ((host: string) => `https://${host}`);
  const log = options.log ?? (() => undefined);
  const configured = !!(login && email && password && options.stateKey);
  const key = createHash('sha256').update(options.stateKey).digest();
  const dir = join(options.dataDir, 'state');
  const fileOf = (product: string) => {
    if (!PRODUCT.test(product)) throw new RunError('SIGN_IN_FAILED', 'bad product id');
    return join(dir, `${product}.bin`);
  };
  const inFlight = new Map<string, Promise<StorageState>>();

  const seal = (product: string, state: StorageState): Buffer => {
    const iv = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', key, iv).setAAD(Buffer.from(product));
    const body = Buffer.concat([cipher.update(JSON.stringify(state)), cipher.final()]);
    return Buffer.concat([iv, cipher.getAuthTag(), body]);
  };
  const open = (product: string, blob: Buffer): StorageState => {
    const decipher = createDecipheriv('aes-256-gcm', key, blob.subarray(0, 12), { authTagLength: 16 }).setAAD(Buffer.from(product));
    decipher.setAuthTag(blob.subarray(12, 28));
    return JSON.parse(Buffer.concat([decipher.update(blob.subarray(28)), decipher.final()]).toString('utf8')) as StorageState;
  };

  async function signIn(product: Product): Promise<StorageState> {
    const host = product.hosts[0]?.toLowerCase();
    if (!host) throw new RunError('SIGN_IN_FAILED', 'the product has no host');
    const origin = originOf(host);
    const context = await browser.context({ locale: 'en-US', timezoneId: 'UTC', serviceWorkers: 'block', acceptDownloads: false });
    try {
      const allowed = new Set([host, ...(idpHost ? [idpHost] : [])]);
      const guard = await guardContext(context, { allowed, ...(policy ? { policy } : {}) });
      await login!.run({ context, origin, email, password, permits: (url) => guard.permits(url) });
      const page = context.pages().at(-1);
      const landed = new URL(page?.url() ?? 'about:blank');
      // Back on the product, not at the provider (its sign-in page, a refusal), with no refusal reason in the URL.
      if (guard.left || landed.origin !== new URL(origin).origin || landed.searchParams.has('reason')) {
        throw new RunError('SIGN_IN_FAILED', `the robot was not let into ${product.id}`);
      }
      if (options.checkPath && (await saysSignedOut(context, guard, landed, options.checkPath))) {
        throw new RunError('SIGN_IN_FAILED', `${product.id} has no session for the robot`);
      }
      return await context.storageState();
    } catch (error) {
      if (error instanceof RunError) throw error;
      if (!browser.connected()) throw new RunError('BROWSER_UNAVAILABLE', 'shots-browser went away');
      throw new RunError('SIGN_IN_FAILED', 'the sign-in flow broke');
    } finally {
      await context.close().catch(() => undefined);
    }
  }

  return {
    configured,

    /** Whether a stored state exists (`Product.signed`). */
    has: (product: string): boolean => PRODUCT.test(product) && existsSync(fileOf(product)),

    async stateFor(product: Product): Promise<StorageState> {
      if (!login) throw new RunError('SIGN_IN_FAILED', 'ROBOT_LOGIN is none: signed shots are off');
      if (!configured) throw new RunError('SIGN_IN_FAILED', 'ROBOT_EMAIL, ROBOT_PASSWORD or STATE_KEY is not set');
      const file = fileOf(product.id);
      if (existsSync(file)) {
        try {
          return open(product.id, await readFile(file));
        } catch {
          // Another STATE_KEY or a broken file: sign in again.
          await rm(file, { force: true });
        }
      }
      let pending = inFlight.get(product.id);
      if (!pending) {
        pending = signIn(product).then(async (state) => {
          await mkdir(dir, { recursive: true, mode: 0o700 });
          const tmp = `${file}.${process.pid}.tmp`;
          await writeFile(tmp, seal(product.id, state), { mode: 0o600 });
          await rename(tmp, file);
          log('robot_signed_in', { product: product.id });
          return state;
        });
        inFlight.set(product.id, pending);
        void pending.catch(() => undefined).finally(() => inFlight.delete(product.id));
      }
      return pending;
    },

    async forget(product: string): Promise<void> {
      await rm(fileOf(product), { force: true });
      log('robot_state_dropped', { product });
    },
  };
}

export type RobotSession = ReturnType<typeof createRobot>;
