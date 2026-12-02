import { useSyncExternalStore } from 'react';
import { CloseIcon } from './icons';
import { cn } from './util';

type Tone = 'plain' | 'ok' | 'problem';

interface Item {
  id: number;
  tone: Tone;
  text: string;
  /** Playing its exit; removed when the exit ends. */
  leaving?: boolean;
}

let items: Item[] = [];
let seq = 0;
const listeners = new Set<() => void>();

function set(next: Item[]) {
  items = next;
  for (const listener of listeners) listener();
}

const remove = (id: number) => set(items.filter((item) => item.id !== id));

// The exit runs first; the timer is a fallback for a browser that skips `animationend`.
function dismiss(id: number) {
  if (!items.some((item) => item.id === id && !item.leaving)) return;
  set(items.map((item) => (item.id === id ? { ...item, leaving: true } : item)));
  setTimeout(() => remove(id), 400);
}

/** The result of an action, from anywhere: `toast('Saved', 'ok')`. A problem stays until dismissed so it can be read. */
export function toast(text: string, tone: Tone = 'plain') {
  const id = ++seq;
  set([...items, { id, tone, text }]);
  if (tone !== 'problem') setTimeout(() => dismiss(id), 5000);
}

/** Mounted once, at the root. */
export function Toaster({ closeLabel = 'Dismiss' }: { closeLabel?: string | undefined }) {
  const list = useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => items,
  );
  return (
    <div aria-live="polite" className="pointer-events-none fixed inset-x-0 bottom-0 z-60 grid justify-items-center gap-2 p-4">
      {list.map((item) => (
        <div
          key={item.id}
          {...(item.tone === 'problem' ? { role: 'alert' } : {})}
          onAnimationEnd={(event) => item.leaving && event.target === event.currentTarget && remove(item.id)}
          className={cn(
            'pointer-events-auto flex max-w-md animate-rise items-center gap-3 rounded-control border border-line-strong bg-raised py-1 pr-1 pl-3.5 text-sm text-ink shadow-float',
            item.leaving && 'animate-sink',
          )}
        >
          <span aria-hidden="true" className={cn('size-2 shrink-0 rounded-full', item.tone === 'ok' ? 'bg-ok' : item.tone === 'problem' ? 'bg-critical' : 'bg-ink-tertiary')} />
          <span className="grow py-1.5 text-pretty">{item.text}</span>
          <button
            type="button"
            aria-label={closeLabel}
            onClick={() => dismiss(item.id)}
            className="relative grid size-8 shrink-0 cursor-pointer place-items-center rounded-control text-ink-tertiary transition-press after:absolute after:-inset-1 hover:bg-lift hover:text-ink focus-visible:outline-2 focus-visible:outline-focus active:scale-[0.97]"
          >
            <CloseIcon />
          </button>
        </div>
      ))}
    </div>
  );
}
