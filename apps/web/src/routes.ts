import { sets, shots, type ShotSet } from './api';
import { need, peek } from './data';
import type { Location } from './router';
import { galleryFetch, galleryKey, latestOfSet, pageFetch, pageKey, pathsFetch, pathsKey, RUNS, runsFetch, SETS, setShotsKey, shotKey, sourceOf, startProduct, type Detail } from './loads';

// The screens by path, and what each reads on its first frame: navigation and the first paint wait for it.

export type Screen =
  | { name: 'shoot' | 'gallery' | 'sets' | 'queue' | 'account' }
  | { name: 'viewer'; id: string }
  | { name: 'set'; id: string }
  /** The editor: `id` null is a new set. */
  | { name: 'set-edit'; id: string | null };

/** What a member may open: the gallery, a shot, their account. */
export const readOnly = (screen: Screen | null): boolean => screen === null || screen.name === 'gallery' || screen.name === 'viewer' || screen.name === 'account';

export function screenOf(path: string): Screen | null {
  if (path === '/') return { name: 'shoot' };
  if (path === '/gallery') return { name: 'gallery' };
  if (path === '/queue') return { name: 'queue' };
  if (path === '/sets') return { name: 'sets' };
  if (path === '/sets/new') return { name: 'set-edit', id: null };
  const set = /^\/sets\/([^/]+)(\/edit)?$/.exec(path);
  if (set) return { name: set[2] ? 'set-edit' : 'set', id: decodeURIComponent(set[1]!) };
  if (path === '/account') return { name: 'account' };
  const shot = /^\/shot\/([^/]+)$/.exec(path);
  return shot ? { name: 'viewer', id: decodeURIComponent(shot[1]!) } : null;
}

export function needs({ path, search }: Location): Promise<unknown> {
  const screen = screenOf(path);
  if (!screen) return Promise.resolve();
  const products = need('products', shots.products);
  switch (screen.name) {
    case 'shoot':
      return products.then(() => {
        const product = startProduct();
        return product ? need(pathsKey(product), pathsFetch(product)) : undefined;
      });
    case 'gallery': {
      const q = new URLSearchParams(search);
      const product = q.get('product') ?? '';
      const source = sourceOf(q.get('source'));
      return Promise.all([products, need(galleryKey(product, source), galleryFetch(product, source))]);
    }
    case 'sets':
      return need(SETS, sets.list);
    case 'set': {
      const { id } = screen;
      return need(SETS, sets.list).then(() => {
        const set = peek<ShotSet[]>(SETS)?.find((s) => s.id === id);
        return set && need(setShotsKey(set.name), () => latestOfSet(set));
      });
    }
    case 'set-edit':
      return Promise.all([products, need(SETS, sets.list)]);
    case 'queue':
      return need(RUNS, runsFetch);
    case 'viewer': {
      const { id } = screen;
      // The shot, then its page's other shots: variants and history are on the first frame.
      return need(shotKey(id), () => shots.shot(id)).then(() => {
        const shot = peek<Detail>(shotKey(id))?.shot;
        return shot && need(pageKey(shot), pageFetch(shot));
      });
    }
    case 'account':
      return Promise.resolve();
  }
}
