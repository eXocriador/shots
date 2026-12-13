// @vitest-environment node
import { describe, expect, it } from 'vitest';
// Through Vite, as the app reads it: typed by vite/client, no node types in a browser package.
import css from './tokens.css?raw';

// AC4: every pair of the contrast decision meets its floor in both themes, read from tokens.css itself.

type Theme = 'light' | 'dark';
type Rgba = { r: number; g: number; b: number; a: number };

/** Splits at `sep` outside parentheses. */
function splitTop(text: string, sep: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (ch === '(') depth++;
    else if (ch === ')') depth--;
    else if (ch === sep && depth === 0) {
      parts.push(text.slice(start, i));
      start = i + 1;
    }
  }
  parts.push(text.slice(start));
  return parts;
}

/** Declarations of the `:root, [data-theme] { … }` block. */
function themeBlock(source: string): Map<string, string> {
  const clean = source.replace(/\/\*[\s\S]*?\*\//g, '');
  const want = [':root', '[data-theme]'].join('|');
  for (const match of clean.matchAll(/([^{};]+)\{([^{}]*)\}/g)) {
    const selector = splitTop(match[1] ?? '', ',')
      .map((s) => s.replace(/\s+/g, ' ').trim())
      .sort()
      .join('|');
    if (selector !== want) continue;
    const decls = new Map<string, string>();
    for (const decl of splitTop(match[2] ?? '', ';')) {
      const colon = decl.indexOf(':');
      if (colon < 0) continue;
      const name = decl.slice(0, colon).trim();
      if (name.startsWith('--')) decls.set(name, decl.slice(colon + 1).replace(/\s+/g, ' ').trim());
    }
    return decls;
  }
  throw new Error('tokens.css: no `:root, [data-theme] { … }` block');
}

const decls = themeBlock(css);

/** The token's value in a theme, `light-dark()` picked and `var()` followed. */
function resolve(token: string, theme: Theme, seen: string[] = []): string {
  if (seen.includes(token)) throw new Error(`tokens.css: var() cycle ${[...seen, token].join(' → ')}`);
  const raw = decls.get(token);
  if (raw === undefined) throw new Error(`tokens.css: ${token} is not declared in the theme block`);
  return resolveValue(raw, theme, [...seen, token]);
}

function resolveValue(value: string, theme: Theme, seen: string[]): string {
  const v = value.trim();
  const ld = /^light-dark\(([\s\S]*)\)$/.exec(v);
  if (ld) {
    const branches = splitTop(ld[1] ?? '', ',');
    if (branches.length !== 2) throw new Error(`tokens.css: light-dark() needs two values: ${v}`);
    return resolveValue(branches[theme === 'light' ? 0 : 1] ?? '', theme, seen);
  }
  const ref = /^var\(\s*(--[\w-]+)\s*(?:,([\s\S]*))?\)$/.exec(v);
  if (ref) {
    const name = ref[1] ?? '';
    if (!decls.has(name) && ref[2] !== undefined) return resolveValue(ref[2], theme, seen);
    return resolve(name, theme, seen);
  }
  return v;
}

function parseColor(value: string): Rgba {
  const v = value.trim().toLowerCase();
  const hex = /^#([0-9a-f]{3,8})$/.exec(v);
  if (hex) {
    let h = hex[1] ?? '';
    if (h.length === 3 || h.length === 4) h = [...h].map((c) => c + c).join('');
    if (h.length !== 6 && h.length !== 8) throw new Error(`not a colour: ${value}`);
    const n = (i: number) => parseInt(h.slice(i, i + 2), 16);
    return { r: n(0), g: n(2), b: n(4), a: h.length === 8 ? n(6) / 255 : 1 };
  }
  const rgb = /^rgba?\(([^)]*)\)$/.exec(v);
  if (rgb) {
    const [channels = '', alpha] = (rgb[1] ?? '').split('/');
    const parts = channels.split(/[\s,]+/).filter(Boolean);
    const extra = alpha ?? (parts.length === 4 ? parts[3] : undefined);
    const num = (s: string, max: number) => (s.endsWith('%') ? (parseFloat(s) / 100) * max : parseFloat(s));
    const [r = '', g = '', b = ''] = parts;
    return { r: num(r, 255), g: num(g, 255), b: num(b, 255), a: extra === undefined ? 1 : num(extra.trim(), 1) };
  }
  throw new Error(`not a colour this test reads: ${value}`);
}

const color = (token: string, theme: Theme) => parseColor(resolve(token, theme));

