import type { Page, Route } from '@playwright/test';

// The contract of apps/api/src/shots/routes.ts, served from memory: the SPA's screens run on it without a browser
// container, a robot or a database. `mockApi` answers /api/account/me too, so a spec needs no sign-in.

type Theme = 'light' | 'dark';
type Role = 'anon' | 'signed';
interface ShootRequest {
  product?: string;
  path?: string;
  url?: string;
  themes?: Theme[];
  widths?: number[];
  fullPage?: boolean;
  role?: Role;
}
interface Run {
  id: string;
  createdAt: string;
  askedBy: string;
  product: string;
  path: string;
  request: ShootRequest;
  state: 'queued' | 'running' | 'done' | 'failed';
  error: string | null;
  errorDetail: string | null;
  attempts: number;
  startedAt: string | null;
  finishedAt: string | null;
}
interface Shot {
  id: string;
  runId: string;
  product: string;
  path: string;
  theme: Theme;
  width: number;
  height: number;
  fullPage: boolean;
  role: Role;
  bytes: number;
  version: string | null;
  consoleErrors: number;
  clipped: boolean;
  pinned: boolean;
  createdAt: string;
  source: 'live' | 'stand';
  set: string | null;
  variant: string;
  changed: number | null;
  audit?: unknown;
}
interface ShotSet {
  id: string;
  name: string;
  pages: { product: string; path: string }[];
  themes: Theme[];
  widths: number[];
  fullPage: boolean;
  role: Role;
  createdAt: string;
  updatedAt: string;
  lastRunAt: string | null;
}
interface Product {
  id: string;
  name: string;
  hosts: string[];
  signed: boolean;
}

export const OWNER = { id: 'u-owner', email: 'owner@example.com', name: null, level: 'owner', sessionId: 's-1' } as const;

export interface World {
  /** The session's level: a member reads `anon` live shots and is refused everything else. */
  level: 'owner' | 'admin' | 'member';
  products: Product[];
  runs: Run[];
  shots: Shot[];
  sets: ShotSet[];
  /** Calls answered 403: a screen that draws only what the level may use makes none. */
  refused: string[];
  /** Every request the page made, "METHOD /path?query". */
  calls: string[];
}

const viewport = (w: number) => (w < 600 ? 844 : Math.round(w * 0.625));
const VARIANTS: [number, Theme][] = [
  [1440, 'light'],
  [390, 'light'],
  [1440, 'dark'],
  [390, 'dark'],
];
/** `run-shot` → share of pixels that differ from the previous shot. */
const CHANGED: Record<string, number> = { '0-0': 0.034, '0-1': 0.0004, '0-3': 0.218, '1-2': 0.12 };
const PAGES: [product: string, path: string, version: string, full?: boolean][] = [
  ['shop', '/map', '5d2a7f1'],
  ['docs', '/week', '8b71786'],
  ['status', '/products', '24ad005'],
  ['home', '/', '77b1616', true],
  ['site', '/queue', '21eccb9'],
  ['wiki', '/library', '53ce398'],
];

/** Six products, 18 finished runs of four shots over three days, four older stand shots of the set "showcase"
 *  (76 shots: one page of 60 and a second), two failures. Three shots differ from their previous one (two of the
 *  newest shop run, one of docs), a fourth below the threshold. Two sets: "shop-showcase" owns the
 *  shop /map shots and has a page never shot, "landing" was never run. */
