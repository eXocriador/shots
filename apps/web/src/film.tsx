import { useState, type ReactNode } from 'react';
import { isChanged, shots, viewportHeight, type Run, type RunState, type Shot, type Theme } from './api';
import { variantsOf } from './loads';
import { Link } from './router';
import { cn } from './ui';

// What every screen shares: the film strip, a frame on it, the state pill, and the words for times and sizes.

export const RUN_ERROR_TEXT: Record<string, string> = {
  LEFT_ALLOWED_HOSTS: 'The page redirected to a host that is not registered.',
  TIMEOUT: 'The page did not finish loading in 45 s.',
  BROWSER_UNAVAILABLE: 'The browser container is not answering.',
  RESTARTED: 'The service restarted during this run.',
  SIGN_IN_FAILED: 'The robot could not sign in to this product.',
  NAVIGATION_FAILED: 'The page did not open.',
  STEP_FAILED: 'A step did not find its element.',
};
export const runErrorText = (code: string | null): string => (code && RUN_ERROR_TEXT[code]) || 'The run failed.';

const STATE_LABEL: Record<RunState, string> = { queued: 'Queued', running: 'Shooting', done: 'Done', failed: 'Failed' };

/** Replays its entrance when the state changes. */
export function StateTag({ state }: { state: RunState }) {
  return (
    <span key={state} className="stag pop" data-s={state}>
      <i />
      {STATE_LABEL[state]}
    </span>
  );
}

