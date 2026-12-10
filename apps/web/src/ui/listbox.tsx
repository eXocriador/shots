import { useEffect, useId, useRef, useState, type KeyboardEvent } from 'react';
import { CheckIcon, ChevronIcon, SearchIcon } from './icons';
import { inputClass, type ControlSize } from './input';
import { cn } from './util';

export interface ListboxOption {
  value: string;
  label: string;
  hint?: string | undefined;
  disabled?: boolean | undefined;
}

export interface ListboxProps {
  /** Names the control for a screen reader; inside a `Field` its label does, through `id`. */
  label: string;
  value: string;
  options: readonly ListboxOption[];
  onChange(value: string): void;
  size?: ControlSize | undefined;
  disabled?: boolean | undefined;
  /** Placeholder of the filter field; the field appears from nine options. */
  filter?: string | undefined;
  /** Shown when the filter matches nothing. */
  none?: string | undefined;
  /** Shown while `value` matches no option. */
  placeholder?: string | undefined;
  /** Submits the value with a form. */
  name?: string | undefined;
  id?: string | undefined;
  'aria-describedby'?: string | undefined;
  'aria-invalid'?: boolean | undefined;
  className?: string | undefined;
}

/** A select for long lists: typeahead, optional filter, the list in the top layer so no panel or dialog clips it. */
export function Listbox({ label, value, options, onChange, size, disabled, filter, none = 'Nothing found', placeholder, name, className, ...control }: ListboxProps) {
  const id = useId();
  const button = useRef<HTMLButtonElement>(null);
  const pop = useRef<HTMLDivElement>(null);
  const typed = useRef({ text: '', at: 0 });
  // Where the button was when the list was placed: the list follows it, so only a move of the button closes it.
  const anchor = useRef({ top: 0, left: 0 });
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [at, setAt] = useState(0);
  const filtered = filter !== undefined && options.length > 8;
  const needle = query.trim().toLowerCase();
  const list = needle ? options.filter((option) => option.label.toLowerCase().includes(needle)) : options;
  // A screen reader follows the highlighted option through this id; focus stays on the list or the filter.
  const active = list[at] ? `${id}-o${at}` : undefined;
  const current = options.find((option) => option.value === value);

  const place = () => {
    const el = pop.current;
    const rect = button.current?.getBoundingClientRect();
    if (!el || !rect) return;
    anchor.current = { top: rect.top, left: rect.left };
    const below = innerHeight - rect.bottom - 12;
    const up = below < 200 && rect.top > below;
    Object.assign(el.style, {
      minWidth: `${rect.width}px`,
      maxHeight: `${Math.min(360, (up ? rect.top : below) - 8)}px`,
      left: `${Math.max(8, Math.min(rect.left, innerWidth - Math.max(rect.width, el.offsetWidth) - 8))}px`,
      top: up ? 'auto' : `${rect.bottom + 4}px`,
      bottom: up ? `${innerHeight - rect.top + 4}px` : 'auto',
    });
  };

  useEffect(() => {
    const el = pop.current;
    if (!open || !el) return;
    // A scroll or resize that moved the button leaves the list behind: close it. One that did not (a scroll event
    // queued just before the list opened, a resize that kept the layout) leaves it open.
    const shut = () => {
      const rect = button.current?.getBoundingClientRect();
      if (rect && Math.abs(rect.top - anchor.current.top) < 1 && Math.abs(rect.left - anchor.current.left) < 1) return;
      el.hidePopover();
    };
    addEventListener('resize', shut);
    addEventListener('scroll', shut);
    return () => {
      removeEventListener('resize', shut);
      removeEventListener('scroll', shut);
    };
  }, [open]);

  const close = () => {
    pop.current?.hidePopover();
    button.current?.focus();
  };
  const choose = (next: string) => {
    if (options.find((option) => option.value === next)?.disabled) return;
    close();
    if (next !== value) onChange(next);
  };
  const move = (index: number) => {
    const next = Math.min(Math.max(index, 0), list.length - 1);
    setAt(next);
    pop.current?.querySelectorAll('li')[next]?.scrollIntoView({ block: 'nearest' });
  };
  const onKey = (event: KeyboardEvent) => {
    const hit = list[at];
    if (event.key === 'ArrowDown') move(at + 1);
    else if (event.key === 'ArrowUp') move(at - 1);
    else if (event.key === 'Home') move(0);
    else if (event.key === 'End') move(list.length - 1);
    else if (event.key === 'Enter' || (event.key === ' ' && !filtered)) {
      if (hit) choose(hit.value);
    } else if (event.key === 'Tab') return close();
    else if (!filtered && event.key.length === 1) {
      const now = Date.now();
      typed.current = { text: (now - typed.current.at < 600 ? typed.current.text : '') + event.key.toLowerCase(), at: now };
      const found = list.findIndex((option) => option.label.toLowerCase().startsWith(typed.current.text));
      if (found >= 0) move(found);
      return;
    } else return;
    event.preventDefault();
  };

  return (
    <>
      <button
        ref={button}
        type="button"
        role="combobox"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={`${id}-list`}
        aria-label={control.id ? undefined : label}
        disabled={disabled}
        popoverTarget={id}
        {...control}
        onKeyDown={(event) => {
          if (open || (event.key !== 'ArrowDown' && event.key !== 'ArrowUp')) return;
          event.preventDefault();
          pop.current?.showPopover();
        }}
        className={cn(inputClass(size), 'flex cursor-pointer items-center gap-2 text-left', className)}
      >
        <span className={cn('grow truncate', !current && 'text-ink-tertiary')}>{current?.label ?? placeholder ?? value}</span>
        {current?.hint && <span className="shrink-0 text-ink-tertiary">{current.hint}</span>}
        <ChevronIcon className="-mr-0.5 shrink-0 text-ink-tertiary" />
      </button>
      {name && <input type="hidden" name={name} value={value} />}
      {/* The keys of the open list land here, from the filter field or the list; options carry no handlers of their own. */}
      {/* oxlint-disable-next-line jsx-a11y/no-static-element-interactions */}
      <div
        ref={pop}
        id={id}
        popover="auto"
        onKeyDown={onKey}
        // Placed before it shows, so the list never flashes in the middle of the screen.
        onBeforeToggle={(event) => {
          const opening = event.newState === 'open';
          if (opening) {
            place();
            setAt(Math.max(0, options.findIndex((option) => option.value === value)));
          } else setQuery('');
          setOpen(opening);
        }}
        // Focus only once it is shown: a hidden element cannot take it.
        onToggle={(event) => {
          if (event.newState !== 'open') return;
          place();
          event.currentTarget.querySelector<HTMLElement>('input, ul')?.focus();
          event.currentTarget.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' });
        }}
        className="inset-auto m-0 flex-col overflow-hidden rounded-surface border border-line-strong bg-raised p-0 text-sm text-ink shadow-float open:flex open:animate-fade"
      >
        {open && filtered && (
          <label className="flex items-center gap-2 border-b border-line px-3 text-ink-tertiary">
            <SearchIcon className="shrink-0" />
            <input
              type="search"
              value={query}
              placeholder={filter}
              aria-label={filter}
              aria-controls={`${id}-list`}
              aria-activedescendant={active}
              onChange={(event) => {
                setQuery(event.target.value);
                setAt(0);
              }}
              className="h-10 w-full min-w-0 bg-transparent text-base text-ink outline-none placeholder:text-ink-tertiary sm:text-sm"
            />
          </label>
        )}
        {open && (
          <ul
            id={`${id}-list`}
            // A styled list of options: `<select>` cannot carry the filter, hints or the look (ARIA APG listbox).
            // oxlint-disable-next-line jsx-a11y/no-noninteractive-element-to-interactive-role
            role="listbox"
            aria-label={label}
            aria-activedescendant={filtered ? undefined : active}
            tabIndex={-1}
            className="min-h-0 overflow-y-auto p-1 outline-none">
            {list.map((option, index) => (
              // Keys are the list's (onKey above): the active option is `aria-activedescendant`, not focus.
              // oxlint-disable-next-line jsx-a11y/click-events-have-key-events
              <li
                key={option.value}
                id={`${id}-o${index}`}
                // oxlint-disable-next-line jsx-a11y/no-noninteractive-element-to-interactive-role
                role="option"
                aria-selected={option.value === value}
                aria-disabled={option.disabled || undefined}
                onPointerMove={() => index !== at && setAt(index)}
                onClick={() => choose(option.value)}
                className={cn('flex min-h-9 cursor-default items-center gap-3 rounded-control px-2.5 py-1.5 select-none', index === at && !option.disabled && 'bg-accent/15', option.disabled && 'text-ink-tertiary')}
              >
                <span className="grow">{option.label}</span>
                {option.hint && <span className="text-ink-tertiary">{option.hint}</span>}
                <CheckIcon className={cn('shrink-0 text-accent-ink', option.value !== value && 'invisible')} />
              </li>
            ))}
            {list.length === 0 && (
              // A listbox holds options only; the empty answer is an option nobody can pick.
              // oxlint-disable-next-line jsx-a11y/no-noninteractive-element-to-interactive-role
              <li role="option" aria-disabled="true" aria-selected="false" className="px-2.5 py-2 text-ink-tertiary">
                {none}
              </li>
            )}
          </ul>
        )}
      </div>
    </>
  );
}
