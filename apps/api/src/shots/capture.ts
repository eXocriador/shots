import type { BrowserContext, Page } from 'playwright-core';
import { startAudit, VITALS_SCRIPT, type Audit } from './audit.js';
import { guardContext, type BrowserPool, type Guard } from './browser.js';
import type { RequestPolicy } from './targets.js';
import { LIMITS, RunError, viewportHeight, type ShotAudit, type Step, type Theme } from './types.js';

export type StorageState = Awaited<ReturnType<BrowserContext['storageState']>>;

export interface CaptureJob {
  url: URL;
  theme: Theme;
  width: number;
  fullPage: boolean;
  waitFor?: string | undefined;
  steps?: Step[] | undefined;
  state: StorageState | null;
  allowed: Set<string>;
  /** Product id: the theme key in local storage is `<product>.theme`. */
  product?: string | undefined;
  /** Another localStorage key for the theme, when the product keeps it elsewhere. */
  themeKey?: string | undefined;
  /** The identity provider's host for a signed capture: landing there means the robot's state is stale. */
  signInHost?: string | undefined;
  /** A JSON endpoint on the product whose `{user: null}` means the robot is signed out. */
  checkPath?: string | undefined;
  /** Measure the page too (`audit.ts`). */
  audit?: boolean | undefined;
}

export interface CaptureResult {
  png: Buffer;
  height: number;
  clipped: boolean;
  consoleErrors: number;
  finalUrl: string;
  /** Signed captures: the page showed it was signed out (the provider's page, or the product's check endpoint says nobody). */
  signedOut: boolean;
  /** `version` of the product's `/health/ready`, null on any failure. */
  version: string | null;
  /** Set when the job asked for an audit. */
  audit?: ShotAudit | undefined;
}

export interface CaptureOptions {
  browser: BrowserPool;
  /** Tests only: loopback http fixtures. */
  policy?: RequestPolicy;
  resolve?: (host: string) => Promise<string[]>;
  idleMs?: number;
  captureMs?: number;
}

const STEP_MS = 5_000;