export function world(now = Date.now()): World {
  const products: Product[] = [
    { id: 'shop', name: 'shop', hosts: ['shop.example.com'], signed: false },
    { id: 'status', name: 'status', hosts: ['status.example.com'], signed: true },
    { id: 'home', name: 'home', hosts: ['example.com'], signed: false },
    { id: 'site', name: 'site', hosts: ['site.example.com'], signed: false },
    { id: 'docs', name: 'docs', hosts: ['docs.example.com'], signed: false },
    { id: 'wiki', name: 'wiki', hosts: ['wiki.example.com'], signed: false },
  ];
  const runs: Run[] = [];
  const shots: Shot[] = [];
  for (let i = 0; i < 18; i++) {
    const [product, path, version, full] = PAGES[i % PAGES.length]!;
    // Newest first, 35 minutes to 2.5 days back.
    const at = now - (35 + i * 200) * 60_000;
    const iso = (ms: number) => new Date(ms).toISOString();
    const run: Run = {
      id: `run-${i}`,
      createdAt: iso(at),
      askedBy: ['owner:u-owner', 'key:cli', 'key:mcp'][i % 3]!,
      product,
      path,
      request: { product, path, themes: ['light', 'dark'], widths: [1440, 390], fullPage: full === true, role: 'anon' },
      state: 'done',
      error: null,
      errorDetail: null,
      attempts: 1,
      startedAt: iso(at + 400),
      finishedAt: iso(at + 5200 + i * 130),
    };
    runs.push(run);
    VARIANTS.forEach(([width, theme], j) =>
      shots.push({
        id: `shot-${i}-${j}`,
        runId: run.id,
        product,
        path,
        theme,
        width,
        height: full ? (width < 600 ? 4600 : 3100) : viewport(width),
        fullPage: full === true,
        role: 'anon',
        bytes: Math.round((width * viewport(width)) / 6.2) * (theme === 'dark' ? 1.07 : 1),
        version,
        consoleErrors: i === 0 ? 2 : 0,
        clipped: false,
        pinned: i === 2 && j === 0,
        // Within a run the last variant is the newest.
        createdAt: iso(at + 1000 + (3 - j) * 900),
        source: 'live',
        set: product === 'shop' ? 'shop-showcase' : null,
        variant: full === true ? 'full' : 'view',
        // The six oldest runs have nothing before them.
        changed: i >= 12 ? null : (CHANGED[`${i}-${j}`] ?? 0),
        // The newest run was audited.
        audit: i === 0 ? auditOf(width) : null,
      }),
    );
  }
  // A stand's shots are imported one per run.
  VARIANTS.forEach(([width, theme], j) =>
    shots.push({
      id: `stand-${j}`,
      runId: `import-${j}`,
      product: 'home',
      path: '/',
      theme,
      width,
      height: viewport(width),
      fullPage: false,
      role: 'anon',
      bytes: 150_000,
      version: '77b1616',
      consoleErrors: 0,
      clipped: false,
      pinned: false,
      createdAt: new Date(now - 4 * 86_400_000 - j * 1000).toISOString(),
      source: 'stand',
      set: 'showcase',
      variant: 'view',
      changed: null,
    }),
  );
  const failed = (id: string, minutes: number, product: string, path: string, error: string, askedBy: string, errorDetail: string | null = null): Run => ({
    id,
    createdAt: new Date(now - minutes * 60_000).toISOString(),
    askedBy,
    product,
    path,
    request: { product, path, themes: ['dark'], widths: [1440, 390], role: 'anon' },
    state: 'failed',
    error,
    errorDetail,
    attempts: 2,
    startedAt: new Date(now - minutes * 60_000 + 300).toISOString(),
    finishedAt: new Date(now - minutes * 60_000 + 45_300).toISOString(),
  });
  runs.push(failed('run-timeout', 90, 'shop', '/timeline', 'TIMEOUT', 'owner:u-owner', 'capture took over 45000 ms (tried 2 times)'), failed('run-signin', 150, 'docs', '/inbox', 'SIGN_IN_FAILED', 'key:mcp'));
  runs.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  shots.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  const day = (n: number) => new Date(now - n * 86_400_000).toISOString();
  const sets: ShotSet[] = [
    { id: 'set-1', name: 'shop-showcase', pages: [{ product: 'shop', path: '/map' }, { product: 'shop', path: '/timeline' }], themes: ['light', 'dark'], widths: [1440, 390], fullPage: false, role: 'anon', createdAt: day(9), updatedAt: day(3), lastRunAt: runs[0]!.createdAt },
    { id: 'set-2', name: 'landing', pages: [{ product: 'home', path: '/' }, { product: 'docs', path: '/week' }, { product: 'status', path: '/products' }], themes: ['dark'], widths: [1440], fullPage: true, role: 'anon', createdAt: day(2), updatedAt: day(2), lastRunAt: null },
  ];
  return { level: 'owner', products, runs, shots, sets, calls: [], refused: [] };
}

