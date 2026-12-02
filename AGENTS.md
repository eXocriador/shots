# shots — guide for agents and contributors

Screenshots and live audits of your own sites behind a host allowlist: a Fastify service drives one warm Playwright
browser in a separate container, keeps every shot in Postgres and on disk, serves a React UI, a JSON API and an MCP
endpoint. Read `README.md` for what it does and the security model; this file is how to work in the code.

## Code map

| path | what |
|---|---|
| `apps/api/src/index.ts` | boot: env, database pool, auth, queue, robot, server |
| `apps/api/src/env.ts` | every setting, read only here (`lib/env.ts` is the schema reader); `.env.example` lists the common ones |
| `apps/api/src/server.ts` | Fastify: health, CSRF origin check, error handler, `/api/account/me`, static SPA and its 404 |
| `apps/api/src/auth/` | sign-in: `token.ts` (admin token), `oidc.ts` (generic OIDC, PKCE, back-channel logout, refresh), `jwt.ts` (ID-token checks), `sessions.ts` and `store.ts` (server-side sessions), `crypto.ts` (cookies, safe redirect paths, AES-GCM) |
| `apps/api/src/shots/routes.ts` | the HTTP API (`/api/*`); `mcp.ts` the MCP endpoint (`/mcp`) |
| `apps/api/src/shots/targets.ts` | the allowlist: which product, host and URL may be shot, and which page requests may leave |
| `apps/api/src/shots/browser.ts` | the browser connection and `guardContext`, the per-request SSRF guard |
| `apps/api/src/shots/queue.ts`, `capture.ts`, `audit.ts`, `diff.ts` | the queue (two at a time, retries, drain on SIGTERM), one capture, the live audit, the pixel diff |
| `apps/api/src/shots/repo.ts`, `store.ts`, `sets.ts`, `library.ts` | Postgres rows, files on disk, saved sets, the gallery queries |
| `apps/api/src/robot/session.ts` | the robot's sign-in steps (`LoginStep`: `form`, `idp-json`) and its encrypted browser state |
| `apps/api/src/testing/` | test helpers: throwaway database, test OIDC issuer, in-memory repo, fake browser |
| `apps/api/db/migrations/` | dbmate SQL migrations, applied before the service starts |
| `packages/contract` | the HTTP contract types, shared by the API, the web app and (by hand) the e2e fixtures |
| `apps/web/src/` | Vite + React 19 + Tailwind 4. `screens/` one file per screen (lazy chunks in `screens.ts`), `routes.ts` what each screen reads before it is drawn, `data.ts` the cache, `film.tsx` strips and frames, `ui/` the UI parts (`ui/README.md`), `styles/` the screens' CSS in cascade order |
| `browser/` | the browser image: the official Playwright image plus its CLI, `run-server` behind a secret path |
| `e2e/` | Playwright: `shots.spec.ts` drives the screens on fixtures, `smoke.spec.ts` signs in to a built image; `run.sh` runs both in containers |
| `scripts/` | `notices.mjs` (third-party notices in the image), `check-playwright.mjs` (one Playwright version everywhere) |

New work, start from the closest existing one and follow its shape:

| new | start from |
|---|---|
| an API route | `apps/api/src/shots/routes.ts` + `routes.test.ts`; its types in `packages/contract/src/index.ts` and `e2e/fixtures.ts` |
| an MCP tool | `apps/api/src/shots/mcp.ts` |
| a page measurement | `apps/api/src/shots/audit.ts` + `audit.test.ts` |
| a migration | the newest file in `apps/api/db/migrations/` (additive; dbmate `-- migrate:up` / `-- migrate:down`) |
| a screen | `apps/web/src/screens/sets.tsx`, its line in `screens.ts`, its reads in `routes.ts`, its CSS in `styles/`, a fixture in `e2e/fixtures.ts` |
| a setting | a line in `apps/api/src/env.ts` (with `describe`), mapped in `readEnv`, listed in `.env.example` if common |

## Commands

Node 24, pnpm through corepack, Docker for the images and e2e.

```bash
corepack enable && pnpm install         # the workspace (apps/*, packages/*)
npm ci --prefix e2e                     # the e2e runner, its own lockfile
pnpm lint                               # oxlint on every package + the Playwright version check
pnpm typecheck && npm run --prefix e2e typecheck
pnpm test                               # Postgres tests skip without TEST_DATABASE_URL
TEST_DATABASE_URL=postgresql://postgres:test@localhost:5432/postgres pnpm test
pnpm build                              # api bundle (esbuild) + web (vite)
docker build -t shots . && docker build -f browser/Dockerfile -t shots-browser .
DB_NETWORK=<net> e2e/run.sh shots <env file with DATABASE_URL of an empty database>   # see the file's header
pnpm dev:api / pnpm dev:web             # local run; dev:web proxies the API
```