function over(top: Rgba, under: Rgba): Rgba {
  const mix = (t: number, u: number) => t * top.a + u * (1 - top.a);
  return { r: mix(top.r, under.r), g: mix(top.g, under.g), b: mix(top.b, under.b), a: 1 };
}

function luminance({ r, g, b }: Rgba): number {
  const lin = (c: number) => {
    const s = c / 255;
    return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
}

function contrast(fg: Rgba, bg: Rgba): number {
  const [hi, lo] = [luminance(fg), luminance(bg)].sort((x, y) => y - x) as [number, number];
  return (hi + 0.05) / (lo + 0.05);
}

const SURFACES = ['--surface-page', '--surface-sunken', '--surface-raised', '--surface-lift'];
// shots: amber `--accent` is a fill in both themes; as text or a line it is `--accent-ink`.
const TONES = ['--accent-ink', '--ok', '--caution', '--critical'];

/** `tint`: the text sits on `tintOf` (default: the text's own colour) at this alpha over `on`. */
type Pair = { text: string; on: string; floor: number; tint?: number; tintOf?: string; only?: Theme; edge?: boolean };

const pairs: Pair[] = [
  ...[...SURFACES, '--surface-chip'].map((on) => ({ text: '--text-primary', on, floor: 7 })),
  ...['--text-secondary', '--text-tertiary', ...TONES].flatMap((text) => SURFACES.map((on) => ({ text, on, floor: 4.5 }))),
  ...['--text-secondary', ...TONES].map((text) => ({ text, on: '--surface-chip', floor: 4.5 })),
  { text: '--on-accent', on: '--accent', floor: 4.5 },
  { text: '--on-accent', on: '--accent-bright', floor: 4.5 },
  { text: '--on-critical', on: '--critical', floor: 4.5 },
  // Tags and run states: each tone on its tint (ui/tag.tsx up to 15 %, the amber tag and `.stag` running 22 %).
  ...['--ok', '--caution', '--critical'].flatMap((text) => SURFACES.map((on) => ({ text, on, floor: 4.5, tint: 0.15 }))),
  ...SURFACES.map((on) => ({ text: '--accent-ink', on, floor: 4.5, tint: 0.22, tintOf: '--accent' })),
  // The highlighted row of a menu or a listbox: words on the amber at 15 % over a raised surface.
  { text: '--text-primary', on: '--surface-raised', floor: 7, tint: 0.15, tintOf: '--accent' },
  // The film strip is black in both themes and a dark island (`data-theme="dark"`): edge print (`.film .print`, the
  // amber itself) and captions (`.cap`, `.cap .st`). Off the film `.print` is `--accent-ink`, tested above.
  { text: '--accent', on: '--surface-film', floor: 4.5, only: 'dark' },
  { text: '--text-secondary', on: '--surface-film', floor: 4.5, only: 'dark' },
  { text: '--text-tertiary', on: '--surface-film', floor: 4.5, only: 'dark' },
  // A field's edge where a field sits (docs/plans/2026-12-13-template-ux-parts.md AC1): WCAG 1.4.11, 3:1.
  ...['--surface-page', '--surface-raised', '--surface-lift'].map((on) => ({ text: '--line-strong', on, floor: 3, edge: true })),
];

describe('tokens.css contrast', () => {
  for (const theme of ['light', 'dark'] as const) {
    it(`${theme}: the theme block parses and every token in it resolves`, () => {
      expect(decls.size).toBeGreaterThan(0);
      for (const token of [...SURFACES, '--surface-chip', '--text-primary', '--text-secondary', '--text-tertiary', '--accent', '--accent-bright', '--on-accent', '--on-critical', '--surface-film', ...TONES]) {
        const c = color(token, theme);
        expect(c.a, `${theme} ${token} must be opaque`).toBe(1);
      }
    });

    for (const { text, on, floor, tint, tintOf, only } of pairs) {
      if (only && only !== theme) continue;
      const label = tint ? `${text} on ${tintOf ?? 'its'} ${tint * 100} % tint over ${on}` : `${text} on ${on}`;
      it(`${theme}: ${label} ≥ ${floor}:1`, () => {
        const own = color(text, theme);
        const surface = color(on, theme);
        // A line may be translucent: what the eye sees is the line over the surface it is drawn on.
        const fg = own.a < 1 ? over(own, surface) : own;
        const bg = tint ? over({ ...color(tintOf ?? text, theme), a: tint }, surface) : surface;
        const ratio = contrast(fg, bg);
        expect(ratio, `${theme}: ${label} is ${ratio.toFixed(2)}:1, floor ${floor}:1`).toBeGreaterThanOrEqual(floor);
      });
    }
  }
});
