// Playwright must be one version everywhere: the browser image (tag and its CLI), the API's client, the e2e runner
// and its image. A Dependabot bump of one place fails lint here until the others follow.
import { readFileSync } from 'node:fs';

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
const json = (path) => JSON.parse(read(path));
const one = (text, re, what) => {
  const m = text.match(re);
  if (!m) throw new Error(`check-playwright: ${what} not found`);
  return m[1];
};

const browser = read('browser/Dockerfile');
const found = {
  'browser/Dockerfile FROM': one(browser, /^FROM mcr\.microsoft\.com\/playwright:v([\d.]+)-/m, 'the browser image tag'),
  'browser/Dockerfile CLI': one(browser, /playwright@([\d.]+)/, 'the CLI install'),
  'apps/api playwright-core': json('apps/api/package.json').dependencies['playwright-core'],
  'e2e @playwright/test': json('e2e/package.json').devDependencies['@playwright/test'],
  'e2e/run.sh image': one(read('e2e/run.sh'), /mcr\.microsoft\.com\/playwright:v([\d.]+)-/, 'the e2e image'),
};
const versions = new Set(Object.values(found));
if (versions.size !== 1) {
  for (const [where, version] of Object.entries(found)) process.stderr.write(`${where}: ${version}\n`);
  process.stderr.write('check-playwright: Playwright versions differ; move them together\n');
  process.exit(1);
}
process.stdout.write(`playwright ${[...versions][0]} everywhere\n`);