CI (`.github/workflows/ci.yml`) runs lint, typecheck, test with Postgres, build, the dependency audit and both image
builds. The image build runs lint, typecheck and the tests again, so a red check never ships.

## Conventions

- TypeScript `strict` with `noUncheckedIndexedAccess` and `exactOptionalPropertyTypes` everywhere; no `any`, no
  `@ts-ignore`. A lint disable is `oxlint-disable-next-line <rule>` with its reason on the line above.
- Every setting comes from `env.ts`; nothing else reads `process.env`. No default ever names a real host or provider:
  deployment-specific values live in the deployment's own config.
- The contract types live once in `packages/contract`; `e2e/fixtures.ts` serves the same shapes by hand. A route
  change touches both.
- Errors to clients carry a stable code; a 5xx never carries the error's own text. Two shapes exist and both are
  contract: the shots routes (`/api/shots`, `/api/runs`, `/api/sets`, `/api/products`, `/api/imports`) answer
  `{ code }` (`FORBIDDEN`, `QUEUE_FULL`, `key-only`, `not-found`, the target codes such as `UNKNOWN_HOST`); the
  server and account routes answer `{ detail: { code, params, source } }` (`signed-out`, `admin-only`,
  `invalid-origin`, `internal`). New routes follow the module they live in. MCP tools fail as `<code>: <text>`; a
  failed run carries one of the `error` codes listed in the README.
- A screen draws from the cache on its first frame: a new read goes into `needs` in `routes.ts`. A member reads
  live anonymous shots only, and no screen draws a control the server would refuse (`useCanEdit`).
- Tests are named by behaviour; DB tests use `testing/db.ts` (a fresh database per suite), never a shared one.
- English everywhere. Comments say why, not what changed. Example hosts are `example.com` or the reserved
  `.example` TLD.
- Commits: one line in the imperative, English, no prefix (`Refuse an OIDC sign-in without a known level`).

## Security invariants (do not weaken)

- **Allowlist.** Only hosts of registered products are shot. `resolveTarget` refuses non-https, IP literals, dotless
  names, ports and userinfo before the browser sees anything; `PUT /api/products` accepts only public DNS names
  (`isPublicName`).
- **SSRF guard.** `guardContext` checks every request of the page: off-list or private targets are aborted, a
  main-frame navigation off the list fails the run `LEFT_ALLOWED_HOSTS`, and a run that touched a blocked URL is
  never stored. A failed DNS lookup counts as private. Known gaps (DNS rebinding, the first redirect hop) are in
  `SECURITY.md`; the answer to them is an egress firewall, not a looser guard.
- **The browser endpoint is remote control.** It is guarded by `BROWSER_PATH` (at least 32 characters, checked in
  `env.ts`) and reachable only from networks the web service shares with it; never publish its port or log the
  path. `context.request` calls bypass the router, so each one passes `guard.permits` first.
- **Auth.** `/api/*` needs a session cookie or the `API_KEY` bearer; a bearer header never falls back to the cookie;
  empty keys never match; keys are compared in constant time. `/mcp` needs `MCP_KEY` and is off without it.
  `AUTH_MODE` is `token` or `oidc`, never off. In OIDC mode a missing or unknown level claim is a refusal.
- **Cookies.** Sessions are server-side rows; the cookie is `__Host-` prefixed, `HttpOnly`, `SameSite=Lax`, `Secure`
  (`SECURE_COOKIE=false` only for plain http on localhost). Non-GET `/api/*` must carry the app's own `Origin`.
  Redirect targets go through `safePath`.
- **Secrets** come only from the environment, are never logged (the request log drops query strings), and what is
  stored is encrypted (refresh tokens, robot state: AES-256-GCM). `ADMIN_TOKEN`, `SESSION_SECRET`, `API_KEY`,
  `MCP_KEY` and `STATE_KEY` are at least 32 characters (`env.ts` refuses to boot otherwise).

## What not to break

- The HTTP and MCP contracts: existing routes, fields and error codes are used by scripts and agents. Add, do not
  rename.
- Migrations are append-only: never edit the SQL of an applied migration, add a new one.
- Cookie names, the session table and the HKDF labels: changing them signs everyone out.
- Playwright is one version in five places (`scripts/check-playwright.mjs` lists them); move them together.
- The queue's drain on SIGTERM (runs in hand finish, the rest are re-queued) and its recovery at boot.
- The image runs as a non-root user with every capability dropped; keep it that way.
