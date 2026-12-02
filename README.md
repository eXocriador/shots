# shots

[![ci](https://github.com/eXocriador/shots/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/eXocriador/shots/actions/workflows/ci.yml)
[![licence: MIT](https://img.shields.io/badge/licence-MIT-blue.svg)](LICENSE)

Screenshots and page audits of **your own** sites, for people and for AI agents. One warm browser behind a queue:
ask for a page, get it in light and dark at the widths you name, with accessibility and performance measured, kept
in a history you can diff. Agents use the same thing through MCP, and they can shoot only the hosts you registered.

![The viewer: one live shot with its themes and widths, its history and the compare modes](docs/screenshot.webp)

## What it does

- **Shoot**: a product and a path (or a full URL on a registered host), themes `light` / `dark`, widths 320–2560,
  viewport or full page, optional steps (click, type, scroll, wait) and a selector to wait for. Two captures run at a
  time; a run's variants are all or nothing.
- **Audit** (opt-in per run): axe-core violations (pass = no serious or critical), LCP, CLS, TTFB and long tasks under
  4× CPU throttling and 120 ms latency, console errors, failed requests, JavaScript bytes as sent, and whether
  `/assets/*` is cached immutable for a year.
- **History and diff**: every shot keeps its previous one in the same variant (theme, width, role, steps). The
  viewer shows them side by side, under a slider, or as a difference image; `changed` is the share of pixels that
  moved.
- **Sets**: saved lists of pages, shot again in one call.
- **Signed shots**: a robot account signs in to your product (its login form, or your identity provider) and shoots
  pages behind the login. Its browser state is stored encrypted, per product.
- **MCP**: `shoot`, `shoot_set`, `get_run`, `get_shot`, `list_shots`, `list_sets` for agents, behind a key.

## Why, next to the tools you know

- **Playwright MCP** gives an agent a whole browser: any URL, any click, its own session. That is the right tool for
  exploring; it is the wrong one to leave running for agents next to internal networks. shots gives agents a narrow
  verb ("shoot this page of my product") behind an allowlist and an SSRF guard, and keeps every result.
- **Lighthouse CI** audits pages in CI against budgets. shots measures a smaller set (axe, Web Vitals under
  throttling, bytes, caching) on the live site, on demand, next to the picture, so a person or an agent sees what a
  change did.
- **BackstopJS** and other visual regression tools compare against approved references in a test run. shots keeps a
  running history per variant instead of a reference set, and serves it in a web UI and over MCP.

## Quick start

Docker with Compose v2.

```bash
cp .env.example .env
# Fill POSTGRES_PASSWORD, BROWSER_PATH, SESSION_SECRET, ADMIN_TOKEN and API_KEY (openssl rand -hex 32 each).
docker compose up --build
```

Open http://localhost:3000 (exactly the address in `SITE_URL`: a sign-in from `127.0.0.1` is refused as another
origin) and sign in with `ADMIN_TOKEN`. Then register what may be shot, either at boot (`PRODUCTS_FILE`, see
`products.example.json` and the commented mount in `docker-compose.yml`) or with the API key:

```bash
export API_KEY="$(sed -n 's/^API_KEY=//p' .env)"
curl -X PUT http://localhost:3000/api/products \
  -H "authorization: Bearer $API_KEY" -H 'content-type: application/json' \
  -d '{"products":[{"id":"home","name":"Home page","hosts":["example.com"]}]}'
curl -X POST http://localhost:3000/api/shots \
  -H "authorization: Bearer $API_KEY" -H 'content-type: application/json' \
  -d '{"product":"home","path":"/","themes":["light","dark"],"widths":[390,1440],"audit":true}'
```

Every setting is described in `apps/api/src/env.ts`; `.env.example` lists the common ones.

### Sign-in

- `AUTH_MODE=token` (default): one admin who knows `ADMIN_TOKEN` (at least 32 characters). Five wrong tries in a
  minute from one address get `429`. The address is the socket peer unless `TRUST_PROXY` names the proxies in
  front (a hop count or CIDRs); only then does `X-Forwarded-For` count. A new `ADMIN_TOKEN` or `SESSION_SECRET`
  ends every token session.
- `AUTH_MODE=oidc`: any OpenID Connect provider (code flow with PKCE; ID tokens signed EdDSA, RS256 or ES256;
  endpoints from discovery). Register `<SITE_URL>/api/account/callback/<OIDC_NAME>` as the redirect URI. Either
  `OIDC_ADMIN_EMAILS` (these addresses get in as owner, nobody else does) or `OIDC_LEVEL_CLAIM` (the provider decides
  who gets in; the claim holds `owner`, `admin` or `member`, and a token without one of those is refused). With `offline_access` in `OIDC_SCOPES` the session is
  re-checked with the provider every 10 minutes; back-channel logout is supported at
  `/api/account/<OIDC_NAME>/logout`.

Levels: owner and admin shoot, pin, delete and edit sets; a member reads live anonymous shots only.

### The robot (signed shots)

`ROBOT_LOGIN` picks how the robot gets into a product, with `ROBOT_EMAIL`, `ROBOT_PASSWORD` and `STATE_KEY`:

- `form`: opens `ROBOT_START_PATH` on the product (default `/login`), fills `ROBOT_FORM_USER` and
  `ROBOT_FORM_PASSWORD` (CSS selectors), clicks `ROBOT_FORM_SUBMIT` and expects to land back on the product.
- `idp-json`: posts `{"email","password"}` as JSON to `ROBOT_IDP` + `ROBOT_IDP_SIGNIN_PATH` (an identity provider
  that sets its session cookie that way), then opens the product's sign-in start `ROBOT_START_PATH`.

`ROBOT_CHECK_PATH` (optional) is a JSON endpoint on the product whose `{"user": null}` means signed out; a capture
that lands on the provider or sees that answer signs in once more, then fails `SIGN_IN_FAILED`. A new login step is
one function in `apps/api/src/robot/session.ts` (`LoginStep`).

## Security model

- **Only registered hosts.** A request names a product or a URL on one of its hosts; anything else is refused before
  a browser sees it. Hosts must be public DNS names: no IP literals, no dotless names (container services), no
  ports, no userinfo, https only.
- **Every request of the page is checked before it leaves** the browser: non-https, IP literals, dotless names and
  userinfo are aborted; a main-frame navigation off the list fails the run `LEFT_ALLOWED_HOSTS` and nothing is
  stored; any request whose name resolves to a private address is aborted, a registered host's included. The
  requests the service makes through the browser itself (the version read, the signed-out check, the robot's
  provider sign-in) pass the same host and address check first.
- **What the guard cannot promise** (details in `SECURITY.md`). The name is resolved by the service and again by
  the browser, so a DNS answer that changes in between (rebinding) slips through. Redirect hops are not routed by Playwright: a hop onto a
  blocked or private URL marks the run (never stored), but that one request was already sent — a blind GET to, say,
  a cloud metadata address. Give the browser container an **egress firewall** that drops private ranges and
  `169.254.169.254`; with it, both gaps are closed.
- **The browser is a separate container** (`browser/Dockerfile`, Playwright `run-server`). Its endpoint is remote
  control of a browser, guarded by a secret path (`BROWSER_PATH`, at least 32 characters) that is masked in its
  log. In the bundled compose it listens on the internal `browser` network, shared with the web service only, and
  on `egress`, its way out to the sites, which only web and browser join. If other containers share its way out,
  bind `run-server` to its internal address (`--host`, with a fixed `ipv4_address`). It runs as a non-root user
  with `cap_drop: ALL`.
- **The web service** never fetches a product itself; every response carries a CSP (`script-src 'self'`,
  `frame-ancestors 'none'`), `X-Frame-Options: DENY`, `nosniff`, a referrer and a permissions policy. `/api/*` needs a session cookie or the `API_KEY` bearer; a
  bearer header never falls back to the cookie. Browser POSTs must carry the app's own `Origin`. `/mcp` needs
  `MCP_KEY`; keep it off the public route.
- **Secrets** are read only from the environment (`apps/api/src/env.ts`) and never logged; refresh tokens and the
  robot's browser state are encrypted at rest (AES-256-GCM).

## What shots reads from your pages

- **Theme**: the page is opened with `prefers-color-scheme` set, and `localStorage["<product id>.theme"]` is set to
  `light` or `dark` before any script runs. An app that keeps its theme elsewhere follows the media query.
- **Version**: if `https://<host>/health/ready` answers JSON with a `version` string, each shot records it (shown
  next to the shot). With `ROBOT_CHECK_PATH` set, a signed shot also reads that JSON endpoint. Both go through the
  browser and pass the same guard as the page's own requests; nothing else is fetched.

## Other API

- `PUT /api/imports?product=&path=&theme=&set=` (API key only): stores a PNG or WebP made elsewhere (a demo stand,
  a test run) as a shot with `source: stand`, so it sits in the gallery beside live shots.
- **Provider-driven erase and export** (OIDC mode, optional): with `OIDC_ACCOUNT_EVENTS=<event URI prefix>`, the
  provider may POST a short-lived token it signed with its ID-token keys (`typ: account+jwt`, one event
  `<prefix>erase` or `<prefix>export`, a single-use `jti`) as `account_token` to
  `/api/account/<OIDC_NAME>/erase` or `/export`; shots ends the person's sessions and erases their row, or answers
  their data as JSON. Off by default.

## MCP

`POST /mcp` speaks JSON-RPC (`tools/list`, `tools/call`) with `Authorization: Bearer <MCP_KEY>`. Bridge it to a
stdio client with any HTTP-to-stdio MCP proxy, from a host that can reach the service but not from the internet.

| tool | what |
|---|---|
| `shoot` | product + path or url, themes, widths, fullPage, role (`anon` / `signed`), steps, audit; `wait` returns the finished run |
| `shoot_set` | every page of a saved set, one run per page; themes and widths may be overridden |
| `get_run` | a run with its shots (and audits) |
| `get_shot` | one shot as WebP with its facts (`changed`, audit) |
| `list_shots` | shots, newest first, paged by `before` |
| `list_sets` | saved sets |

Failed runs carry `error`: `LEFT_ALLOWED_HOSTS`, `TIMEOUT`, `BROWSER_UNAVAILABLE`, `RESTARTED`, `SIGN_IN_FAILED`,
`NAVIGATION_FAILED` or `STEP_FAILED`.

## Development

Node 24, pnpm (via corepack), Docker. Setup, checks and the database tests: `CONTRIBUTING.md`. The code map, where
new work starts and the invariants a change must keep: `AGENTS.md`. Reporting a vulnerability and the threat model:
`SECURITY.md`.

```bash
corepack enable && pnpm install
pnpm lint && pnpm typecheck && pnpm test && pnpm build
pnpm dev:api   # :3000, needs DATABASE_URL and the env above
pnpm dev:web   # Vite, proxying the API
```

## Licence

MIT, see `LICENSE`. Third-party notices: `NOTICE`.
