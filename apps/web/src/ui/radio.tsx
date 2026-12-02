import { useId, type ComponentProps, type ReactNode } from 'react';
import { cn } from './util';

export interface RadioOption<T extends string> {
  value: T;
  label: ReactNode;
  disabled?: boolean | undefined;
}

export interface RadioGroupProps<T extends string> {
  label: string;
  value: T | null;
  options: readonly RadioOption<T>[];
  onChange(value: T): void;
  /** Submits the value with a form. */
  name?: string | undefined;
  /** Side by side instead of a column. */
  row?: boolean | undefined;
  className?: string | undefined;
}

const FACE = cn(
  'grid size-5 shrink-0 cursor-[inherit] appearance-none place-items-center rounded-full border border-line-strong bg-sunken transition-colors',
  'before:size-2 before:scale-0 before:rounded-full before:bg-on-accent before:transition-[scale]',
  'checked:border-accent checked:bg-accent checked:before:scale-100',
  'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus',
);

/** One radio for options that live in separate rows (a list item each); give them one `name`. The label is the children. */
export function Radio({ className, children, ...props }: Omit<ComponentProps<'input'>, 'type'>) {
  return (
    <label className={cn('inline-flex min-h-10 cursor-pointer items-center gap-2.5 text-sm text-ink has-disabled:cursor-not-allowed has-disabled:opacity-45', className)}>
      <input type="radio" className={FACE} {...props} />
      {children}
    </label>
  );
}

/** One of a few options, all visible. Arrow keys come from the native radios sharing a name. */
export function RadioGroup<T extends string>({ label, value, options, onChange, name, row = false, className }: RadioGroupProps<T>) {
  const fallback = useId();
  return (
    <div role="radiogroup" aria-label={label} className={cn('flex', row ? 'flex-wrap gap-x-5' : 'flex-col', className)}>
      {options.map((option) => (
        <label key={option.value} className="inline-flex min-h-10 cursor-pointer items-center gap-2.5 text-sm text-ink has-disabled:cursor-not-allowed has-disabled:opacity-45">
          <input
            type="radio"
            name={name ?? fallback}
            value={option.value}
            checked={option.value === value}
            disabled={option.disabled}
            onChange={() => onChange(option.value)}
            className={FACE}
          />
          {option.label}
        </label>
      ))}
    </div>
  );
}
