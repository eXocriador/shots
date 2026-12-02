import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ComponentProps, type ReactNode } from 'react';

// Paths without a library. A switch waits for what the next screen reads (`needs`), so the old screen stays up
// until the new one is whole; the nav moves at once (`pending`), and a thin line shows only past ~150 ms.

export interface Location {
  path: string;
  search: string;
}
const here = (): Location => ({ path: window.location.pathname, search: window.location.search });
const same = (a: Location, b: Location) => a.path === b.path && a.search === b.search;
const parse = (to: string): Location => {
  const url = new URL(to, window.location.origin);
  return { path: url.pathname, search: url.search };
};

interface Router {
  location: Location;
  /** Where a switch under way is going; the nav highlights it at once. */
  pending: Location | null;
  slow: boolean;
  go: (to: string, options?: { replace?: boolean }) => void;
}
const Context = createContext<Router | null>(null);

export function RouterProvider({ needs, children }: { needs: (location: Location) => Promise<unknown>; children: ReactNode }) {
  const [location, setLocation] = useState(here);
  const [pending, setPending] = useState<Location | null>(null);
  const [slow, setSlow] = useState(false);
  const turn = useRef(0);

  const settle = useCallback(
    (next: Location, commit: () => void) => {
      const mine = ++turn.current;
      setPending(next);
      const timer = setTimeout(() => mine === turn.current && setSlow(true), 150);
      void needs(next)
        .catch(() => undefined)
        .then(() => {
          clearTimeout(timer);
          if (mine !== turn.current) return;
          commit();
          setLocation(next);
          setPending(null);
          setSlow(false);
        });
    },
    [needs],
  );

  const go = useCallback(
    (to: string, options?: { replace?: boolean }) => {
      const next = parse(to);
      if (same(next, here())) return;
      settle(next, () => {
        window.history[options?.replace ? 'replaceState' : 'pushState'](null, '', next.path + next.search);
        if (next.path !== location.path) window.scrollTo(0, 0);
      });
    },
    [settle, location.path],
  );

  useEffect(() => {
    const back = () => settle(here(), () => undefined);
    window.addEventListener('popstate', back);
    return () => window.removeEventListener('popstate', back);
  }, [settle]);

  const value = useMemo(() => ({ location, pending, slow, go }), [location, pending, slow, go]);
  return <Context.Provider value={value}>{children}</Context.Provider>;
}

export function useRouter(): Router {
  const router = useContext(Context);
  if (!router) throw new Error('useRouter outside RouterProvider');
  return router;
}

/** A link that switches screens in place; modified clicks and other origins go to the browser. */
export function Link({ href, onClick, children, ...props }: ComponentProps<'a'> & { href: string }) {
  const { go } = useRouter();
  return (
    <a
      {...props}
      href={href}
      onClick={(event) => {
        onClick?.(event);
        if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
        event.preventDefault();
        go(href);
      }}
    >
      {children}
    </a>
  );
}
