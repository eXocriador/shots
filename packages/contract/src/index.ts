// The HTTP contract of shots: the API serves it, the web app and scripts read it. Types and constants only.

export type Theme = 'light' | 'dark';
export type Role = 'anon' | 'signed';
export type Step = { click: string } | { type: [selector: string, text: string] } | { scroll: number } | { wait: number };

export type ShootRequest = {
  product?: string;
  path?: string;
  url?: string;
  themes?: Theme[];
  widths?: number[];
  fullPage?: boolean;
  role?: Role;
  waitFor?: string;
  steps?: Step[];
  /** Measure the page as well: axe, vitals, console, failed requests, JS weight, caching (`ShotAudit`). */
  audit?: boolean;
};

/** What a run was asked: a shoot, or an import of a stand's shot. */
export type RunRequest = (ShootRequest & { set?: string }) | { imported: true; set: string };

export type Source = 'live' | 'stand';

export type RunState = 'queued' | 'running' | 'done' | 'failed';

export type Run = {
  id: string;
  createdAt: string;
  askedBy: string;
  product: string;
  path: string;
  request: RunRequest;
  state: RunState;
  error: string | null;
  /** Why it failed in words: the step, the selector, the browser's own message. */
  errorDetail: string | null;
  /** How many times the queue took it: a transient failure is tried once more. */
  attempts: number;
  startedAt: string | null;
  finishedAt: string | null;
};

export type Shot = {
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
  source: Source;
  set: string | null;
  /** Beside theme and width: `view` or `full`, then `:s<count>-<hash>` when steps ran before the picture. */
  variant: string;
  /** Share of pixels (0..1) that differ from `previous`; null: no previous or another width. */
  changed: number | null;
  createdAt: string;
  /** Only on reads of one run or one shot; null when the run did not ask for an audit. Lists leave it out. */
  audit?: ShotAudit | null;
};

export type Impact = 'critical' | 'serious' | 'moderate' | 'minor';

/** What one audit measured on a page at one theme and width. */
export type ShotAudit = {
  /** CPU slowdown and added request latency the page ran under: 4× and 120 ms below 600 px, none above. */
  profile: { cpu: number; latencyMs: number };
  /** How far the page scrolls past one screen at the shot's viewport (the document, or the app's own `main` when that is the scroller); 0 fits, null: not measured, absent on older runs. */
  pageOverflowPx?: number | null;
  /** axe-core; pass = no serious or critical violation. null: axe could not run (see errors). */
  a11y: {
    pass: boolean;
    axe: string;
    counts: Record<Impact, number>;
    rules: { id: string; impact: Impact; help: string; count: number; selectors: string[] }[];
  } | null;
  /** Read after load, network idle and waitFor, before any step. */
  vitals: { lcpMs: number | null; cls: number; ttfbMs: number | null; longTasks: { count: number; totalMs: number } } | null;
  console: { errors: number; first: string[] };
  requests: { failed: number; first: string[] };
  /** Encoded (as sent) sizes in bytes. */
  js: { entry: string | null; entryBytes: number | null; entryEncoding: string | null; totalBytes: number; files: number };
  /** `/assets/*` of the page's host: ok = `immutable` and max-age ≥ 1 year. pass null: none seen. */
  cache: { pass: boolean | null; checked: number; ok: number; bad: { path: string; header: string | null }[] };
  /** Parts that could not be measured: `axe: …`, `throttle: …`, `vitals: …`. */
  errors: string[];
};

export type SetPage = { product: string; path: string; waitFor?: string; steps?: Step[] };
export type ShotSet = {
  id: string;
  name: string;
  pages: SetPage[];
  themes: Theme[];
  widths: number[];
  fullPage: boolean;
  role: Role;
  createdAt: string;
  updatedAt: string;
  lastRunAt: string | null;
};

/** The session's level; anything unknown is `member`. */
export type Level = 'owner' | 'admin' | 'member';

export type Product = { id: string; name: string; hosts: string[]; signed: boolean };

export const RUN_ERRORS = [
  'LEFT_ALLOWED_HOSTS',
  'TIMEOUT',
  'BROWSER_UNAVAILABLE',
  'RESTARTED',
  'SIGN_IN_FAILED',
  'NAVIGATION_FAILED',
  'STEP_FAILED',
] as const;
export type RunErrorCode = (typeof RUN_ERRORS)[number];

/** Limits of the contract. */
export const LIMITS = {
  widthMin: 320,
  widthMax: 2560,
  /** Widths in one request. */
  widths: 6,
  steps: 10,
  fullPageMax: 12_000,
  idleMs: 8_000,
  captureMs: 45_000,
  /** An audit capture: throttled loads and axe take longer. */
  auditCaptureMs: 90_000,
  concurrency: 2,
  keep: 10,
  runsMax: 100,
  shotsMax: 60,
  importBytes: 8 * 1024 * 1024,
  queuedMax: 200,
  setPages: 60,
  changedMin: 0.001,
  /** Shared by every attempt of a run. */
  attempts: 2,
  errorDetail: 600,
  /** Differences are counted on pictures this wide; the difference image is at most this wide. */
  diffWidth: 720,
  diffImageWidth: 1600,
  /** On SIGTERM the runs in hand get this long to finish; the rest go back to the queue. */
  drainMs: 25_000,
} as const;

/** Viewport height of the contract: round(width × 0.625), 844 below 600. */
export const viewportHeight = (width: number): number => (width < 600 ? 844 : Math.round(width * 0.625));

/** The body of `POST /api/sets` and `PUT /api/sets/:name`. */
export type SetBody = Pick<ShotSet, 'name' | 'pages' | 'themes' | 'widths' | 'fullPage' | 'role'>;

/** What the sign-in screen draws: a token field, or one button that starts the provider's sign-in. */
export type SignInInfo = { mode: 'token' } | { mode: 'oidc'; label: string; start: string };

/** `GET /api/account/me`. `signIn: 'unavailable'`: the provider has not confirmed the session for 12 h. */
export interface Me {
  user: { id: string; email: string; name: string | null; level: Level; sessionId: string } | null;
  signIn: 'ok' | 'unavailable';
  auth: SignInInfo;
  /** oidc mode: the identity provider's own page (the exo account); a sign-out lands there. */
  account: string | null;
}

/** A row of `GET /api/admin/people`: everyone who has signed in. */
export interface Person {
  id: string;
  email: string;
  name: string | null;
  createdAt: string;
}
