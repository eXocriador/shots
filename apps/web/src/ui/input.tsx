import type { ComponentProps } from 'react';
import { cn } from './util';

export type ControlSize = 'sm' | 'md';

/** The field face shared by Input, Textarea, Select and Listbox. */
export function inputClass(size: ControlSize = 'md') {
  return cn(
    'w-full min-w-0 rounded-control border border-line-strong bg-raised px-3 text-ink placeholder:text-ink-tertiary',
    'transition-colors not-disabled:hover:border-ink-tertiary',
    'focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-focus',
    'disabled:cursor-not-allowed disabled:border-line disabled:bg-sunken disabled:opacity-45 aria-invalid:border-critical',
    // 16 px on a phone: iOS zooms the page into any smaller field. A field cannot carry a pseudo-element,
    // so `sm` grows to 40 px under a finger instead.
    size === 'sm' ? 'h-8 text-sm pointer-coarse:h-10 pointer-coarse:text-base' : 'h-10 text-base sm:text-sm',
  );
}

export interface InputProps extends Omit<ComponentProps<'input'>, 'size'> {
  size?: ControlSize | undefined;
}

export function Input({ className, size, ...props }: InputProps) {
  return <input className={cn(inputClass(size), className)} {...props} />;
}

/** Grows with its text up to `max-h`; `rows` sets the starting height. */
export function Textarea({ className, rows = 3, ...props }: ComponentProps<'textarea'>) {
  return <textarea rows={rows} className={cn(inputClass(), 'field-sizing-content h-auto max-h-60 resize-y py-2 leading-snug', className)} {...props} />;
}