const TINT: Record<string, string> = { shop: '#39c2a5', status: '#9aa6c0', site: '#b08cff', wiki: '#e0b340', docs: '#5fd08a', 'home': '#ff7a59' };
/** A drawn stand-in for a screenshot: a header, a title and rows in the product's tint. */
function picture(shot: Shot): string {
  const dark = shot.theme === 'dark';
  const [bg, panel, ink] = dark ? ['#0f1216', '#1a1f26', '#e6e9ee'] : ['#f3f5f7', '#ffffff', '#171b21'];
  const tint = TINT[shot.product] ?? '#8a93a0';
  const { width: w, height: h } = shot;
  const pad = w < 600 ? 16 : 32;
  let rows = '';
  for (let y = 150, i = 0; y < h - 40; y += 86, i++)
    rows += `<rect x="${pad}" y="${y}" width="${w - pad * 2}" height="70" rx="10" fill="${panel}"/><rect x="${pad + 16}" y="${y + 16}" width="6" height="38" rx="3" fill="${tint}"/><rect x="${pad + 36}" y="${y + 20}" width="${(w - pad * 2) * (0.3 + ((i * 37) % 40) / 100)}" height="10" rx="5" fill="${ink}" opacity=".8"/><rect x="${pad + 36}" y="${y + 42}" width="${(w - pad * 2) * 0.5}" height="8" rx="4" fill="${ink}" opacity=".3"/>`;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}" width="${w}" height="${h}" font-family="sans-serif"><rect width="${w}" height="${h}" fill="${bg}"/><rect width="${w}" height="60" fill="${panel}"/><text x="${pad}" y="38" font-size="18" font-weight="700" fill="${ink}">${shot.product}</text><circle cx="${w - pad - 14}" cy="30" r="14" fill="${tint}"/><text x="${pad}" y="118" font-size="${w < 600 ? 22 : 28}" font-weight="700" fill="${ink}">${shot.path}</text>${rows}</svg>`;
}

/** The contract's difference image: the shot dimmed, the differing pixels in one flat colour. */
function difference(shot: Shot): string {
  const { width: w, height: h } = shot;
  const marks = `<rect width="${w}" height="${h}" fill="#000" opacity=".62"/><rect x="${w * 0.08}" y="150" width="${w * 0.5}" height="70" fill="#ff2bd6"/><rect x="${w * 0.6}" y="16" width="28" height="28" fill="#ff2bd6"/>`;
  return picture(shot).replace('</svg>', `${marks}</svg>`);
}

const json = (route: Route, body: unknown, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });

/** Answers the contract's routes on `page` from `w`. A queued run advances one step on each read of it. */
function auditOf(width: number) {
  return {
    profile: width < 600 ? { cpu: 4, latencyMs: 120 } : { cpu: 1, latencyMs: 0 },
    a11y: {
      pass: false,
      axe: '4.14.1',
      counts: { critical: 2, serious: 1, moderate: 0, minor: 0 },
      rules: [
        { id: 'image-alt', impact: 'critical', help: 'Images must have alternative text', count: 2, selectors: ['main > img:nth-child(2)', '.card img'] },
        { id: 'color-contrast', impact: 'serious', help: 'Elements must meet minimum color contrast ratio thresholds', count: 1, selectors: ['.muted'] },
      ],
    },
    vitals: { lcpMs: width < 600 ? 2400 : 820, cls: 0.012, ttfbMs: width < 600 ? 310 : 95, longTasks: { count: 3, totalMs: 240 } },
    console: { errors: 2, first: ['Failed to load resource: the server responded with a status of 404 ()', 'Uncaught TypeError: x is undefined'] },
    requests: { failed: 1, first: ['GET https://shop.example.com/api/missing 404'] },
    js: { entry: 'https://shop.example.com/assets/index-3f9a.js', entryBytes: 412_000, entryEncoding: 'br', totalBytes: 655_000, files: 6 },
    cache: { pass: false, checked: 8, ok: 6, bad: [{ path: '/assets/index-3f9a.css', header: 'public, max-age=3600' }] },
    errors: [],
  };
}

