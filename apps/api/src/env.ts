import { bool, enumOf, num, readSchema, str, url, type EnvSource } from './lib/env.js';

// Every setting comes from the environment and is read only here. `.env.example` lists the same names.

export const schema = {
  // ── public face ──
  SITE_URL: url({ optional: true, describe: 'Public origin of this service. Empty: https://DOMAIN, without DOMAIN http://localhost:3000.', example: 'https://shots.example.com' }),
  DOMAIN: str({ optional: true, describe: 'Public host; SITE_URL defaults to https://DOMAIN.', example: 'shots.example.com' }),

  // ── data ──
  DATABASE_URL: url({ optional: true, protocols: ['postgresql', 'postgres'], describe: 'Postgres; dbmate reads the same name.', example: 'postgresql://shots:<password>@postgres:5432/shots?sslmode=disable' }),
  DATA_DIR: str({ default: '/app/data', describe: 'Shot files and the robot state.' }),
  PRODUCTS_FILE: str({ optional: true, describe: 'JSON file with the products to allow, the body of PUT /api/products; read at boot.', example: '/app/products.json' }),

  // ── sign-in to this service ──
  AUTH_MODE: enumOf(['token', 'oidc'] as const, { default: 'token', describe: 'token: one admin with ADMIN_TOKEN. oidc: any OpenID Connect provider.' }),
  SESSION_SECRET: str({ min: 32, secret: true, describe: 'Flow-cookie HMAC and the key of stored refresh tokens: openssl rand -base64 48. A new value signs everyone out.' }),
  SESSION_DAYS: num({ default: 30, min: 1, describe: 'Session lifetime, days.' }),
  SECURE_COOKIE: bool({ default: true, describe: 'Secure cookie flag; false only for plain http on localhost.' }),
  ADMIN_TOKEN: str({ default: '', secret: true, describe: 'token mode: the admin sign-in token, at least 32 characters (openssl rand -hex 32).' }),
  ADMIN_EMAIL: str({ default: 'admin@localhost', describe: 'token mode: the address shown for the admin.' }),
  OIDC_ISSUER: url({ optional: true, describe: 'oidc mode: issuer URL; endpoints come from its /.well-known/openid-configuration.', example: 'https://id.example.com' }),
  OIDC_CLIENT_ID: str({ default: '', describe: 'oidc mode: client id.' }),
  OIDC_CLIENT_SECRET: str({ default: '', secret: true, describe: 'oidc mode: client secret.' }),
  OIDC_NAME: str({ default: 'oidc', describe: 'oidc mode: route name; the redirect URI is <SITE_URL>/api/account/callback/<name>.' }),
  OIDC_LABEL: str({ default: 'Single sign-on', describe: 'oidc mode: the sign-in button says "Continue with <label>".' }),
  OIDC_SCOPES: str({ default: 'openid email profile', describe: 'oidc mode: scopes. Add offline_access for a refresh token: the session is then re-checked every 10 minutes.' }),
  OIDC_LEVEL_CLAIM: str({ default: '', describe: 'oidc mode: ID token claim with the level (owner, admin, member). Empty: OIDC_ADMIN_EMAILS decides.' }),
  OIDC_ADMIN_EMAILS: str({ default: '', describe: 'oidc mode without a level claim: comma-separated addresses let in as owner; everyone else is refused.' }),
  OIDC_ACCOUNT_EVENTS: str({ default: '', describe: 'oidc mode, optional: event URI prefix of provider-signed erase/export requests. Empty: those routes are off.' }),
  OIDC_ALLOW_HTTP: bool({ default: false, describe: 'oidc mode: accept an http issuer (a local test issuer only).' }),

  // ── shooting ──
  BROWSER_WS: url({ optional: true, secret: true, protocols: ['ws', 'wss'], describe: 'Playwright run-server endpoint; its path is the secret BROWSER_PATH, at least 32 characters. Empty: every run fails BROWSER_UNAVAILABLE.', example: 'ws://browser:3000/<BROWSER_PATH>' }),
  API_KEY: str({ default: '', min: 32, secret: true, describe: 'Bearer key for scripts on /api/*: openssl rand -hex 32. Empty: no key access.' }),
  MCP_KEY: str({ default: '', min: 32, secret: true, describe: 'Bearer key on /mcp: openssl rand -hex 32. Empty: no /mcp.' }),

  // ── the robot: signed shots of your products ──
  ROBOT_LOGIN: enumOf(['none', 'form', 'idp-json'] as const, { default: 'none', describe: 'How the robot signs in to a product: none, form (the product\'s login form) or idp-json (a JSON password sign-in at an identity provider, then the product\'s sign-in start).' }),
  ROBOT_EMAIL: str({ default: '', describe: 'The robot account.' }),
  ROBOT_PASSWORD: str({ default: '', secret: true, describe: 'Its password.' }),
  STATE_KEY: str({ default: '', min: 32, secret: true, describe: 'Key of the robot browser state at rest (openssl rand -base64 32). A new value drops every stored state.' }),
  ROBOT_START_PATH: str({ default: '/login', describe: 'Path on the product where the robot starts: the login form (form) or the sign-in start (idp-json).' }),
  ROBOT_FORM_USER: str({ default: 'input[type=email], input[name=email], input[name=username]', describe: 'form: selector of the user field.' }),
  ROBOT_FORM_PASSWORD: str({ default: 'input[type=password]', describe: 'form: selector of the password field.' }),
  ROBOT_FORM_SUBMIT: str({ default: 'button[type=submit], input[type=submit]', describe: 'form: selector of the submit button.' }),
  ROBOT_IDP: url({ optional: true, protocols: ['https', 'http'], describe: 'Origin of the identity provider: allowed while signing in, and landing there in a signed shot means "signed out". Required for idp-json.', example: 'https://id.example.com' }),
  ROBOT_IDP_SIGNIN_PATH: str({ default: '', describe: 'idp-json: path on ROBOT_IDP that takes {"email","password"} as JSON and sets its session cookie.' }),
  ROBOT_CHECK_PATH: str({ default: '', describe: 'Optional JSON endpoint on the product; {"user": null} there means the robot is signed out.' }),

  SENTRY_DSN: str({ optional: true, secret: true, describe: 'Sentry DSN. Empty: no reporting.' }),

  // ── from the image and compose ──
  PORT: num({ default: 3000, describe: 'HTTP port.' }),
  HOST: str({ default: '0.0.0.0', describe: 'Interface.' }),
  APP_VERSION: str({ default: 'dev', describe: 'Build version: the version field in /health/*.' }),
  WEB_DIST: str({ optional: true, describe: 'Where to serve the SPA from. Empty: apps/web/dist next to it.' }),
  TRUST_PROXY: str({ default: '0', describe: 'Proxies in front that set X-Forwarded-For: a hop count (1 behind one reverse proxy) or comma-separated CIDRs. 0: trust none, the socket address is the client.' }),
  LOG_LEVEL: enumOf(['debug', 'info', 'warn', 'error'] as const, { default: 'info', describe: 'Log level.' }),
  NODE_ENV: enumOf(['development', 'test', 'production'] as const, { default: 'development', describe: 'Mode.' }),
};

