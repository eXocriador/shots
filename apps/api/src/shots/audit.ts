import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { BrowserContext, Page, Request } from 'playwright-core';
import type { Impact, ShotAudit } from './types.js';

// The live audit of one capture: axe-core from our own node_modules, vitals from
// PerformanceObservers, console and request failures, JS weight and the caching of hashed assets. Page-side code is
// plain strings: the api has no DOM lib, and Runtime.evaluate is not bound by the page's CSP.

// import.meta.resolve, not createRequire: build.mjs's banner already declares `createRequire` in the bundle.
const resolve = (specifier: string) => fileURLToPath(import.meta.resolve(specifier));
let axe: { source: string; version: string } | null = null;
/** The pinned axe-core of the image, read once. */
function axeSource(): { source: string; version: string } {
  axe ??= {
    source: readFileSync(resolve('axe-core/axe.min.js'), 'utf8'),
    version: (JSON.parse(readFileSync(resolve('axe-core/package.json'), 'utf8')) as { version: string }).version,
  };
  return axe;
}

const AXE_TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];
const IMPACTS: Impact[] = ['critical', 'serious', 'moderate', 'minor'];
const FIRST = 5;
const RULES = 30;
const YEAR = 31_536_000;

/** Below this width a page runs as a phone: CPU 4× and 120 ms per request. */
export const MOBILE_BELOW = 600;
export const profileFor = (width: number) => (width < MOBILE_BELOW ? { cpu: 4, latencyMs: 120 } : { cpu: 1, latencyMs: 0 });

/** Installed before the page's own code: LCP, CLS by session windows (gap 1 s, at most 5 s), long tasks. */
export const VITALS_SCRIPT = `(() => {
  if (window.__shotsAudit) return;
  const s = { lcp: null, cls: 0, win: 0, winStart: 0, last: 0, lt: 0, ltMs: 0 };
  window.__shotsAudit = s;
  const watch = (type, each) => {
    try { new PerformanceObserver((list) => list.getEntries().forEach(each)).observe({ type, buffered: true }); } catch (e) {}
  };
  watch('largest-contentful-paint', (e) => { s.lcp = e.startTime; });
  watch('layout-shift', (e) => {
    if (e.hadRecentInput) return;
    if (s.win && e.startTime - s.last < 1000 && e.startTime - s.winStart < 5000) s.win += e.value;
    else { s.win = e.value; s.winStart = e.startTime; }
    s.last = e.startTime;
    if (s.win > s.cls) s.cls = s.win;
  });
  watch('longtask', (e) => { s.lt += 1; s.ltMs += e.duration; });
})()`;

// A timer, not requestAnimationFrame: a busy WebGL page at CPU 4× starves frames for seconds.
const READ_VITALS = `new Promise((done) => setTimeout(() => {
  const s = window.__shotsAudit;
  const n = performance.getEntriesByType('navigation')[0];
  done(s ? { lcp: s.lcp, cls: s.cls, lt: s.lt, ltMs: s.ltMs, ttfb: n ? n.responseStart : null } : null);
}, 50))`;

// How far the page scrolls or is cut past one screen, in CSS px at the shot's viewport; 0 is a page that fits. The largest of: the document;
// the app's own `main` whatever its overflow (a pinned frame scrolls there, and a `main` that is `overflow: hidden` CLIPS what does not fit,
// which `overflow-y: auto` alone would miss — desktop fit review F2); and any large box inside `main` that clips its content (overflow hidden
// or clip, content taller than the box by more than a line: a bounded ancestor with nothing scrolling in it).
const READ_OVERFLOW = `(() => {
  const d = document.documentElement;
  const doc = d.scrollHeight - innerHeight;
  const m = document.querySelector('main');
  let worst = Math.max(0, doc);
  if (m) {
    worst = Math.max(worst, m.scrollHeight - m.clientHeight);
    for (const el of m.querySelectorAll('*')) {
      if (el.clientHeight < 200) continue;
      const y = getComputedStyle(el).overflowY;
      if ((y === 'hidden' || y === 'clip') && el.scrollHeight - el.clientHeight > 24) worst = Math.max(worst, el.scrollHeight - el.clientHeight);
    }
  }
  return Math.max(0, Math.round(worst));
})()`;

const ENTRY = `(() => { const s = document.querySelector('script[type=module][src]') || document.querySelector('script[src]'); return s ? s.src : null; })()`;

