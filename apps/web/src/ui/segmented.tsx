import type { ReactNode } from 'react';
import { cn } from './util';
import { arrows } from './roving';

export interface SegmentedProps<T extends string> {
  label: string;
  value: T | null;
  options: readonly { value: T; label: ReactNode; disabled?: boolean | undefined }[];
  onChange(value: T): void;
  size?: 'sm' | 'md' | undefined;
  /** Submits the value with a form. */
  name?: string | undefined;
  className?: string | undefined;
}

/** One of two to five short options, all in view. Columns are equal, so the plate slides instead of jumping. */
export function Segmented<T extends string>({ label, value, options, onChange, size = 'md', name, className }: SegmentedProps<T>) {
  const index = options.findIndex((option) => option.value === value);
  return (
    // Focus moves among the radios by roving tabindex (ARIA APG); the group itself is not a stop.
    // oxlint-disable-next-line jsx-a11y/interactive-supports-focus
    <div
      role="radiogroup"
      aria-label={label}
      onKeyDown={arrows}
      className={cn('relative inline-grid auto-cols-fr grid-flow-col rounded-control border border-line bg-sunken p-0.5', size === 'sm' ? 'h-8' : 'h-10', className)}
    >
      {name && value !== null && <input type="hidden" name={name} value={value} />}
      {index >= 0 && (
        <span
          aria-hidden="true"
          className="absolute inset-y-0.5 left-0.5 rounded-[calc(var(--radius-control)-0.1875rem)] bg-raised shadow-raised transition-transform duration-(--motion-panel) ease-in-out"
          style={{ width: `calc((100% - 0.25rem) / ${options.length})`, transform: `translateX(${index * 100}%)` }}
        />
      )}
      {options.map((option, i) => (
        <button
          key={option.value}
          type="button"
          role="radio"
          aria-checked={i === index}
          tabIndex={i === Math.max(index, 0) ? 0 : -1}
          disabled={option.disabled}
          onClick={() => onChange(option.value)}
          className={cn(
            'relative cursor-pointer rounded-[calc(var(--radius-control)-0.1875rem)] px-3 text-sm font-medium whitespace-nowrap transition-colors',
            // 28 px inside an `sm` track; the hit area reaches 40 px.
            size === 'sm' && 'after:absolute after:inset-x-0 after:-inset-y-1.5',
            'focus-visible:outline-2 focus-visible:outline-focus disabled:cursor-not-allowed disabled:opacity-45',
            i === index ? 'text-ink' : 'text-ink-secondary not-disabled:hover:text-ink',
          )}
        >
          {option.label}
        </button>
      ))}
    </div>
  );
}
