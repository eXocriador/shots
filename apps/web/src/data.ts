import { useEffect, useSyncExternalStore } from 'react';

// Data by key, kept across screens: a screen draws from here on its first frame, navigation fills it before the
// switch, and a reload keeps the old value on screen until the new one lands.

interface Entry {
  data?: unknown;
  error?: unknown;
  promise?: Promise<unknown>;
}
const entries = new Map<string, Entry>();
const listeners = new Set<() => void>();
let version = 0;
const changed = () => {
  version += 1;
  for (const l of listeners) l();
};
const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => void listeners.delete(l);
};

/** Fetches into the cache; a load already under way is shared. Never rejects: the error lands in the entry. */
export function load<T>(key: string, fetcher: () => Promise<T>): Promise<void> {
  const entry = entries.get(key) ?? {};
  entries.set(key, entry);
  if (entry.promise) return entry.promise.then(
    () => undefined,
    () => undefined,
  );
  entry.promise = fetcher();
  return entry.promise.then(
    (data) => {
      entries.set(key, { data });
      changed();
    },
    (error: unknown) => {
      // A failed refresh keeps what is on screen; only a first load shows the problem.
      entries.set(key, entry.data === undefined ? { error } : { data: entry.data });
      changed();
    },
  );
}

/** Fills the cache unless the key is already there: what a screen needs before it is shown. */
export const need = <T>(key: string, fetcher: () => Promise<T>): Promise<void> => (entries.get(key)?.data !== undefined ? Promise.resolve() : load(key, fetcher));

export function peek<T>(key: string): T | undefined {
  return entries.get(key)?.data as T | undefined;
}

export function put<T>(key: string, data: T | ((old: T | undefined) => T)): void {
  const next = typeof data === 'function' ? (data as (old: T | undefined) => T)(peek<T>(key)) : data;
  entries.set(key, { data: next });
  changed();
}

export function drop(prefix: string): void {
  for (const key of [...entries.keys()]) if (key.startsWith(prefix)) entries.delete(key);
  changed();
}

export interface Resource<T> {
  data: T | undefined;
  error: unknown;
  reload: () => Promise<void>;
}

/** The cached value of a key; loads it when missing and, with `every`, again on that interval while the tab is visible. */
export function useData<T>(key: string, fetcher: () => Promise<T>, every?: number | null): Resource<T> {
  useSyncExternalStore(subscribe, () => version);
  const entry = entries.get(key);
  useEffect(() => {
    const current = entries.get(key);
    if (current?.data === undefined && current?.error === undefined) void load(key, fetcher);
    if (!every) return;
    const timer = setInterval(() => {
      if (document.visibilityState === 'visible') void load(key, fetcher);
    }, every);
    return () => clearInterval(timer);
    // Deps on purpose: the fetcher is a new closure over the same key on every render; the key decides.
    // oxlint-disable-next-line react-hooks/exhaustive-deps
  }, [key, every]);
  return {
    data: entry?.data as T | undefined,
    error: entry?.error ?? null,
    reload: () => {
      const e = entries.get(key);
      if (e && e.data === undefined) entries.delete(key);
      return load(key, fetcher);
    },
  };
}
