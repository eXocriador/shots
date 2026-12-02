import type { ReactNode } from 'react';
import { cn } from './util';
import { arrows } from './roving';

export interface TabsProps<T extends string> {
  label: string;
  value: T;
  options: readonly { value: T; label: ReactNode }[];
  onChange(value: T): void;
  className?: string | undefined;
}

/** Views of one screen. The row scrolls sideways on a narrow screen; the content below is the caller's. */
export function Tabs<T extends string>({ label, value, options, onChange, className }: TabsProps<T>) {
  return (
    // Focus moves among the tabs by roving tabindex (ARIA APG); the list itself is not a stop.
    // oxlint-disable-next-line jsx-a11y/interactive-supports-focus
    <div role="tablist" aria-label={label} onKeyDown={arrows} className={cn('flex gap-1 overflow-x-auto border-b border-line', className)}>
      {options.map((option) => {
        const selected = option.value === value;
        return (
          <button
            key={option.value}
            type="button"
            role="tab"
            aria-selected={selected}
            tabIndex={selected ? 0 : -1}
            onClick={() => onChange(option.value)}
            className={cn(
              '-mb-px h-10 shrink-0 cursor-pointer border-b-2 px-3 text-sm font-medium whitespace-nowrap transition-colors',
              'rounded-t-control focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-focus',
              selected ? 'border-accent-ink text-ink' : 'border-transparent text-ink-secondary hover:text-ink',
            )}
          >
            {option.label}
          </button>
        );
      })}
    </div>
  );
}
