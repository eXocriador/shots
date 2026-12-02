import type { KeyboardEvent } from 'react';

const STEP: Record<string, number> = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 };

/** `onKeyDown` of a radiogroup or tablist: arrows, Home and End move among its enabled buttons and pick the one they land on. */
export function arrows(event: KeyboardEvent<HTMLElement>) {
  const items = [...event.currentTarget.querySelectorAll<HTMLElement>('button:not(:disabled)')];
  const at = items.indexOf(document.activeElement as HTMLElement);
  const step = STEP[event.key];
  const next =
    event.key === 'Home' ? items[0] : event.key === 'End' ? items.at(-1) : step && at >= 0 ? items[(at + step + items.length) % items.length] : undefined;
  if (!next) return;
  event.preventDefault();
  next.focus();
  next.click();
}
