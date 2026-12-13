import { useId, type ComponentProps, type MouseEvent } from 'react';
import { cn } from './util';
import { Tooltip } from './tooltip';

const VARIANTS = {
  primary: 'bg-accent text-on-accent usable:hover:bg-accent-bright',
  secondary: 'border border-line bg-raised text-ink usable:hover:bg-lift',
  outline: 'border border-line-strong text-ink usable:hover:bg-lift',
  ghost: 'text-ink-secondary usable:hover:bg-lift usable:hover:text-ink',
  danger: 'bg-critical text-on-critical usable:hover:opacity-90',
  link: 'text-accent-ink underline underline-offset-2 usable:hover:text-ink',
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
    'transition-press usable:active:scale-[0.97]',
    'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus',
    'disabled:cursor-not-allowed disabled:opacity-45 aria-disabled:cursor-not-allowed aria-disabled:opacity-45',
    VARIANTS[variant],
    variant === 'link' ? 'relative h-auto px-1 py-0.5 after:absolute after:-inset-x-1 after:-inset-y-2' : SIZES[size],
  );
}

export interface ButtonProps extends ComponentProps<'button'>, ButtonLook {
  /**
   * Why the action cannot run now ("Fill in the project name first"). The button stays focusable and looks off
   * (`aria-disabled`), a click does nothing, and the reason shows on hover and focus and is its description. Empty:
   * the button works. `disabled` alone is for a control that is truly inert, with nothing to explain.
   */
  reason?: string | false | null | undefined;
}

export function Button({ className, variant, size, type = 'button', reason, disabled, onClick, children, ...props }: ButtonProps) {
  const id = useId();
  if (!reason)
    return (
      <button type={type} className={cn(buttonClass({ variant, size }), className)} disabled={disabled} onClick={onClick} {...props}>
        {children}
      </button>
    );
  // A click, Enter or Space, and a form's implicit submit all arrive here as a click.
  const block = (event: MouseEvent<HTMLButtonElement>) => event.preventDefault();
  const describedBy = [props['aria-describedby'], `${id}-reason`].filter(Boolean).join(' ');
  return (
    <Tooltip text={reason}>
      <button type={type} className={cn(buttonClass({ variant, size }), className)} {...props} aria-disabled="true" aria-describedby={describedBy} onClick={block}>
        {children}
        {/* Hidden, yet read as the description: aria-describedby takes hidden text. */}
        <span id={`${id}-reason`} hidden>
          {reason}
        </span>
      </button>
    </Tooltip>
  );
}