const RUN_AXE = `axe.run(document, { runOnly: { type: 'tag', values: ${JSON.stringify(AXE_TAGS)} }, resultTypes: ['violations'], iframes: false })
  .then((r) => r.violations.map((v) => ({ id: v.id, impact: v.impact, help: v.help, count: v.nodes.length,
    selectors: v.nodes.slice(0, 3).map((n) => n.target.map(String).join(' ')) })))`;

/** A URL as it lands in the audit: origin and path, never the query (a sign-in callback carries a code). */
function bare(url: string): string {
  try {
    const u = new URL(url);
    return `${u.origin}${u.pathname}`;
  } catch {
    return 'an unreadable address';
  }
}

/** One line, URLs without their query, at most 200 characters. */
export function line(text: string): string {
  const one = text
    .split('\n')[0]!
    .replace(/(https?:\/\/[^\s?#"']+)[?#][^\s"']*/g, '$1')
    .trim();
  return one.length > 200 ? `${one.slice(0, 199)}…` : one;
}

/** An axe selector keeps no query: for a short `href`/`src` axe copies the whole attribute (`a[href="/cb?code=…"]`). */
export function selector(text: string): string {
  return line(text.replace(/\?[^"'\]]*(["'\]])/g, '$1'));
}

/** `immutable` and a `max-age` directive of at least a year. */
export function longImmutable(header: string | null | undefined): boolean {
  if (!header) return false;
  const h = header.toLowerCase();
  const age = /(?:^|[,\s])max-age\s*=\s*(\d+)/.exec(h);
  return /(?:^|[,\s])immutable(?:$|[,\s])/.test(h) && !!age && Number(age[1]) >= YEAR;
}

const message = (error: unknown) => line(error instanceof Error ? error.message : String(error));

/** Rejects after `ms`; axe on a huge DOM must not eat the whole capture. */
const within = <T>(p: Promise<T>, ms: number, what: string): Promise<T> =>
  Promise.race([p, new Promise<never>((_, reject) => setTimeout(() => reject(new Error(`${what} took over ${ms} ms`)), ms).unref())]);

type Raw = { lcp: number | null; cls: number; lt: number; ltMs: number; ttfb: number | null } | null;

/**
 * Starts the audit on a fresh page before it navigates: throttle on (phones), listeners on. The caller reads vitals
 * after load, unthrottles before the steps, and finishes after the screenshot.
 */
export async function startAudit(context: BrowserContext, page: Page, o: { width: number; host: string }) {
  const errors: string[] = [];
  let profile = profileFor(o.width);
  const consoleFirst: string[] = [];
  let consoleErrors = 0;
  const failedFirst: string[] = [];
  let failed = 0;
  const scripts = new Map<string, { bytes: number; encoding: string | null }>();
  const sizing: Promise<void>[] = [];
  const cache = { checked: 0, ok: 0, bad: [] as { path: string; header: string | null }[] };
  let vitals: ShotAudit['vitals'] = null;

  let cdp: Awaited<ReturnType<BrowserContext['newCDPSession']>> | null = null;
  if (profile.cpu > 1) {
    try {
      cdp = await context.newCDPSession(page);
      await cdp.send('Emulation.setCPUThrottlingRate', { rate: profile.cpu });
    } catch (error) {
      errors.push(`throttle: ${message(error)}`);
      profile = { ...profile, cpu: 1 };
      cdp = null;
    }
  }
  // Latency is a wait in a route of our own that then falls back to the guard's route (registered earlier, so it
  // runs after this one): CDP's emulated latency does not reach requests the guard intercepts (measured 2026-12-01).
  let latencyMs = profile.latencyMs;
  if (latencyMs > 0) {
    await page.route('**/*', async (route) => {
      if (latencyMs > 0) await new Promise((done) => setTimeout(done, latencyMs));
      return route.fallback();
    });
  }

  const fail = (text: string) => {
    failed += 1;
    if (failedFirst.length < FIRST) failedFirst.push(text);
  };
  page.on('console', (m) => {
    if (m.type() !== 'error') return;
    consoleErrors += 1;
    if (consoleFirst.length < FIRST) consoleFirst.push(line(m.text()));
  });
  page.on('pageerror', (e) => {
    consoleErrors += 1;
    if (consoleFirst.length < FIRST) consoleFirst.push(line(`Uncaught ${e.message}`));
  });
  page.on('requestfailed', (r: Request) => {
    const why = r.failure()?.errorText ?? 'failed';
    // Our guard's aborts and requests the page itself cancelled are not the product's failures.
    if (/ERR_BLOCKED_BY_CLIENT|ERR_ABORTED/.test(why)) return;
    fail(line(`${r.method()} ${bare(r.url())} ${why}`));
  });
  page.on('response', (r) => {
    if (r.status() >= 400) fail(line(`${r.request().method()} ${bare(r.url())} ${r.status()}`));
    try {
      const u = new URL(r.url());
      if (u.hostname === o.host && u.pathname.startsWith('/assets/') && r.status() < 300) {
        const header = r.headers()['cache-control'] ?? null;
        cache.checked += 1;
        if (longImmutable(header)) cache.ok += 1;
        else if (cache.bad.length < FIRST) cache.bad.push({ path: line(u.pathname), header: header === null ? null : line(header) });
      }
    } catch {
      /* unreadable URL */
    }
  });
  page.on('requestfinished', (r) => {
    if (r.resourceType() !== 'script') return;
    sizing.push(
      (async () => {
        const [sizes, response] = await Promise.all([r.sizes(), r.response()]);
        scripts.set(r.url().split('#')[0]!, { bytes: sizes.responseBodySize, encoding: response?.headers()['content-encoding'] ?? null });
      })().catch(() => undefined),
    );
  });

  return {
    /** After load and waitFor, before any step. */
    async readVitals(): Promise<void> {
      try {
        const raw = (await within(page.evaluate(READ_VITALS) as Promise<Raw>, 15_000, 'vitals')) ?? null;
        if (!raw) throw new Error('the observers did not start');
        const ms = (v: number | null) => (v === null ? null : Math.round(v));
        vitals = {
          lcpMs: ms(raw.lcp),
          cls: Math.round(raw.cls * 10_000) / 10_000,
          ttfbMs: ms(raw.ttfb),
          longTasks: { count: raw.lt, totalMs: Math.round(raw.ltMs) },
        };
      } catch (error) {
        errors.push(`vitals: ${message(error)}`);
      }
    },
    /** Steps and axe run at full speed. */
    async unthrottle(): Promise<void> {
      latencyMs = 0;
      if (!cdp) return;
      await cdp.send('Emulation.setCPUThrottlingRate', { rate: 1 }).catch(() => undefined);
    },
    /** After the screenshot: axe on the final state, then everything gathered. */
    async finish(): Promise<ShotAudit> {
      let a11y: ShotAudit['a11y'] = null;
      try {
        const { source, version } = axeSource();
        await within(page.evaluate(source), 10_000, 'loading axe');
        type V = { id: string; impact: Impact | null; help: string; count: number; selectors: string[] };
        const found = (await within(page.evaluate(RUN_AXE) as Promise<V[]>, 20_000, 'axe')).map((v) => ({
          ...v,
          impact: v.impact ?? 'minor',
          help: line(v.help),
          selectors: v.selectors.map(selector),
        }));
        const counts = Object.fromEntries(IMPACTS.map((i) => [i, found.filter((v) => v.impact === i).reduce((n, v) => n + v.count, 0)])) as Record<Impact, number>;
        const rules = found.sort((a, b) => IMPACTS.indexOf(a.impact) - IMPACTS.indexOf(b.impact) || b.count - a.count).slice(0, RULES);
        a11y = { pass: counts.critical + counts.serious === 0, axe: version, counts, rules };
      } catch (error) {
        errors.push(`axe: ${message(error)}`);
      }
      await within(Promise.allSettled(sizing), 5_000, 'sizes').catch(() => undefined);
      const entry = (await page.evaluate(ENTRY).catch(() => null)) as string | null;
      const hit = entry ? scripts.get(entry.split('#')[0]!) : undefined;
      let totalBytes = 0;
      for (const s of scripts.values()) totalBytes += s.bytes;
      const pageOverflowPx = (await within(page.evaluate(READ_OVERFLOW) as Promise<number>, 5_000, 'overflow').catch((error: unknown) => (errors.push(`overflow: ${message(error)}`), null))) as number | null;
      await cdp?.detach().catch(() => undefined);
      return {
        profile,
        pageOverflowPx,
        a11y,
        vitals,
        console: { errors: consoleErrors, first: consoleFirst },
        requests: { failed, first: failedFirst },
        js: { entry: entry ? bare(entry) : null, entryBytes: hit?.bytes ?? null, entryEncoding: hit?.encoding ?? null, totalBytes, files: scripts.size },
        cache: { pass: cache.checked ? cache.ok === cache.checked : null, ...cache },
        errors,
      };
    },
  };
}

export type Audit = Awaited<ReturnType<typeof startAudit>>;
