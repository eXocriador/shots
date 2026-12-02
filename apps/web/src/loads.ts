import { shots, type Product, type RunRequest, type Shot, type ShotSet, type Source, type Theme } from './api';
import { peek } from './data';

// What each screen reads on its first frame, by cache key: the start-up (main.tsx) and a switch (routes `needs`) ask
// for it before the screen's chunk is drawn, so this file stays out of the screens and holds no UI.

// Gallery.
export const sourceOf = (raw: string | null): Source | '' => (raw === 'live' || raw === 'stand' ? raw : '');
export const galleryKey = (product: string, source: Source | '') => `shots:${product}:${source}`;
export const galleryFetch = (product: string, source: Source | '') => () => shots.list({ product: product || undefined, source: source || undefined, limit: 60 });

// Queue.
export const RUNS = 'runs';
export const runsFetch = () => shots.runs({ limit: 50 });

// Shoot: the form remembers its last request under FORM_KEY.
export const FORM_KEY = 'shots.form';
/** Paths of a product's newest live shots: one press fills the field. */
export const pathsKey = (product: string) => `paths:${product}`;
export const pathsFetch = (product: string) => () => shots.list({ product, source: 'live', limit: 60 }).then((page) => [...new Set(page.shots.map((s) => s.path))].slice(0, 8));
/** The product the form opens on: the remembered one, else the first. */
export const startProduct = (): string => {
  const list = peek<Product[]>('products') ?? [];
  let saved: unknown;
  try {
    saved = (JSON.parse(localStorage.getItem(FORM_KEY) ?? 'null') as { product?: unknown } | null)?.product;
  } catch {
    saved = undefined;
  }
  return list.some((p) => p.id === saved) ? (saved as string) : (list[0]?.id ?? '');
};

// Viewer.
export type Detail = { shot: Shot; previous: Shot | null };
export const shotKey = (id: string) => `shot:${id}`;
export const pageKey = (shot: Pick<Shot, 'product' | 'path'>) => `page:${shot.product}:${shot.path}`;
export const pageFetch = (shot: Pick<Shot, 'product' | 'path'>) => () => shots.list({ product: shot.product, path: shot.path, limit: 60 }).then((page) => page.shots);

// Sets.
export const SETS = 'sets';
export const setShotsKey = (name: string) => `shots:set:${name}`;

export function variantsOf(request: RunRequest | { themes?: Theme[] | undefined; widths?: number[] | undefined }): { theme: Theme; width: number }[] {
  // An import brings its one shot with it: nothing was planned.
  if ('imported' in request) return [];
  const themes = (['light', 'dark'] as const).filter((t) => (request.themes ?? ['dark']).includes(t));
  const widths = [...new Set(request.widths ?? [1440])].sort((a, b) => b - a);
  return themes.flatMap((theme) => widths.map((width) => ({ theme, width })));
}

const variantKey = (s: { product: string; path: string; theme: Theme; width: number }) => `${s.product} ${s.path} ${s.theme} ${s.width}`;

/** The newest shot of every variant the set asks for. Reads back page by page until each has one. */
export async function latestOfSet(set: ShotSet): Promise<Shot[]> {
  const wanted = new Set(set.pages.flatMap((page) => variantsOf(set).map((v) => variantKey({ ...page, ...v }))));
  const found = new Map<string, Shot>();
  let before: string | undefined;
  for (let i = 0; i < 8; i++) {
    const page = await shots.list({ set: set.name, source: 'live', before, limit: 60 });
    for (const shot of page.shots) {
      const key = variantKey(shot);
      if (wanted.has(key) && shot.role === set.role && !found.has(key)) found.set(key, shot);
    }
    if (!page.next || found.size >= wanted.size) break;
    before = page.next;
  }
  return [...found.values()];
}
