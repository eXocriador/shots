import { describe, expect, it } from 'vitest';
import { readEnv } from './env.js';

const base = { APP_VERSION: 'abc1234', NODE_ENV: 'test', SESSION_SECRET: 'x'.repeat(32) };
const token = { ADMIN_TOKEN: 't'.repeat(32) };
const oidc = { AUTH_MODE: 'oidc', OIDC_ISSUER: 'https://id.example.com/', OIDC_CLIENT_ID: 'shots', OIDC_CLIENT_SECRET: 's', OIDC_LEVEL_CLAIM: 'level' };

describe('sign-in settings', () => {
  it('token is the default mode and needs ADMIN_TOKEN of 32 characters', () => {
    expect(readEnv({ ...base, ...token }).auth).toEqual({ mode: 'token', token: 't'.repeat(32), email: 'admin@localhost' });
    expect(() => readEnv(base)).toThrow(/ADMIN_TOKEN/);
    expect(() => readEnv({ ...base, ADMIN_TOKEN: 'short' })).toThrow(/ADMIN_TOKEN/);
  });

  it('oidc reads the client, trims the issuer and adds openid to the scopes', () => {
    const { auth } = readEnv({ ...base, ...oidc, OIDC_SCOPES: 'email profile offline_access' });
    expect(auth).toMatchObject({ mode: 'oidc', issuer: 'https://id.example.com', clientId: 'shots', name: 'oidc', levelClaim: 'level', scopes: 'openid email profile offline_access' });
  });

  it('oidc refuses to start without the client, with an http issuer, or with nobody who could sign in', () => {
    expect(() => readEnv({ ...base, AUTH_MODE: 'oidc', OIDC_ISSUER: oidc.OIDC_ISSUER })).toThrow(/OIDC_CLIENT_ID, OIDC_CLIENT_SECRET/);
    expect(() => readEnv({ ...base, ...oidc, OIDC_ISSUER: 'http://id.example.com' })).toThrow(/https/);
    expect(readEnv({ ...base, ...oidc, OIDC_ISSUER: 'http://localhost:4000', OIDC_ALLOW_HTTP: 'true' }).auth).toMatchObject({ issuer: 'http://localhost:4000' });
    expect(() => readEnv({ ...base, ...oidc, OIDC_LEVEL_CLAIM: '' })).toThrow(/OIDC_LEVEL_CLAIM or OIDC_ADMIN_EMAILS/);
    expect(readEnv({ ...base, ...oidc, OIDC_LEVEL_CLAIM: '', OIDC_ADMIN_EMAILS: 'A@example.com, b@example.com' }).auth).toMatchObject({ adminEmails: ['a@example.com', 'b@example.com'] });
  });

  it('a bad route name stops the boot', () => {
    expect(() => readEnv({ ...base, ...oidc, OIDC_NAME: '../x' })).toThrow(/OIDC_NAME/);
  });
});

describe('robot login', () => {
  it('none by default; idp-json needs the provider and its sign-in path', () => {
    expect(readEnv({ ...base, ...token }).robot.login).toEqual({ kind: 'none' });
    expect(() => readEnv({ ...base, ...token, ROBOT_LOGIN: 'idp-json' })).toThrow(/ROBOT_IDP/);
    const env = readEnv({ ...base, ...token, ROBOT_LOGIN: 'idp-json', ROBOT_IDP: 'https://id.example.com/x', ROBOT_IDP_SIGNIN_PATH: '/api/sign-in', ROBOT_START_PATH: '/api/account/sign-in/oidc' });
    expect(env.robot).toMatchObject({ idp: 'https://id.example.com', login: { kind: 'idp-json', signInPath: '/api/sign-in', startPath: '/api/account/sign-in/oidc' } });
  });

  it('form takes the selectors; paths must start with /', () => {
    expect(readEnv({ ...base, ...token, ROBOT_LOGIN: 'form' }).robot.login).toMatchObject({ kind: 'form', startPath: '/login', password: 'input[type=password]' });
    expect(() => readEnv({ ...base, ...token, ROBOT_LOGIN: 'form', ROBOT_START_PATH: 'https://evil.example/' })).toThrow(/ROBOT_START_PATH/);
  });
});

describe('the rest', () => {
  it('SITE_URL defaults from DOMAIN, then localhost', () => {
    expect(readEnv({ ...base, ...token, DOMAIN: 'shots.example.com' }).siteUrl).toBe('https://shots.example.com');
    expect(readEnv({ ...base, ...token }).siteUrl).toBe('http://localhost:3000');
  });

  it('lists every problem at once and never prints a secret value', () => {
    let message = '';
    try {
      readEnv({ SESSION_SECRET: 'short-secret-value', PORT: 'x' });
    } catch (error) {
      message = (error as Error).message;
    }
    expect(message).toMatch(/SESSION_SECRET/);
    expect(message).toMatch(/PORT/);
    expect(message).not.toMatch(/short-secret-value/);
  });
});

describe('keys', () => {
  it('API_KEY, MCP_KEY and STATE_KEY are off when empty and at least 32 characters when set', () => {
    const env = readEnv({ ...base, ...token });
    expect([env.apiKey, env.mcpKey, env.robot.stateKey]).toEqual(['', '', '']);
    for (const name of ['API_KEY', 'MCP_KEY', 'STATE_KEY']) {
      expect(() => readEnv({ ...base, ...token, [name]: 'k'.repeat(31) })).toThrow(new RegExp(name));
      expect(() => readEnv({ ...base, ...token, [name]: 'k'.repeat(32) })).not.toThrow();
    }
  });
});

describe('browser endpoint', () => {
  it('BROWSER_WS needs a path of at least 32 characters', () => {
    expect(readEnv({ ...base, ...token }).browserWs).toBeNull();
    expect(() => readEnv({ ...base, ...token, BROWSER_WS: 'ws://browser:3000/short' })).toThrow(/BROWSER_PATH/);
    expect(readEnv({ ...base, ...token, BROWSER_WS: `ws://browser:3000/${'p'.repeat(32)}` }).browserWs).toBe(`ws://browser:3000/${'p'.repeat(32)}`);
  });
});
