import type { ComponentProps } from 'react';
import { cn } from './util';

const VARIANTS = {
  primary: 'bg-accent text-on-accent not-disabled:hover:bg-accent-bright',
  secondary: 'border border-line bg-raised text-ink not-disabled:hover:bg-lift',
  outline: 'border border-line-strong text-ink not-disabled:hover:bg-lift',
  ghost: 'text-ink-secondary not-disabled:hover:bg-lift not-disabled:hover:text-ink',
  danger: 'bg-critical text-on-critical not-disabled:hover:opacity-90',
  link: 'text-accent-ink underline underline-offset-2 not-disabled:hover:text-ink',
} as const;

const SIZES = {
  // 32 px to the eye, 40 px to the finger.
  sm: 'relative h-8 px-3 text-sm after:absolute after:inset-x-0 after:-inset-y-1',
  md: 'h-10 px-4 text-sm',
  lg: 'h-12 px-5 text-base',
  icon: 'size-10',
} as const;

export interface ButtonLook {
  variant?: keyof typeof VARIANTS | undefined;
  size?: keyof typeof SIZES | undefined;
}

/** The face alone, for a link that should look like a button: `<a className={buttonClass({ variant: 'primary' })}>`. */
export function buttonClass({ variant = 'secondary', size = 'md' }: ButtonLook = {}) {
  return cn(
    'inline-flex shrink-0 cursor-pointer items-center justify-center gap-2 rounded-control font-medium whitespace-nowrap select-none',
    'transition-press not-disabled:active:scale-[0.97]',
    'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus',
    'disabled:cursor-not-allowed disabled:opacity-45',
    VARIANTS[variant],
    variant === 'link' ? 'relative h-auto px-1 py-0.5 after:absolute after:-inset-x-1 after:-inset-y-2' : SIZES[size],
  );
}

export interface ButtonProps extends ComponentProps<'button'>, ButtonLook {}

export function Button({ className, variant, size, type = 'button', ...props }: ButtonProps) {
  return <button type={type} className={cn(buttonClass({ variant, size }), className)} {...props} />;
}
