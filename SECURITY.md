# Security

## Reporting a vulnerability

Please report it privately through GitHub: **Security → Report a vulnerability** on this repository (private
vulnerability reporting). Do not open a public issue for it. Say what an attacker can do, from where, and how to
reproduce it; a proof of concept against your own deployment is welcome, never against someone else's.

You get an answer within a week. Fixes land on `main`; there are no maintained release branches.

## What shots trusts and what it does not

| | trusted | not trusted |
|---|---|---|
| **People** | the admin (token mode) or whoever the OIDC provider lets in at `owner` / `admin`; `member` reads live anonymous shots only | anyone without a session or a key |
| **Machines** | holders of `API_KEY` (scripts, admin level) and `MCP_KEY` (agents); the Postgres server; the OIDC provider's signed tokens | the pages being shot, their scripts and every request they make; DNS answers for those pages |
| **Network** | the internal networks between web, browser and Postgres | the public internet, including the registered sites themselves |

A shot is taken by a real browser running the target page's own JavaScript. shots therefore treats every page as
hostile: the browser runs in its own container, without capabilities and without any secret in its environment, and
every request it makes passes the guard below.

## What the design guarantees

- Only hosts of registered products are shot. Registration accepts public DNS names only (no IP literals, dotless
  names, ports or userinfo), https only.
- Every request of the page is checked before it leaves the browser: non-https, IP literals, dotless names and
  userinfo are aborted; a name that resolves to a private, loopback, link-local or otherwise non-public address is
  aborted, a registered host's included; a failed lookup counts as private. A main-frame navigation off the list
  fails the run and nothing of it is stored. Requests the service makes through the browser's own client (the
  version read, the signed-out check, the robot's provider sign-in) pass the same host and address check first.
- The browser endpoint (Playwright `run-server`) is remote control of a browser, behind a secret path of at least 32
  characters that is masked in its log. In the bundled compose it is reachable on the internal `browser` network
  (web only) and on `egress`, its way out, which only web and browser join; see "Known limits".
- `/api/*` needs a server-side session (cookie `__Host-` prefixed, `HttpOnly`, `SameSite=Lax`, `Secure`) or the API
  key as a bearer; a bearer never falls back to the cookie; non-GET requests must carry the app's own `Origin`.
  `/mcp` needs `MCP_KEY` and does not exist without it. `ADMIN_TOKEN`, `SESSION_SECRET`, `API_KEY`, `MCP_KEY` and
  `STATE_KEY` must be at least 32 characters (the OIDC client secret is whatever the provider issues).
- OIDC: authorization code flow with PKCE, state and nonce; ID tokens verified (EdDSA, RS256, ES256) against the
  provider's discovered keys, issuer and audience; a missing or unknown level claim is a refusal.
- Secrets come only from the environment and are never logged (the request log drops query strings); refresh tokens
  and the robot's browser state are encrypted at rest with AES-256-GCM. A 5xx answer never carries the error text.
- Every response carries a Content-Security-Policy (`default-src 'self'`, `script-src 'self'`, `object-src 'none'`,
  `frame-ancestors 'none'`), `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, a referrer policy and a
  permissions policy.
- The MCP endpoint applies the same queue cap as the API (`QUEUE_FULL`) and takes at most 10 messages per batch.
- Images run as non-root users; compose drops every capability and sets `no-new-privileges`.

## Known limits

- **DNS rebinding.** The guard resolves a name, then the browser resolves it again. A DNS server that answers a
  public address first and a private one a moment later slips past the check.
- **The first redirect hop.** Playwright does not route redirect hops, so a registered page that redirects to a
  private URL sends that one request before the guard sees it: a blind GET (the run is marked and never stored, and
  its response is not shown). That is enough to reach, for example, a cloud metadata endpoint.
- **What the bundled compose does about both:** the browser's way out, `egress`, is its own bridge that only web
  and browser join. Docker drops traffic between bridges, so a page cannot open containers on your other Docker
  networks, whatever a redirect or a rebound name points at. It does not filter anything else: the Docker host
  itself (its bridge gateway addresses and whatever listens there), your LAN and a cloud metadata endpoint stay
  reachable. No egress firewall ships with shots.
- **Advice that closes the rest:** add a host firewall rule for the browser's network that drops private ranges
  (`10.0.0.0/8`, `172.16.0.0/12`, `192.168.0.0/16`, `127.0.0.0/8`, `169.254.0.0/16`, `100.64.0.0/10`,
  `fc00::/7`, `fe80::/10`) and the metadata address `169.254.169.254`, so the browser can reach the public internet
  only. If it reaches your own sites through a reverse proxy on the same host, allow that one address and port.
- **Chromium runs without its own sandbox** (Playwright's default in containers). The container (non-root, no
  capabilities, no secrets, no volumes) is the wall. Do not run the browser image with more privileges.
- **`/mcp` is meant for a private network.** It is protected by `MCP_KEY` only, with no rate limit; keep it off the
  public route (a reverse proxy rule) and reach it from the hosts that run your agents.
- **The token sign-in limit is in memory**: five wrong tries a minute per client address, reset on restart and per
  process. `ADMIN_TOKEN` is at least 32 characters, so guessing is not the realistic threat; a leaked token is.
- **The browser's way out is a shared network.** `run-server` listens on every interface of its container, so in
  the bundled compose the web service reaches it on `egress` too; only the secret path stands there. If anything
  else joins that network, bind it to its internal address.
- **The robot's password goes where you point it.** With `ROBOT_LOGIN=form` it is typed into the login form of
  whichever registered product a signed shot is taken of; with `idp-json` it is posted to `ROBOT_IDP`. Use a
  dedicated low-privilege account, and register only products whose login form you trust with it.
- **`type` steps are stored.** The text of a `type` step is part of the run's request (`runs.request`) and is
  shown with the run; never put a real password or token into a step.
- **Shots are private data.** They are stored unencrypted on the data volume and served to every signed-in level;
  a `member` sees every live anonymous shot.