export type AuthConfig =
  | { mode: 'token'; token: string; email: string }
  | {
      mode: 'oidc';
      issuer: string;
      clientId: string;
      clientSecret: string;
      name: string;
      label: string;
      scopes: string;
      levelClaim: string | null;
      adminEmails: string[];
      accountEvents: string | null;
      allowHttp: boolean;
    };

export type RobotLogin =
  | { kind: 'none' }
  | { kind: 'form'; startPath: string; user: string; password: string; submit: string }
  | { kind: 'idp-json'; startPath: string; signInPath: string };

export interface Env {
  port: number;
  host: string;
  siteUrl: string;
  databaseUrl: string | null;
  sessionSecret: string;
  sessionDays: number;
  secureCookie: boolean;
  auth: AuthConfig;
  browserWs: string | null;
  apiKey: string;
  mcpKey: string;
  robot: { login: RobotLogin; email: string; password: string; stateKey: string; idp: string | null; checkPath: string | null };
  dataDir: string;
  productsFile: string | null;
  sentryDsn: string | null;
  version: string;
  webDist: string;
  logLevel: string;
  trustProxy: number | string[] | false;
  production: boolean;
}

const ROUTE_NAME = /^[a-z0-9][a-z0-9-]{0,31}$/;
const trimSlash = (s: string) => s.replace(/\/+$/, '');
const path = (name: string, value: string): string => {
  if (!value.startsWith('/') || value.startsWith('//')) throw new Error(`environment: ${name} must be a path starting with /`);
  return value;
};