export async function mockApi(page: Page, w: World = world()): Promise<World> {
  let serial = 0;
  /** Runs of a set, by id: their shots carry the set's name. */
  const ofSet = new Map<string, string>();
  const previousOf = (shot: Shot) =>
    w.shots.find((s) => s !== shot && s.product === shot.product && s.path === shot.path && s.theme === shot.theme && s.width === shot.width && s.role === shot.role && s.source === shot.source && s.createdAt < shot.createdAt);
  const step = (run: Run) => {
    if (run.state === 'queued') {
      run.state = 'running';
      run.startedAt = new Date().toISOString();
      return;
    }
    if (run.state !== 'running') return;
    const themes = run.request.themes ?? ['dark'];
    const widths = run.request.widths ?? [1440];
    const wanted = themes.flatMap((theme) => widths.map((width) => ({ theme, width })));
    const next = wanted.find((v) => !w.shots.some((s) => s.runId === run.id && s.theme === v.theme && s.width === v.width));
    if (next) {
      const before = w.shots.find((s) => s.product === run.product && s.path === run.path && s.theme === next.theme && s.width === next.width && s.source === 'live');
      w.shots.unshift({
        id: `new-${++serial}`,
        runId: run.id,
        product: run.product,
        path: run.path,
        theme: next.theme,
        width: next.width,
        height: viewport(next.width),
        fullPage: false,
        role: run.request.role ?? 'anon',
        bytes: 180_000,
        version: 'f00d123',
        consoleErrors: 0,
        clipped: false,
        pinned: false,
        createdAt: new Date().toISOString(),
        source: 'live',
        set: ofSet.get(run.id) ?? null,
        variant: 'view',
        // The first frame of a run differs from the one before it, the rest are the same picture.
        changed: before ? (next === wanted[0] ? 0.034 : 0) : null,
      });
    }
    if (w.shots.filter((s) => s.runId === run.id).length >= wanted.length) {
      run.state = 'done';
      run.finishedAt = new Date().toISOString();
    }
  };

  const NAME = /^[a-z0-9][a-z0-9-]{0,40}$/;
  /** A set body as the server checks it: the code of the refusal, or null. */
  const refusalOf = (body: Partial<ShotSet>, self?: ShotSet): string | null => {
    if (!NAME.test(body.name ?? '') || !body.pages || body.pages.length < 1 || body.pages.length > 40) return 'BAD_REQUEST';
    if (body.pages.some((p) => !w.products.some((x) => x.id === p.product) || !p.path.startsWith('/'))) return 'BAD_REQUEST';
    if (!body.themes?.length || !body.widths?.length || body.widths.length > 6 || body.widths.some((x) => x < 320 || x > 2560)) return 'BAD_REQUEST';
    return w.sets.some((s) => s !== self && s.name === body.name) ? 'NAME_TAKEN' : null;
  };

  await page.route(/\/api\/(account\/me|products|shots|runs|sets)(\/|\?|$)/, async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const method = request.method();
    const path = url.pathname;
    w.calls.push(`${method} ${path}${url.search}`);

    if (path === '/api/account/me') return json(route, { user: { ...OWNER, level: w.level }, signIn: 'ok', auth: { mode: 'token' }, account: null });
    if (path === '/api/products' && method === 'GET') return json(route, { products: w.products });
    // A member reads shots and nothing else.
    if (w.level === 'member' && (method !== 'GET' || !path.startsWith('/api/shots'))) {
      w.refused.push(`${method} ${path}`);
      return json(route, { code: 'FORBIDDEN' }, 403);
    }
    const mayRead = (s: Shot) => w.level !== 'member' || (s.role === 'anon' && s.source === 'live');

    if (path === '/api/sets' && method === 'GET') return json(route, { sets: [...w.sets].sort((a, b) => a.name.localeCompare(b.name)) });
    if (path === '/api/sets' && method === 'POST') {
      const body = request.postDataJSON() as ShotSet;
      const refusal = refusalOf(body);
      if (refusal) return json(route, { code: refusal }, refusal === 'NAME_TAKEN' ? 409 : 400);
      const at = new Date().toISOString();
      const set: ShotSet = { id: `set-new-${++serial}`, name: body.name, pages: body.pages, themes: body.themes, widths: body.widths, fullPage: body.fullPage, role: body.role, createdAt: at, updatedAt: at, lastRunAt: null };
      w.sets.push(set);
      return json(route, { set }, 201);
    }
    const oneSet = /^\/api\/sets\/([^/]+)(\/shoot)?$/.exec(path);
    if (oneSet) {
      const set = w.sets.find((s) => s.id === oneSet[1]);
      if (!set) return json(route, { code: 'not-found' }, 404);
      if (oneSet[2] && method === 'POST') {
        const at = new Date().toISOString();
        const runs = set.pages.map((p): Run => ({ id: `queued-${++serial}`, createdAt: at, askedBy: `owner:${OWNER.id}`, product: p.product, path: p.path, request: { product: p.product, path: p.path, themes: set.themes, widths: set.widths, fullPage: set.fullPage, role: set.role }, state: 'queued', error: null, errorDetail: null, attempts: 0, startedAt: null, finishedAt: null }));
        for (const run of runs) ofSet.set(run.id, set.name);
        w.runs.unshift(...runs);
        set.lastRunAt = at;
        return json(route, { runs }, 202);
      }
      if (method === 'PUT') {
        const body = request.postDataJSON() as ShotSet;
        const refusal = refusalOf(body, set);
        if (refusal) return json(route, { code: refusal }, refusal === 'NAME_TAKEN' ? 409 : 400);
        Object.assign(set, { name: body.name, pages: body.pages, themes: body.themes, widths: body.widths, fullPage: body.fullPage, role: body.role, updatedAt: new Date().toISOString() });
        return json(route, { set });
      }
      if (method === 'DELETE') {
        w.sets.splice(w.sets.indexOf(set), 1);
        return json(route, { ok: true });
      }
      return json(route, { code: 'not-found' }, 404);
    }

    if (path === '/api/shots' && method === 'POST') {
      const body = request.postDataJSON() as ShootRequest;
      let product = body.product ?? '';
      let target = body.path ?? '/';
      if (body.url !== undefined) {
        if (!body.url.startsWith('https://')) return json(route, { code: 'BAD_SCHEME' }, 400);
        const address = new URL(body.url);
        const found = w.products.find((p) => p.hosts.includes(address.hostname));
        if (!found) return json(route, { code: 'UNKNOWN_HOST' }, 400);
        product = found.id;
        target = address.pathname + address.hash;
      } else if (!w.products.some((p) => p.id === product) || !target.startsWith('/')) return json(route, { code: 'BAD_REQUEST' }, 400);
      if ((body.widths ?? []).some((x) => x < 320 || x > 2560) || (body.widths ?? []).length > 6) return json(route, { code: 'BAD_REQUEST' }, 400);
      const run: Run = { id: `queued-${++serial}`, createdAt: new Date().toISOString(), askedBy: `owner:${OWNER.id}`, product, path: target, request: body, state: 'queued', error: null, errorDetail: null, attempts: 0, startedAt: null, finishedAt: null };
      w.runs.unshift(run);
      return json(route, { run }, 202);
    }
    if (path === '/api/shots' && method === 'GET') {
      const product = url.searchParams.get('product');
      const target = url.searchParams.get('path');
      const before = url.searchParams.get('before');
      const source = url.searchParams.get('source');
      const set = url.searchParams.get('set');
      const changed = url.searchParams.get('changed') === '1';
      const limit = Math.min(Number(url.searchParams.get('limit') ?? 24), 60);
      const shots = w.shots
        .filter((s) => mayRead(s) && (!product || s.product === product) && (!target || s.path === target) && (!source || s.source === source) && (!set || s.set === set) && (!changed || (s.changed ?? 0) > 0.001) && (!before || s.createdAt < before))
        .slice(0, limit)
        // Lists leave the audit out, as the service does.
        .map(({ audit: _audit, ...rest }) => rest);
      return json(route, { shots, next: shots.length === limit ? shots.at(-1)!.createdAt : null });
    }
    if (path === '/api/runs' && method === 'GET') {
      const active = url.searchParams.get('active') === '1';
      // The queue starts what waits, oldest first, two runs at a time.
      const waiting = w.runs.filter((r) => r.state === 'queued').reverse();
      for (let busy = w.runs.filter((r) => r.state === 'running').length; active && busy < 2 && waiting.length > 0; busy++) step(waiting.shift()!);
      return json(route, { runs: w.runs.filter((r) => !active || r.state === 'queued' || r.state === 'running').slice(0, Number(url.searchParams.get('limit') ?? 30)) });
    }
    const run = /^\/api\/runs\/([^/]+)$/.exec(path);
    if (run) {
      const found = w.runs.find((r) => r.id === run[1]);
      if (!found) return json(route, { code: 'not-found' }, 404);
      step(found);
      return json(route, { run: found, shots: w.shots.filter((s) => s.runId === found.id) });
    }
    const one = /^\/api\/shots\/([^/]+)(\/file|\/pin|\/diff)?$/.exec(path);
    if (one) {
      const shot = w.shots.find((s) => s.id === one[1] && mayRead(s));
      if (!shot) return json(route, { code: 'not-found' }, 404);
      if (one[2] === '/diff') {
        if (shot.changed === null || !previousOf(shot)) return json(route, { code: 'NO_PREVIOUS' }, 404);
        return route.fulfill({ contentType: 'image/svg+xml', body: difference(shot) });
      }
      if (one[2] === '/file') return route.fulfill({ contentType: 'image/svg+xml', headers: { 'cache-control': 'private, max-age=600' }, body: picture(shot) });
      if (one[2] === '/pin') {
        shot.pinned = (request.postDataJSON() as { pinned: boolean }).pinned;
        return json(route, { ok: true });
      }
      if (method === 'DELETE') {
        w.shots.splice(w.shots.indexOf(shot), 1);
        return json(route, { ok: true });
      }
      return json(route, { shot, previous: previousOf(shot) ?? null });
    }
    return json(route, { code: 'not-found' }, 404);
  });
  return w;
}
