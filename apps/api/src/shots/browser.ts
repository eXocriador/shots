import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';
import { chromium, type Browser, type BrowserContext, type BrowserContextOptions } from 'playwright-core';
import { isAllowedRequest, type RequestPolicy } from './targets.js';
import { RunError } from './types.js';

// The one connection to `shots-browser` (`playwright run-server`). One connection is one browser there, so the
// connection is closed after an idle minute: nobody shoots, no Chromium in memory.

export interface BrowserPool {
  /** A fresh context; throws `BROWSER_UNAVAILABLE` when the browser cannot be reached. */
  context(options: BrowserContextOptions): Promise<BrowserContext>;
  /** Whether the last connection is still up: after an error it tells "the browser went away" from "the page failed". */
  connected(): boolean;
  /** Start the idle timer; the next `context()` cancels it. */
  idle(): void;
  close(): Promise<void>;
}

export interface BrowserPoolOptions {
  /** `ws://shots-browser:3000/<secret path>`. */
  wsEndpoint?: string | null;
  /** Tests launch a local Chromium instead. */
  launch?: () => Promise<Browser>;
  connectTimeoutMs?: number;
  idleMs?: number;
}

export function createBrowserPool(options: BrowserPoolOptions): BrowserPool {
  const { wsEndpoint, launch, connectTimeoutMs = 15_000, idleMs = 60_000 } = options;
  let browser: Promise<Browser> | null = null;
  let timer: NodeJS.Timeout | null = null;
  let live = false;

  const open = async (): Promise<Browser> => {
    if (launch) return launch();
    if (!wsEndpoint) throw new RunError('BROWSER_UNAVAILABLE', 'BROWSER_WS is not set');
    return chromium.connect(wsEndpoint, { timeout: connectTimeoutMs });
  };

  const get = (): Promise<Browser> => {
    if (!browser) {
      const pending = open().then(
        (b) => {
          live = true;
          b.on('disconnected', () => {
            live = false;
            if (browser === pending) browser = null;
          });
          return b;
        },
        (error: unknown) => {
          browser = null;
          live = false;
          // The endpoint holds the secret path: never put it in a message.
          throw error instanceof RunError ? error : new RunError('BROWSER_UNAVAILABLE', 'cannot reach shots-browser');
        },
      );
      browser = pending;
    }
    return browser;
  };

  return {
    async context(contextOptions) {
      if (timer) clearTimeout(timer);
      timer = null;
      const b = await get();
      try {
        return await b.newContext(contextOptions);
      } catch {
        if (!b.isConnected()) browser = null;
        throw new RunError('BROWSER_UNAVAILABLE', 'shots-browser refused a new context');
      }
    },
    connected: () => live,
    idle() {
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => {
        const current = browser;
        browser = null;
        live = false;
        void current?.then((b) => b.close()).catch(() => undefined);
      }, idleMs);
      timer.unref();
    },
    async close() {
      if (timer) clearTimeout(timer);
      const current = browser;
      browser = null;
      live = false;
      await current?.then((b) => b.close()).catch(() => undefined);
    },
  };
}

// ── the request guard ────────────────────────────────────────────────────

const PRIVATE_V4 = [
  [0x00000000, 8], // 0.0.0.0/8
  [0x0a000000, 8], // 10/8
  [0x64400000, 10], // 100.64/10
  [0x7f000000, 8], // 127/8
  [0xa9fe0000, 16], // 169.254/16
  [0xac100000, 12], // 172.16/12
  [0xc0000000, 24], // 192.0.0/24, IETF protocol assignments
  [0xc0a80000, 16], // 192.168/16
  [0xc6120000, 15], // 198.18/15, benchmarking
  [0xe0000000, 3], // multicast and reserved
] as const;

