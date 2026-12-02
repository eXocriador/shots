import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { BrowserPool } from '../shots/browser.js';
import { RunError } from '../shots/types.js';
import { createRobot, formLogin, idpJsonLogin, loginStepOf } from './session.js';

const product = { id: 'home', name: 'Home', hosts: ['example.com'], signed: false };
const browser = {} as BrowserPool;
const base = { browser, idp: null, email: 'robot@example.com', password: 'pw', stateKey: 'k'.repeat(32), dataDir: mkdtempSync(join(tmpdir(), 'robot-')) };
const codeOf = (p: Promise<unknown>) => p.then(() => 'ok', (e: unknown) => (e instanceof RunError ? `${e.code}: ${e.message}` : String(e)));

describe('the robot login step', () => {
  it('none: a signed shot fails SIGN_IN_FAILED and names the setting', async () => {
    const robot = createRobot({ ...base, login: loginStepOf({ kind: 'none' }, null) });
    expect(robot.configured).toBe(false);
    expect(await codeOf(robot.stateFor(product))).toBe('SIGN_IN_FAILED: ROBOT_LOGIN is none: signed shots are off');
  });

  it('a step without credentials fails SIGN_IN_FAILED before any browser is opened', async () => {
    const robot = createRobot({ ...base, password: '', login: formLogin({ startPath: '/login', user: 'input', password: 'input[type=password]', submit: 'button' }) });
    expect(await codeOf(robot.stateFor(product))).toMatch(/^SIGN_IN_FAILED: ROBOT_EMAIL, ROBOT_PASSWORD or STATE_KEY/);
  });

  it('picks the step by the setting; idp-json needs the provider', () => {
    expect(loginStepOf({ kind: 'form', startPath: '/login', user: 'a', password: 'b', submit: 'c' }, null)).not.toBeNull();
    expect(loginStepOf({ kind: 'idp-json', startPath: '/s', signInPath: '/p' }, null)).toBeNull();
    expect(loginStepOf({ kind: 'idp-json', startPath: '/s', signInPath: '/p' }, 'https://id.example.com')).not.toBeNull();
    expect(idpJsonLogin({ idp: 'https://id.example.com', signInPath: '/p', startPath: '/s' }).run).toBeTypeOf('function');
  });
});
