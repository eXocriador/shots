/**
 * Bundle the service into one ESM file: workspace code is inlined, the service's direct npm dependencies stay
 * external and are installed into the image by `pnpm install --prod`. Workspace packages ship raw TypeScript, so
 * `tsc` into `dist` would leave imports Node cannot run. A shared dependency (`zod`) must stay external for every
 * importer, else two copies meet at runtime. esbuild erases types without checking them: `typecheck` is its own step.
 */
import { readFileSync } from 'node:fs';
import { build } from 'esbuild';

const here = new URL('.', import.meta.url);
const pkg = JSON.parse(readFileSync(new URL('package.json', here), 'utf8'));

await build({
  entryPoints: [new URL('src/index.ts', here).pathname],
  outfile: new URL('dist/index.js', here).pathname,
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node22',
  // A package name covers its subpaths.
  external: Object.entries(pkg.dependencies ?? {})
    .filter(([, range]) => !String(range).startsWith('workspace:'))
    .map(([name]) => name),
  // Stack traces in the log and Sentry point at `.ts` lines (`node --enable-source-maps` in CMD).
  sourcemap: true,
  // Inlined CommonJS from a workspace calls `require`, which ESM lacks without this line.
  banner: { js: "import { createRequire } from 'node:module'; const require = createRequire(import.meta.url);" },
  logLevel: 'info',
});
