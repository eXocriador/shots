#!/usr/bin/env node
// Installed as /usr/local/bin/playwright, ahead of the real CLI on PATH. run-server prints its full ws URL with the
// secret path and has no switch against it, so this shim runs the real CLI and masks the `--path` value in its output.
const { spawn } = require('node:child_process');

const args = process.argv.slice(2);
const at = args.indexOf('--path');
const secret = at >= 0 ? (args[at + 1] ?? '').replace(/^\/+/, '') : '';
const mask = (text) => (secret ? text.split(secret).join('<BROWSER_PATH>') : text);

const child = spawn(process.execPath, ['/usr/lib/node_modules/playwright/cli.js', ...args], { stdio: ['inherit', 'pipe', 'pipe'] });
child.stdout.on('data', (chunk) => process.stdout.write(mask(chunk.toString())));
child.stderr.on('data', (chunk) => process.stderr.write(mask(chunk.toString())));
for (const signal of ['SIGTERM', 'SIGINT']) process.on(signal, () => child.kill(signal));
child.on('exit', (code, signal) => process.exit(code ?? (signal ? 1 : 0)));