/** The browser's own words, one line, no terminal colours: Playwright adds a call log below the first line. */
export function reason(error: unknown): string {
  const text = error instanceof Error ? error.message : String(error);
  const line = text
    // ANSI colour codes from the browser's message: the escape character is the point of the pattern.
    // oxlint-disable-next-line no-control-regex
    .replace(/\u001b\[[0-9;]*m/g, '')
    .split('\n')[0]!
    // An address keeps its path only: a sign-in callback carries a code in the query.
    .replace(/(https?:\/\/[^\s?#"']+)[?#][^\s"']*/g, '$1')
    .trim();
  return line.length > 300 ? `${line.slice(0, 299)}…` : line;
}

/** A URL in a failure without its query: a sign-in callback carries a code there. */
export function where(url: string): string {
  try {
    const u = new URL(url);
    return `${u.origin}${u.pathname}`;
  } catch {
    return 'an unreadable address';
  }
}

/** A step as it reads in a failure: `click "button:has-text('Skip')"`. */
export function describeStep(step: Step): string {
  if ('click' in step) return `click ${JSON.stringify(step.click)}`;
  if ('type' in step) return `type into ${JSON.stringify(step.type[0])}`;
  if ('scroll' in step) return `scroll ${step.scroll}`;
  return `wait ${step.wait} ms`;
}

// Page-side code runs in the browser; the api has no DOM lib, so the two globals it touches are declared here.
declare const document: { fonts: { ready: Promise<unknown> }; documentElement: { scrollHeight: number }; body: { scrollHeight: number } | null };
declare const window: { localStorage: { setItem(key: string, value: string): void } };

async function runStep(page: Page, step: Step): Promise<void> {
  if ('click' in step) await page.click(step.click, { timeout: STEP_MS });
  else if ('type' in step) await page.fill(step.type[0], step.type[1], { timeout: STEP_MS });
  else if ('scroll' in step) await page.mouse.wheel(0, step.scroll);
  else await page.waitForTimeout(step.wait);
}

/** Reads `version` from `/health/ready` through the same browser: the service itself never fetches a product. */
async function readVersion(context: BrowserContext, guard: Pick<Guard, 'permits'>, url: URL): Promise<string | null> {
  const ready = `${url.origin}/health/ready`;
  if (!(await guard.permits(ready))) return null;
  try {
    const response = await context.request.get(ready, { timeout: 5_000, maxRedirects: 0, failOnStatusCode: false });
    const body = (await response.json()) as { version?: unknown };
    return typeof body.version === 'string' && body.version.length <= 80 ? body.version : null;
  } catch {
    return null;
  }
}

/** The product's check endpoint answers `{user: null}` when the cookie is not a session. */
export async function saysSignedOut(context: BrowserContext, guard: Pick<Guard, 'permits'>, url: URL, checkPath: string): Promise<boolean> {
  const check = new URL(checkPath, url.origin).href;
  if (!(await guard.permits(check))) return false;
  try {
    const response = await context.request.get(check, { timeout: 5_000, maxRedirects: 0, failOnStatusCode: false });
    if (!response.ok() || !(response.headers()['content-type'] ?? '').includes('application/json')) return false;
    const body = (await response.json()) as { user?: unknown };
    return 'user' in body && body.user === null;
  } catch {
    return false;
  }
}

/** 45 s for a picture, 90 s with an audit (throttled loads and axe); tests pass their own. */
export const ceilingOf = (job: Pick<CaptureJob, 'audit'>, captureMs?: number): number => captureMs ?? (job.audit ? LIMITS.auditCaptureMs : LIMITS.captureMs);

export function createCapture(options: CaptureOptions) {
  const { browser, policy, resolve, idleMs = LIMITS.idleMs } = options;

  return async function capture(job: CaptureJob): Promise<CaptureResult> {
    const height = viewportHeight(job.width);
    const captureMs = ceilingOf(job, options.captureMs);
    const context = await browser.context({
      viewport: { width: job.width, height },
      deviceScaleFactor: 1.25,
      colorScheme: job.theme,
      locale: 'en-US',
      timezoneId: 'UTC',
      serviceWorkers: 'block',
      acceptDownloads: false,
      ...(job.state ? { storageState: job.state } : {}),
    });
    let timer: NodeJS.Timeout | undefined;
    try {
      const guard = await guardContext(context, {
        allowed: job.allowed,
        ...(policy ? { policy } : {}),
        ...(resolve ? { resolve } : {}),
        ...(job.signInHost ? { signInHost: job.signInHost } : {}),
      });
      const keys = [job.product ? `${job.product}.theme` : null, job.themeKey ?? null].filter((k): k is string => !!k);
      if (keys.length) {
        await context.addInitScript(
          ({ keys, theme }) => {
            try {
              for (const key of keys) window.localStorage.setItem(key, theme);
            } catch {
              /* storage off for this origin */
            }
          },
          { keys, theme: job.theme },
        );
      }

      if (job.audit) await context.addInitScript({ content: VITALS_SCRIPT });

      const work = async (): Promise<CaptureResult> => {
        const page = await context.newPage();
        const audit: Audit | null = job.audit ? await startAudit(context, page, { width: job.width, host: job.url.hostname }) : null;
        let consoleErrors = 0;
        page.on('console', (message) => {
          if (message.type() === 'error') consoleErrors += 1;
        });
        page.on('pageerror', () => {
          consoleErrors += 1;
        });

        const fail = (fallback: 'NAVIGATION_FAILED' | 'STEP_FAILED', what: string): never => {
          if (guard.left) throw new RunError('LEFT_ALLOWED_HOSTS', `left the allowed hosts for ${where(guard.left)}`);
          if (!browser.connected()) throw new RunError('BROWSER_UNAVAILABLE', 'shots-browser went away');
          throw new RunError(fallback, what);
        };
        const signedOutResult = (): CaptureResult => ({
          png: Buffer.alloc(0),
          height: 0,
          clipped: false,
          consoleErrors,
          finalUrl: page.url(),
          signedOut: true,
          version: null,
        });

        // The provider's own pages are on the allowed list (a product may send the browser there), so the request guard
        // alone cannot tell a stale robot session: the page that stays open on the provider can.
        const onSignIn = () => {
          if (!job.signInHost || job.url.hostname === job.signInHost) return false;
          try {
            return new URL(page.url()).hostname === job.signInHost;
          } catch {
            return false;
          }
        };

        try {
          await page.goto(job.url.href, { waitUntil: 'load', timeout: 30_000 });
        } catch (error) {
          if (guard.signedOut || onSignIn()) return signedOutResult();
          fail('NAVIGATION_FAILED', `the page did not load: ${reason(error)}`);
        }
        if (guard.left) fail('NAVIGATION_FAILED', 'left');
        if (guard.signedOut || onSignIn()) return signedOutResult();

        await page.evaluate(() => document.fonts.ready.then(() => undefined)).catch(() => undefined);
        // SSE, WebSocket and polling pages never go idle: the ceiling, then on.
        await page.waitForLoadState('networkidle', { timeout: idleMs }).catch(() => undefined);
        if (job.waitFor) {
          try {
            await page.waitForSelector(job.waitFor, { timeout: 10_000, state: 'visible' });
          } catch {
            if (guard.signedOut || onSignIn()) return signedOutResult();
            fail('STEP_FAILED', `waitFor ${JSON.stringify(job.waitFor)} was not visible in 10 s on ${where(page.url())}`);
          }
        }
        if (audit) {
          await audit.readVitals();
          await audit.unthrottle();
        }
        for (const [index, step] of (job.steps ?? []).entries()) {
          try {
            await runStep(page, step);
          } catch (error) {
            fail('STEP_FAILED', `step ${index + 1} (${describeStep(step)}): ${reason(error)}`);
          }
        }
        if (guard.left) fail('NAVIGATION_FAILED', 'left');
        if (guard.signedOut || onSignIn()) return signedOutResult();
        if (job.checkPath && (await saysSignedOut(context, guard, job.url, job.checkPath))) return signedOutResult();

        const full = job.fullPage
          ? await page.evaluate(() => Math.max(document.documentElement.scrollHeight, document.body?.scrollHeight ?? 0)).catch(() => height)
          : height;
        const clipped = job.fullPage && full > LIMITS.fullPageMax;
        const shotHeight = job.fullPage ? Math.min(Math.max(full, height), LIMITS.fullPageMax) : height;
        let png: Buffer;
        try {
          png = await page.screenshot({
            type: 'png',
            animations: 'disabled',
            caret: 'hide',
            timeout: 20_000,
            ...(job.fullPage ? { fullPage: true, clip: { x: 0, y: 0, width: job.width, height: shotHeight } } : {}),
          });
        } catch (error) {
          return fail('NAVIGATION_FAILED', `the screenshot failed: ${reason(error)}`);
        }
        // Anything that reached past the list while the shot was taken voids it.
        if (guard.left) fail('NAVIGATION_FAILED', 'left');
        const measured = audit ? await audit.finish() : undefined;
        if (guard.left) fail('NAVIGATION_FAILED', 'left');
        return {
          png,
          height: shotHeight,
          clipped,
          consoleErrors,
          finalUrl: page.url(),
          signedOut: false,
          version: await readVersion(context, guard, job.url),
          ...(measured ? { audit: measured } : {}),
        };
      };

      const timeout = new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new RunError('TIMEOUT', `capture took over ${captureMs} ms`)), captureMs);
      });
      const running = work();
      // After a timeout the page keeps failing while the context closes: nobody waits for it any more.
      running.catch(() => undefined);
      return await Promise.race([running, timeout]);
    } catch (error) {
      if (error instanceof RunError) throw error;
      if (!browser.connected()) throw new RunError('BROWSER_UNAVAILABLE', 'shots-browser went away');
      throw new RunError('NAVIGATION_FAILED', `capture failed: ${reason(error)}`);
    } finally {
      clearTimeout(timer);
      await context.close().catch(() => undefined);
    }
  };
}

export type Capture = ReturnType<typeof createCapture>;