/** An IPv4 address carried in the last 32 bits of an IPv6 one, dotted or as two hex groups; null if neither. */
function embeddedV4(tail: string): string | null {
  if (isIP(tail) === 4) return tail;
  const hex = /^([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(tail);
  if (!hex) return null;
  const n = (parseInt(hex[1]!, 16) << 16) | parseInt(hex[2]!, 16);
  return [n >>> 24, (n >>> 16) & 255, (n >>> 8) & 255, n & 255].join('.');
}

/** Loopback, private, link-local, CGNAT, ULA, multicast, NAT64: never a page's subresource. */
export function isPrivateAddress(address: string): boolean {
  if (isIP(address) === 4) {
    const n = address.split('.').reduce((acc, part) => (acc << 8) + Number(part), 0) >>> 0;
    return PRIVATE_V4.some(([base, bits]) => n >>> (32 - bits) === base >>> (32 - bits));
  }
  const a = address.toLowerCase();
  // IPv4-mapped: judged as the IPv4 address it is. NAT64 (64:ff9b::/96) may reach any IPv4 address behind the
  // gateway, so it is never a page's target.
  if (a.startsWith('::ffff:')) {
    const v4 = embeddedV4(a.slice(7));
    return v4 === null || isPrivateAddress(v4);
  }
  if (a.startsWith('64:ff9b:')) return true;
  // Unspecified, loopback and the deprecated IPv4-compatible ::/96 (`::7f00:1`): no public address starts with `::`.
  if (a.startsWith('::')) return true;
  // 6to4 (2002::/16) carries an IPv4 address in its next 32 bits.
  if (a.startsWith('2002:')) {
    const [, high = '', low = ''] = a.split(':');
    const v4 = embeddedV4(`${high || '0'}:${low || '0'}`);
    return v4 === null || isPrivateAddress(v4);
  }
  // ULA fc00::/7, link-local fe80::/10, site-local fec0::/10, multicast ff00::/8.
  return /^f[cd]/.test(a) || /^fe[89a-f]/.test(a) || a.startsWith('ff');
}

export interface Guard {
  /** Set when the page reached for something it may not: the capture is thrown away. */
  readonly left: string | null;
  /** A main-frame navigation reached `signInHost`: the robot's state is stale. The page is aborted, never stored. */
  readonly signedOut: boolean;
  /** Opens the provider's host for the robot's sign-in only. */
  allow(host: string): void;
  /**
   * The same host and address check for a request the service makes through the context (`context.request`), which
   * the router never sees: true only for an allowed URL whose name resolves to public addresses.
   */
  permits(url: string): Promise<boolean>;
}

export interface GuardOptions {
  allowed: Set<string>;
  policy?: RequestPolicy;
  /** The provider's host in a signed capture: landing there means "signed out", not "left the list". */
  signInHost?: string;
  /** Resolves a name; production uses DNS, tests a stub. */
  resolve?: (host: string) => Promise<string[]>;
}

const resolveAll = async (host: string) => (await lookup(host, { all: true, verbatim: true })).map((r) => r.address);

/**
 * Every request of the context passes here before it leaves. `blocked` is aborted; a main-frame navigation off the
 * list is aborted and marks the capture `LEFT_ALLOWED_HOSTS`; any other request, a registered host's included, is
 * aborted when its name resolves to a private address.
 *
 * `context.request` calls bypass the router: they go through `permits` first (capture.ts, robot/session.ts).
 *
 * Limits, on purpose stated: the name is resolved here and again by the browser, so a DNS answer that changes in
 * between (rebinding) is not caught; redirect hops are not routed by Playwright, so `request` events see them only
 * after they were sent — a redirect onto a blocked URL marks the capture (never stored) but the hop itself went out.
 * An egress firewall on the browser container (no private ranges, no metadata address) closes both.
 */
export async function guardContext(context: BrowserContext, options: GuardOptions): Promise<Guard> {
  const policy = options.policy ?? { secure: true };
  const allowed = new Set(options.allowed);
  const resolve = options.resolve ?? resolveAll;
  const names = new Map<string, Promise<boolean>>();
  const state = { left: null as string | null, signedOut: false };
  const signInHost = options.signInHost?.toLowerCase();
  const isSignIn = (url: string) => {
    try {
      return signInHost !== undefined && new URL(url).hostname.toLowerCase() === signInHost;
    } catch {
      return false;
    }
  };
  const mark = (url: string) => {
    state.left ??= new URL(url).host || 'unknown';
  };
  const isPrivateName = (host: string) => {
    let verdict = names.get(host);
    if (!verdict) {
      verdict = resolve(host).then(
        (addresses) => addresses.length === 0 || addresses.some(isPrivateAddress),
        () => true,
      );
      names.set(host, verdict);
    }
    return verdict;
  };

  await context.route('**/*', async (route) => {
    const request = route.request();
    const url = request.url();
    const verdict = isAllowedRequest(url, allowed, policy);
    const mainFrame = request.isNavigationRequest() && request.frame().parentFrame() === null;
    if (mainFrame && verdict === 'off-list' && isSignIn(url)) {
      state.signedOut = true;
      return route.abort('blockedbyclient');
    }
    if (verdict === 'blocked' || (verdict === 'off-list' && mainFrame)) {
      if (mainFrame || verdict === 'blocked') mark(url);
      return route.abort('blockedbyclient');
    }
    // A registered host is resolved too: a product name that points into a private network is never opened.
    if (policy.secure && (await isPrivateName(new URL(url).hostname))) {
      mark(url);
      return route.abort('blockedbyclient');
    }
    return route.continue();
  });

  // Redirect hops and anything the router did not see.
  context.on('request', (request) => {
    const url = request.url();
    const verdict = isAllowedRequest(url, allowed, policy);
    const mainFrame = request.isNavigationRequest() && request.frame().parentFrame() === null;
    if (mainFrame && verdict === 'off-list' && isSignIn(url)) state.signedOut = true;
    else if (verdict === 'blocked' || (verdict === 'off-list' && mainFrame)) mark(url);
  });

  await context.routeWebSocket(
    () => true,
    (ws) => {
      if (isAllowedRequest(ws.url(), allowed, policy) === 'ok') ws.connectToServer();
      else void ws.close({ code: 1008, reason: 'not allowed' });
    },
  );

  return {
    get left() {
      return state.left;
    },
    get signedOut() {
      return state.signedOut;
    },
    allow: (host) => void allowed.add(host.toLowerCase()),
    async permits(url) {
      if (isAllowedRequest(url, allowed, policy) !== 'ok') return false;
      return !(policy.secure && (await isPrivateName(new URL(url).hostname)));
    },
  };
}