function readAuth(raw: ReturnType<typeof readSchema<typeof schema>>): AuthConfig {
  if (raw.AUTH_MODE === 'token') {
    if (raw.ADMIN_TOKEN.length < 32) throw new Error('environment: AUTH_MODE=token needs ADMIN_TOKEN of at least 32 characters');
    return { mode: 'token', token: raw.ADMIN_TOKEN, email: raw.ADMIN_EMAIL.trim().toLowerCase() };
  }
  const missing = (['OIDC_ISSUER', 'OIDC_CLIENT_ID', 'OIDC_CLIENT_SECRET'] as const).filter((name) => !raw[name]);
  if (missing.length) throw new Error(`environment: AUTH_MODE=oidc needs ${missing.join(', ')}`);
  if (!ROUTE_NAME.test(raw.OIDC_NAME)) throw new Error('environment: OIDC_NAME must match [a-z0-9-]{1,32}');
  const issuer = trimSlash(raw.OIDC_ISSUER!);
  if (!issuer.startsWith('https://') && !(raw.OIDC_ALLOW_HTTP && issuer.startsWith('http://'))) {
    throw new Error('environment: OIDC_ISSUER must be https (http only with OIDC_ALLOW_HTTP)');
  }
  const adminEmails = raw.OIDC_ADMIN_EMAILS.split(',').map((s) => s.trim().toLowerCase()).filter(Boolean);
  if (!raw.OIDC_LEVEL_CLAIM && adminEmails.length === 0) {
    throw new Error('environment: AUTH_MODE=oidc needs OIDC_LEVEL_CLAIM or OIDC_ADMIN_EMAILS, or nobody can sign in');
  }
  return {
    mode: 'oidc',
    issuer,
    clientId: raw.OIDC_CLIENT_ID,
    clientSecret: raw.OIDC_CLIENT_SECRET,
    name: raw.OIDC_NAME,
    label: raw.OIDC_LABEL,
    scopes: raw.OIDC_SCOPES.split(/\s+/).includes('openid') ? raw.OIDC_SCOPES.trim() : `openid ${raw.OIDC_SCOPES.trim()}`,
    levelClaim: raw.OIDC_LEVEL_CLAIM || null,
    adminEmails,
    accountEvents: raw.OIDC_ACCOUNT_EVENTS || null,
    allowHttp: raw.OIDC_ALLOW_HTTP,
  };
}

function readRobot(raw: ReturnType<typeof readSchema<typeof schema>>): RobotLogin {
  const startPath = path('ROBOT_START_PATH', raw.ROBOT_START_PATH);
  if (raw.ROBOT_LOGIN === 'form') {
    return { kind: 'form', startPath, user: raw.ROBOT_FORM_USER, password: raw.ROBOT_FORM_PASSWORD, submit: raw.ROBOT_FORM_SUBMIT };
  }
  if (raw.ROBOT_LOGIN === 'idp-json') {
    if (!raw.ROBOT_IDP || !raw.ROBOT_IDP_SIGNIN_PATH) throw new Error('environment: ROBOT_LOGIN=idp-json needs ROBOT_IDP and ROBOT_IDP_SIGNIN_PATH');
    return { kind: 'idp-json', startPath, signInPath: path('ROBOT_IDP_SIGNIN_PATH', raw.ROBOT_IDP_SIGNIN_PATH) };
  }
  return { kind: 'none' };
}

/** The run-server path is the only secret in front of a remote-controlled browser: never short. */
function readBrowserWs(value: string | null): string | null {
  if (value === null) return null;
  if (new URL(value).pathname.replace(/^\/+/, '').length < 32) throw new Error('environment: the path of BROWSER_WS (BROWSER_PATH) must be at least 32 characters');
  return value;
}

function readTrustProxy(value: string): number | string[] | false {
  if (/^\d+$/.test(value)) return Number(value) === 0 ? false : Number(value);
  const cidrs = value.split(',').map((s) => s.trim()).filter(Boolean);
  if (cidrs.every((c) => /^[0-9a-f:.]+(\/\d{1,3})?$/i.test(c))) return cidrs;
  throw new Error('environment: TRUST_PROXY must be a hop count or comma-separated CIDRs');
}

export function readEnv(source: EnvSource = process.env): Env {
  const raw = readSchema(schema, source);
  const siteUrl = raw.SITE_URL ?? (raw.DOMAIN ? `https://${raw.DOMAIN}` : 'http://localhost:3000');
  return {
    port: raw.PORT,
    host: raw.HOST,
    siteUrl: trimSlash(siteUrl),
    databaseUrl: raw.DATABASE_URL,
    sessionSecret: raw.SESSION_SECRET,
    sessionDays: raw.SESSION_DAYS,
    secureCookie: raw.SECURE_COOKIE,
    auth: readAuth(raw),
    browserWs: readBrowserWs(raw.BROWSER_WS),
    apiKey: raw.API_KEY,
    mcpKey: raw.MCP_KEY,
    robot: {
      login: readRobot(raw),
      email: raw.ROBOT_EMAIL.trim(),
      password: raw.ROBOT_PASSWORD,
      stateKey: raw.STATE_KEY,
      idp: raw.ROBOT_IDP ? new URL(raw.ROBOT_IDP).origin : null,
      checkPath: raw.ROBOT_CHECK_PATH ? path('ROBOT_CHECK_PATH', raw.ROBOT_CHECK_PATH) : null,
    },
    dataDir: raw.DATA_DIR,
    productsFile: raw.PRODUCTS_FILE,
    sentryDsn: raw.SENTRY_DSN,
    version: raw.APP_VERSION,
    webDist: raw.WEB_DIST ?? '',
    logLevel: raw.LOG_LEVEL,
    trustProxy: readTrustProxy(raw.TRUST_PROXY),
    production: raw.NODE_ENV === 'production',
  };
}