const time = new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit' });
const longDay = new Intl.DateTimeFormat('en-US', { weekday: 'long', month: 'long', day: 'numeric' });
const shortDay = new Intl.DateTimeFormat('en-US', { weekday: 'short' });
const dayKey = (d: Date) => `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;
const daysAgo = (d: Date) => {
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const that = new Date(d);
  that.setHours(0, 0, 0, 0);
  return Math.round((today.getTime() - that.getTime()) / 86_400_000);
};

export const timeOf = (iso: string): string => time.format(new Date(iso));
/** "Today", "Yesterday", then the full day. */
export const dayOf = (iso: string): string => {
  const d = new Date(iso);
  const ago = daysAgo(d);
  return ago === 0 ? 'Today' : ago === 1 ? 'Yesterday' : longDay.format(d);
};
/** "16:02" today, "Fri 22:31" within a week, the date before that. */
export const whenOf = (iso: string): string => {
  const d = new Date(iso);
  const ago = daysAgo(d);
  return ago === 0 ? time.format(d) : ago < 7 ? `${shortDay.format(d)} ${time.format(d)}` : `${d.getDate()}.${String(d.getMonth() + 1).padStart(2, '0')} ${time.format(d)}`;
};
export const sameDay = (a: string, b: string): boolean => dayKey(new Date(a)) === dayKey(new Date(b));
export const sizeOf = (bytes: number): string => (bytes < 1024 * 1024 ? `${Math.max(1, Math.round(bytes / 1024))} KB` : `${(bytes / 1024 / 1024).toFixed(1)} MB`);
export const tookOf = (run: Run): string => {
  if (!run.finishedAt) return '';
  const ms = new Date(run.finishedAt).getTime() - new Date(run.startedAt ?? run.createdAt).getTime();
  return `${(Math.max(ms, 0) / 1000).toFixed(1)} s`;
};
export const frames = (n: number): string => `${n} frame${n === 1 ? '' : 's'}`;

/** Themes and widths a run asked for, in the order frames are laid out: light then dark, wide first. */
export { variantsOf };

/** One page as the gallery and the viewer follow it: a live page by role, a stand's page by its set. */
export const lineOf = (shot: Pick<Shot, 'source' | 'set' | 'role' | 'product' | 'path' | 'variant'>): string =>
  shot.source === 'stand'
    ? `stand:${shot.set ?? ''}:${shot.product}:${shot.path}:${shot.variant}`
    : `live:${shot.role}:${shot.product}:${shot.path}:${shot.variant}`;

/** What sets a variant apart beside theme and width, in words; null for a plain viewport shot. */
export function variantText(variant: string): string | null {
  const full = variant.startsWith('full');
  const steps = /:s(\d+)-/.exec(variant)?.[1];
  const parts = [full ? 'full page' : null, steps ? `after ${steps} ${steps === '1' ? 'step' : 'steps'}` : null].filter(Boolean);
  return parts.length ? parts.join(', ') : null;
}

/** A failed run in words: what the code means, the code, and the browser's own reason when there is one. */
export function RunWhy({ run, className }: { run: Pick<Run, 'error' | 'errorDetail'>; className: string }) {
  return (
    <p className={className}>
      {runErrorText(run.error)}
      {run.error && <code>{run.error}</code>}
      {run.errorDetail && <span className="why">{run.errorDetail}</span>}
    </p>
  );
}
/** Light then dark, wide first: the order frames lie in everywhere. */
export const byVariant = (a: { theme: Theme; width: number }, b: { theme: Theme; width: number }): number => (a.theme === b.theme ? b.width - a.width : a.theme === 'light' ? -1 : 1);

export function Target({ product, path }: { product: string; path: string }) {
  return (
    <span className="tgt">
      <b>{product}</b> {path}
    </span>
  );
}

/** A strip of film: black in both themes, so it is a dark island with its own ink. */
export function Film({ className, children, ...props }: { className?: string | undefined; children: ReactNode } & Record<`data-${string}`, string | undefined>) {
  return (
    <div data-theme="dark" className={cn('film', className)} {...props}>
      {children}
    </div>
  );
}

const RING = 'M7 5C30 1 72 2 95 5 99 28 99 70 96 95 70 99 28 98 4 96 1 70 2 30 6 3 9 1 15 2 22 5';
/** The grease-pencil ring around a pinned shot. */
export function Ring({ className }: { className?: string | undefined }) {
  return (
    <svg className={cn('pencil', className)} viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
      <path pathLength={1} d={RING} />
    </svg>
  );
}

export type FrameState = 'plan' | 'queued' | 'running' | 'done' | 'missing';

export interface FrameProps {
  width: number;
  theme: Theme;
  /** The shot once it exists; the frame then links to it and its picture develops in. */
  shot?: Shot | undefined;
  state: FrameState;
  fullPage?: boolean | undefined;
  /** Caption with the size and the state (Shoot); the short one names width and theme (Gallery). */
  long?: boolean | undefined;
}

/** One shot of one variant: an outline with crop marks until it is shot. A tall page is cut with a fade. */
export function Frame({ width, theme, shot, state, long }: FrameProps) {
  const [loaded, setLoaded] = useState(false);
  const view = viewportHeight(width);
  const height = shot?.height ?? view;
  const tall = height > view * 1.3;
  const drawn = tall ? Math.round(view * 1.3) : height;
  const ratio = `${width}/${drawn}`;
  const changed = shot !== undefined && isChanged(shot);
  const size = long ? `${width} × ${height}` : String(width);
  const status = shot ? sizeOf(shot.bytes) : state === 'queued' ? 'Queued' : state === 'running' ? 'Shooting' : '';
  // The visible caption first, as it reads (WCAG 2.5.3 label in name), then what the frame alone does not say.
  const caption = [size, theme, long && changed ? 'changed' : '', long ? status : ''].filter(Boolean).join(' ');
  const body = (
    <>
      <span className={cn('pic', tall && 'full')}>
        <i className="crop" />
        {changed && <i className="chgm" />}
        {shot && (
          <img
            className="art"
            src={shots.file(shot.id, long ? 'webp' : 'thumb')}
            alt=""
            loading="lazy"
            decoding="async"
            ref={(img) => {
              if (img?.complete && img.naturalWidth > 0) setLoaded(true);
            }}
            onLoad={() => setLoaded(true)}
          />
        )}
      </span>
      {shot?.pinned && <Ring />}
      {/* The spaces keep the caption's words apart in its text (the link's name starts with it); flex drops them on screen. */}
      <span className="cap">
        <span>{size}</span> <span>{theme}</span>
        {long && changed && (
          <>
            {' '}
            <span className="chg">changed</span>
          </>
        )}
        {long && (
          <>
            {' '}
            <span className="st">{status}</span>
          </>
        )}
      </span>
    </>
  );
  // `--ar` lets a strip share its width between frames of one height.
  const style = { '--w': width, '--r': ratio, '--ar': (width / drawn).toFixed(3) } as React.CSSProperties;
  if (!shot)
    return (
      <span className="fr" data-s={state} style={style}>
        {body}
      </span>
    );
  return (
    <Link
      className="fr"
      href={`/shot/${shot.id}`}
      data-s="done"
      data-loaded={loaded ? '' : undefined}
      style={style}
      aria-label={`${caption}, ${shot.product} ${shot.path}${shot.fullPage ? ', full page' : ''}${changed && !long ? ', changed' : ''}${shot.pinned ? ', pinned' : ''}`}
    >
      {body}
    </Link>
  );
}

export const SHOOT_ICON = (
  <svg viewBox="0 0 16 16" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M2.5 6V4.5a2 2 0 0 1 2-2H6M10 2.5h1.5a2 2 0 0 1 2 2V6M13.5 10v1.5a2 2 0 0 1-2 2H10M6 13.5H4.5a2 2 0 0 1-2-2V10" />
    <circle cx="8" cy="8" r="1.6" />
  </svg>
);
const icon = (d: ReactNode) => (
  <svg viewBox="0 0 16 16" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    {d}
  </svg>
);
export const ICONS = {
  gallery: icon(
    <>
      <rect x="2.5" y="2.5" width="4.5" height="4.5" rx="1" />
      <rect x="9" y="2.5" width="4.5" height="4.5" rx="1" />
      <rect x="2.5" y="9" width="4.5" height="4.5" rx="1" />
      <rect x="9" y="9" width="4.5" height="4.5" rx="1" />
    </>,
  ),
  queue: icon(<path d="M6 4h7.5M6 8h7.5M6 12h7.5M2.8 4h.4M2.8 8h.4M2.8 12h.4" />),
  pin: icon(<path d="M9.5 2.5l4 4-2.5 1-2 3L5.5 7l3-2ZM7 9l-4 4" />),
  down: icon(<path d="M8 2.5v8M4.5 7.5 8 11l3.5-3.5M3 13.5h10" />),
  trash: icon(<path d="M3 4.5h10M6.5 4.5v-2h3v2M4.5 4.5l.5 9h6l.5-9" />),
  back: icon(<path d="M9.5 3.5 5 8l4.5 4.5" />),
  again: icon(<path d="M13 8a5 5 0 1 1-1.6-3.7M13 2.5v3h-3" />),
  sets: icon(
    <>
      <rect x="2.5" y="5.5" width="11" height="8" rx="1.5" />
      <path d="M4.5 3h7" />
    </>,
  ),
  plus: icon(<path d="M8 3.5v9M3.5 8h9" />),
  edit: icon(<path d="M10.5 3l2.5 2.5-7 7-3 .5.5-3ZM9 4.5 11.5 7" />),
};
