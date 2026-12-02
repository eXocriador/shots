import type { ReactNode } from 'react';
import { Button } from './button';
import { cn, errorCode } from './util';

/** A block the size of what is coming: give it the real height, width and radius, so nothing jumps when data lands. */
export function Skeleton({ className }: { className?: string | undefined }) {
  return <span aria-hidden="true" className={cn('block animate-skeleton rounded-control bg-chip', className)} />;
}

export interface EmptyProps {
  /** What will be here, or what to do first. */
  children: ReactNode;
  action?: ReactNode;
  className?: string | undefined;
}

export function Empty({ children, action, className }: EmptyProps) {
  return (
    <div className={cn('grid justify-items-center gap-3 rounded-surface bg-sunken/70 px-5 py-8 text-center text-sm text-ink-tertiary', className)}>
      <p className="max-w-sm text-pretty">{children}</p>
      {action}
    </div>
  );
}

const PROBLEMS: Record<string, string> = {
  network: 'The server did not answer. Try again in a minute.',
  'no-session': 'Your session ended. Sign in again.',
  forbidden: 'This account has no access here.',
  'not-found': 'This no longer exists.',
};

export interface ProblemProps {
  /** A caught error or a code from `errorCode`. */
  error: unknown;
  /** The product's wording by code; anything missing falls back to the general text. */
  texts?: Record<string, string> | undefined;
  /** Already in the product's words (worded where the error was caught); wins over `error`. */
  text?: string | undefined;
  onRetry?: (() => void) | undefined;
  retryLabel?: string | undefined;
  className?: string | undefined;
}

export function Problem({ error, texts, text, onRetry, retryLabel = 'Try again', className }: ProblemProps) {
  const code = typeof error === 'string' ? error : errorCode(error);
  return (
    <div role="alert" className={cn('flex flex-wrap items-center gap-x-3 gap-y-1 rounded-control bg-critical/10 py-1 pr-1 pl-3.5 text-sm text-critical', className)}>
      <p className="grow py-1.5 text-pretty">{text || texts?.[code] || PROBLEMS[code] || `The request failed (${code}). Try again in a minute.`}</p>
      {onRetry && (
        <Button variant="ghost" size="sm" onClick={onRetry} className="text-critical not-disabled:hover:bg-critical/10 not-disabled:hover:text-critical">
          {retryLabel}
        </Button>
      )}
    </div>
  );
}
