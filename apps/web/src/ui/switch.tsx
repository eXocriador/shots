import type { ComponentProps } from 'react';
import { cn } from './util';

/** An on/off setting that applies at once. The label is the children; without them pass `aria-label`. */
export function Switch({ className, children, ...props }: Omit<ComponentProps<'input'>, 'type'>) {
  return (
    <label className={cn('inline-flex min-h-10 cursor-pointer items-center gap-2.5 text-sm text-ink has-disabled:cursor-not-allowed has-disabled:opacity-45', className)}>
      <input
        type="checkbox"
        // A native checkbox: its checked state is what `aria-checked` would say.
        // oxlint-disable-next-line jsx-a11y/role-has-required-aria-props
        role="switch"
        className={cn(
          'relative h-6 w-10 shrink-0 cursor-[inherit] appearance-none rounded-full border border-line-strong bg-sunken transition-colors',
          'before:absolute before:top-[3px] before:left-[3px] before:size-4 before:rounded-full before:bg-ink-tertiary',
          'before:transition-[translate,background-color]',
          'checked:border-accent checked:bg-accent checked:before:translate-x-4 checked:before:bg-on-accent',
          'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus',
        )}
        {...props}
      />
      {children}
    </label>
  );
}
