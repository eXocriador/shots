import type { Level, Me, Person, Product, Run, SetBody, ShootRequest, Shot, ShotSet, Source } from '@shots/contract';
import { fetchJson, jsonBody } from './ui/util';

export type * from '@shots/contract';
export { LIMITS, viewportHeight } from '@shots/contract';

export const isAdmin = (level: Level): boolean => level === 'owner' || level === 'admin';

// Sign-in: the token form posts here; the provider's sign-in is a plain navigation (`me.auth.start`).
export const account = {
  signIn: (token: string) => fetchJson<{ success: true }>('/api/account/sign-in/token', jsonBody({ token })),
  signOut: () => fetchJson<unknown>('/api/account/sign-out', jsonBody({})),
};

export const api = {
  me: () => fetchJson<Me>('/api/account/me'),
  people: () => fetchJson<{ people: Person[] }>('/api/admin/people').then((r) => r.people),
};

/** A shot counts as changed past this share: below it is rendering noise. */
export const isChanged = (shot: Shot): boolean => (shot.changed ?? 0) > 0.001;
/** "0.4%", "12%": the changed share as one number. */
export const shareOf = (changed: number): string => {
  const percent = changed * 100;
  return percent < 0.1 ? '<0.1%' : percent < 10 ? `${percent.toFixed(1)}%` : `${Math.round(percent)}%`;
};

const query = (q: Record<string, string | number | undefined>) => {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(q)) if (v !== undefined && v !== '') p.set(k, String(v));
  const s = p.toString();
  return s ? `?${s}` : '';
};

export const shots = {
  products: () => fetchJson<{ products: Product[] }>('/api/products').then((r) => r.products),
  shoot: (body: ShootRequest) => fetchJson<{ run: Run }>('/api/shots', jsonBody(body)).then((r) => r.run),
  run: (id: string) => fetchJson<{ run: Run; shots: Shot[] }>(`/api/runs/${id}`),
  runs: (q: { active?: boolean; limit?: number } = {}) =>
    fetchJson<{ runs: Run[] }>(`/api/runs${query({ active: q.active ? 1 : undefined, limit: q.limit })}`).then((r) => r.runs),
  list: (q: { product?: string | undefined; path?: string | undefined; source?: Source | undefined; set?: string | undefined; changed?: 1 | undefined; before?: string | undefined; limit?: number | undefined } = {}) =>
    fetchJson<{ shots: Shot[]; next: string | null }>(`/api/shots${query(q)}`),
  shot: (id: string) => fetchJson<{ shot: Shot; previous: Shot | null }>(`/api/shots/${id}`),
  pin: (id: string, pinned: boolean) => fetchJson<{ ok: true }>(`/api/shots/${id}/pin`, jsonBody({ pinned })),
  remove: (id: string) => fetchJson<{ ok: true }>(`/api/shots/${id}`, { method: 'DELETE' }),
  /** `thumb` is the small picture a strip draws: 640 px wide, a tall page cut to its top. */
  file: (id: string, format: 'webp' | 'png' | 'thumb' = 'webp') => `/api/shots/${id}/file${format === 'webp' ? '' : `?format=${format}`}`,
  /** PNG: the shot dimmed, the pixels that differ from the previous one in one flat colour. */
  diff: (id: string) => `/api/shots/${id}/diff`,
};

export const sets = {
  list: () => fetchJson<{ sets: ShotSet[] }>('/api/sets').then((r) => r.sets),
  create: (body: SetBody) => fetchJson<{ set: ShotSet }>('/api/sets', jsonBody(body)).then((r) => r.set),
  update: (id: string, body: SetBody) => fetchJson<{ set: ShotSet }>(`/api/sets/${id}`, jsonBody(body, 'PUT')).then((r) => r.set),
  remove: (id: string) => fetchJson<{ ok: true }>(`/api/sets/${id}`, { method: 'DELETE' }),
  shoot: (id: string) => fetchJson<{ runs: Run[] }>(`/api/sets/${id}/shoot`, jsonBody({})).then((r) => r.runs),
};
