/// <reference types="vitest/config" />
import { gzipSync } from 'node:zlib';
import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig, type Plugin } from 'vite';

// What the browser fetches before it can ask for anything else: the entry chunk and its static imports, JS only, gzip 9.
// The first screen's chunks come after, beside its data (main.tsx), and are not counted. React 19 alone is ~60 KB.
// Raise it here with the reason, never drop the check.
const ENTRY_BUDGET_KB = 110;

function entryBudget(limitKb: number): Plugin {
  return {
    name: 'entry-budget',
    apply: 'build',
    generateBundle(_options, bundle) {
      for (const entry of Object.values(bundle)) {
        if (entry.type !== 'chunk' || !entry.isEntry) continue;
        const seen = new Set<string>();
        const walk = (name: string) => {
          const chunk = bundle[name];
          if (seen.has(name) || chunk?.type !== 'chunk') return;
          seen.add(name);
          chunk.imports.forEach(walk);
        };
        walk(entry.fileName);
        const bytes = [...seen].reduce((sum, name) => sum + gzipSync((bundle[name] as { code: string }).code, { level: 9 }).length, 0);
        const kb = Math.round(bytes / 102.4) / 10;
        if (kb > limitKb) {
          const heaviest = [...seen]
            .flatMap((name) => Object.entries((bundle[name] as { modules: Record<string, { renderedLength: number }> }).modules))
            .sort((a, b) => b[1].renderedLength - a[1].renderedLength)
            .slice(0, 8)
            .map(([id, m]) => `  ${Math.round(m.renderedLength / 1024)} KB raw  ${id.replace(/^.*node_modules\/(?:\.pnpm\/[^/]+\/node_modules\/)?/, '')}`);
          this.error(`entry JS ${kb} KB gzip is over the ${limitKb} KB budget; heaviest modules:\n${heaviest.join('\n')}`);
        }
        this.info(`entry JS ${kb} KB gzip of ${limitKb} KB`);
      }
    },
  };
}

// In prod the same Fastify process serves the SPA from apps/web/dist; the proxy is only for
// `pnpm dev:web` next to `dev:api`. Tailwind 4 runs as a Vite plugin (no postcss, no
// tailwind.config); the theme is src/ui/tokens.css, imported by src/styles.css.
export default defineConfig({
  plugins: [react(), tailwindcss(), entryBudget(ENTRY_BUDGET_KB)],
  server: {
    proxy: {
      '/api': 'http://localhost:3000',
      '/health': 'http://localhost:3000',
    },
  },
  build: { outDir: 'dist', emptyOutDir: true },
  // Vitest blanks CSS by default; the contrast test reads the token sheet as text.
  test: { css: { include: [/\/ui\/tokens\.css/] } },
});
