import { Children, Fragment, isValidElement, useLayoutEffect, useRef, useState, type ComponentProps, type ReactNode } from 'react';
import type { ControlSize } from './input';
import { cn } from './util';
import { Listbox, type ListboxOption } from './listbox';

export interface SelectProps extends Omit<ComponentProps<'select'>, 'size'> {
  size?: ControlSize | undefined;
  /** In place of `<option>` children. */
  options?: readonly { value: string; label: string; disabled?: boolean | undefined }[] | undefined;
}

// `<option>` children, inside `<optgroup>` or fragments too, read as list items.
function collect(nodes: ReactNode, into: ListboxOption[] = []): ListboxOption[] {
  Children.forEach(nodes, (node) => {
    if (!isValidElement<{ value?: unknown; label?: string; disabled?: boolean; children?: ReactNode }>(node)) return;
    if (node.type === 'option') {
      const text = Children.toArray(node.props.children).join('');
      into.push({ value: String(node.props.value ?? text), label: node.props.label ?? text, disabled: node.props.disabled });
    } else if (node.type === 'optgroup' || node.type === Fragment) collect(node.props.children, into);
  });
  return into;
}

/**
 * A select with our own list, never the platform's: the props of a native `<select>` (`value` or `defaultValue`,
 * `onChange` with `event.target.value`, `name`, `required`, `<option>` children). A hidden native select keeps the
 * value, the form and the change event; the visible control is Listbox. For long lists with a filter use Listbox.
 */
export function Select({ className, size, options, children, value, defaultValue, onChange, disabled, id, ...props }: SelectProps) {
  const native = useRef<HTMLSelectElement>(null);
  const items = [...(options ?? []), ...collect(children)];
  const [own, setOwn] = useState(() => (defaultValue === undefined ? (items[0]?.value ?? '') : String(defaultValue)));
  const current = value === undefined ? own : String(value);
  const invalid = props['aria-invalid'];

  // Uncontrolled: the native select decides the first value (its first enabled option).
  useLayoutEffect(() => {
    if (value === undefined && native.current) setOwn(native.current.value);
  }, [value]);

  const choose = (next: string) => {
    const el = native.current;
    if (!el) return;
    el.value = next;
    // React's onChange of a select listens to this very event, so callers get a real change event.
    el.dispatchEvent(new Event('change', { bubbles: true }));
  };

  return (
    <span className={cn('relative block min-w-0', className)}>
      <select
        ref={native}
        tabIndex={-1}
        aria-hidden="true"
        className="sr-only"
        value={value}
        defaultValue={defaultValue}
        disabled={disabled}
        onChange={(event) => {
          if (value === undefined) setOwn(event.target.value);
          onChange?.(event);
        }}
        {...props}
      >
        {options?.map((option) => (
          <option key={option.value} value={option.value} disabled={option.disabled}>
            {option.label}
          </option>
        ))}
        {children}
      </select>
      <Listbox
        label={props['aria-label'] ?? ''}
        value={current}
        options={items}
        onChange={choose}
        size={size}
        disabled={disabled}
        id={id}
        aria-describedby={props['aria-describedby']}
        aria-invalid={invalid === undefined ? undefined : invalid === true || invalid === 'true'}
        className="w-full"
      />
    </span>
  );
}
