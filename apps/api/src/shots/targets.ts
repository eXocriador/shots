import { isIP } from 'node:net';
import { z } from 'zod';
import { LIMITS, type Product, type ShootRequest } from './types.js';

// Only registered hosts are ever shot. Everything here runs before the browser sees a URL.

export type RefusalCode = 'UNKNOWN_HOST' | 'BAD_SCHEME' | 'BAD_REQUEST';

export class TargetRefused extends Error {
  constructor(
    readonly code: RefusalCode,
    message: string = code,
  ) {
    super(message);
  }
}

/** Test-only loosening for a fixture server on loopback http; production always uses the default. */
export interface RequestPolicy {
  secure: boolean;
}
const SECURE: RequestPolicy = { secure: true };

const bare = (hostname: string) => hostname.replace(/^\[|\]$/g, '');
const isIpLiteral = (hostname: string) => isIP(bare(hostname)) !== 0;

/** A public DNS name: lowercase labels, at least one dot, no IP literal, no trailing dot. */
export function isPublicName(host: string): boolean {
  if (host.length > 253 || isIpLiteral(host)) return false;
  return /^(?=.{1,253}$)([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z][a-z0-9-]{0,61}[a-z0-9]$/.test(host);
}

/**
 * Verdict for one request of a page. `blocked` — never sent: not https/wss, a name without a dot (a docker service),
 * an IP literal, userinfo. `off-list` — a host of somebody else: a subresource may load from it, the main frame may
 * not navigate there. `ok` — a listed host.
 */
export function isAllowedRequest(url: string, allowed: Set<string>, policy: RequestPolicy = SECURE): 'ok' | 'off-list' | 'blocked' {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return 'blocked';
  }
  // Inline content never leaves the browser.
  if (parsed.protocol === 'data:' || parsed.protocol === 'blob:') return 'ok';
  if (parsed.username || parsed.password) return 'blocked';
  const host = parsed.hostname.toLowerCase();
  if (policy.secure) {
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'wss:') return 'blocked';
    if (!isPublicName(host)) return 'blocked';
  } else if (!['http:', 'https:', 'ws:', 'wss:'].includes(parsed.protocol)) {
    return 'blocked';
  }
  return allowed.has(host) ? 'ok' : 'off-list';
}

export function allowedHosts(products: Pick<Product, 'hosts'>[]): Set<string> {
  return new Set(products.flatMap((p) => p.hosts.map((h) => h.toLowerCase())));
}

// ── the request ──────────────────────────────────────────────────────────

const selector = z.string().min(1).max(500);
const step = z.union([
  z.strictObject({ click: selector }),
  z.strictObject({ type: z.tuple([selector, z.string().max(2000)]) }),
  z.strictObject({ scroll: z.number().int().min(-50_000).max(50_000) }),
  z.strictObject({ wait: z.number().int().min(0).max(10_000) }),
]);

export const shootRequestSchema = z.strictObject({
  product: z.string().regex(/^[a-z0-9][a-z0-9-]{0,62}$/).optional(),
  path: z.string().max(2000).optional(),
  url: z.string().max(2000).optional(),
  themes: z.array(z.enum(['light', 'dark'])).min(1).max(2).optional(),
  widths: z.array(z.number().int().min(LIMITS.widthMin).max(LIMITS.widthMax)).min(1).max(LIMITS.widths).optional(),
  fullPage: z.boolean().optional(),
  role: z.enum(['anon', 'signed']).optional(),
  waitFor: selector.optional(),
  steps: z.array(step).max(LIMITS.steps).optional(),
  audit: z.boolean().optional(),
});

/** The body of `POST /api/shots` with the contract defaults filled in; throws `BAD_REQUEST`. */
export function parseShootRequest(body: unknown): Required<Pick<ShootRequest, 'themes' | 'widths' | 'fullPage' | 'role'>> & ShootRequest {
  const parsed = shootRequestSchema.safeParse(body ?? {});
  if (!parsed.success) throw new TargetRefused('BAD_REQUEST', parsed.error.issues.map((i) => `${i.path.join('.') || 'body'} ${i.message}`).join('; '));
  const r = parsed.data as ShootRequest;
  const unique = <T>(xs: T[]) => [...new Set(xs)];
  return {
    ...r,
    themes: unique(r.themes ?? ['dark']),
    widths: unique(r.widths ?? [1440]),
    fullPage: r.fullPage ?? false,
    role: r.role ?? 'anon',
  };
}

/**
 * Where a request points: `{product, path}` on the product's first host, or a full `url` on a listed host.
 * Throws `TargetRefused`: `BAD_SCHEME` for anything but https, `UNKNOWN_HOST` for a host off the list (localhost, IP
 * literals, dotless names, userinfo and ports other than 443 included), `BAD_REQUEST` for a malformed request.
 */
export function resolveTarget(req: ShootRequest, products: Pick<Product, 'id' | 'hosts'>[]): { product: string; path: string; url: URL } {
  if (req.url !== undefined) {
    if (req.product !== undefined || req.path !== undefined) throw new TargetRefused('BAD_REQUEST', 'url or product with path, not both');
    let url: URL;
    try {
      url = new URL(req.url);
    } catch {
      throw new TargetRefused('BAD_REQUEST', 'url is not an address');
    }
    if (url.protocol !== 'https:') throw new TargetRefused('BAD_SCHEME');
    const host = url.hostname.toLowerCase();
    if (url.username || url.password || url.port !== '' || !isPublicName(host)) throw new TargetRefused('UNKNOWN_HOST');
    const product = products.find((p) => p.hosts.some((h) => h.toLowerCase() === host));
    if (!product) throw new TargetRefused('UNKNOWN_HOST');
    // The fragment stays: hash-routed screens (`#p/<id>`) are pages of their own.
    return { product: product.id, path: `${url.pathname}${url.search}${url.hash}`, url };
  }
  if (req.product === undefined) throw new TargetRefused('BAD_REQUEST', 'product with path, or url');
  const path = req.path ?? '/';
  // A path starting with `//` would be read as another host.
  if (!path.startsWith('/') || path.startsWith('//') || /[\s\\]/.test(path)) throw new TargetRefused('BAD_REQUEST', 'path must start with /');
  const product = products.find((p) => p.id === req.product);
  const host = product?.hosts[0]?.toLowerCase();
  if (!product || !host || !isPublicName(host)) throw new TargetRefused('UNKNOWN_HOST');
  const url = new URL(path, `https://${host}`);
  if (url.hostname !== host || url.protocol !== 'https:') throw new TargetRefused('UNKNOWN_HOST');
  return { product: product.id, path: `${url.pathname}${url.search}${url.hash}`, url };
}
