import type { ComponentProps } from 'react';
import { cn } from './util';

const TONES = {
  neutral: 'bg-chip text-ink-secondary',
  accent: 'bg-accent/20 text-accent-ink',
  ok: 'bg-ok/12 text-ok',
  caution: 'bg-caution/12 text-caution',
  critical: 'bg-critical/12 text-critical',
} as const;

export interface TagProps extends ComponentProps<'span'> {
  tone?: keyof typeof TONES | undefined;
  size?: 'sm' | 'md' | undefined;
  dot?: boolean | undefined;
}

export function Tag({ className, tone = 'neutral', size = 'sm', dot = false, children, ...props }: TagProps) {
  return (
    <span
      className={cn(
        'inline-flex items-center gap-1.5 rounded-full align-middle font-medium whitespace-nowrap select-none',
        size === 'sm' ? 'px-2 py-px text-xs' : 'px-2.5 py-0.5 text-sm',
        TONES[tone],
        className,
      )}
      {...props}
    >
      {dot && <span className="size-1.5 shrink-0 rounded-full bg-current" aria-hidden="true" />}
      {children}
    </span>
  );
}
