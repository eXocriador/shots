import * as MenuPrimitive from '@radix-ui/react-dropdown-menu';
import type { ComponentProps } from 'react';
import { CheckIcon } from './icons';
import { cn } from './util';

export const Menu = MenuPrimitive.Root;
export const MenuTrigger = MenuPrimitive.Trigger;
export const MenuGroup = MenuPrimitive.Group;
export const MenuRadioGroup = MenuPrimitive.RadioGroup;

const ITEM = cn(
  'relative flex min-h-9 cursor-default items-center gap-4 rounded-control px-2.5 py-1.5 text-sm outline-none select-none',
  'transition-colors data-highlighted:bg-accent/15 data-disabled:opacity-45',
);

/** Invisible trigger at a point, for a context menu opened by the pointer (with `<Menu modal={false}>`). */
export function MenuPoint({ x, y }: { x: number; y: number }) {
  return (
    <MenuPrimitive.Trigger asChild>
      <span aria-hidden="true" tabIndex={-1} style={{ position: 'fixed', left: x, top: y, width: 0, height: 0 }} />
    </MenuPrimitive.Trigger>
  );
}

export function MenuContent({ className, sideOffset = 4, collisionPadding = 8, ...props }: ComponentProps<typeof MenuPrimitive.Content>) {
  return (
    <MenuPrimitive.Portal>
      <MenuPrimitive.Content
        sideOffset={sideOffset}
        collisionPadding={collisionPadding}
        className={cn(
          'z-50 max-h-(--radix-dropdown-menu-content-available-height) min-w-48 origin-(--radix-dropdown-menu-content-transform-origin) overflow-x-hidden overflow-y-auto p-1',
          'animate-rise rounded-surface border border-line-strong bg-raised text-ink shadow-float data-[state=closed]:animate-sink',
          className,
        )}
        {...props}
      />
    </MenuPrimitive.Portal>
  );
}

export interface MenuItemProps extends ComponentProps<typeof MenuPrimitive.Item> {
  tone?: 'default' | 'critical' | undefined;
}

export function MenuItem({ className, tone = 'default', ...props }: MenuItemProps) {
  return <MenuPrimitive.Item className={cn(ITEM, tone === 'critical' && 'text-critical', className)} {...props} />;
}

function Mark() {
  return (
    <MenuPrimitive.ItemIndicator className="ml-auto text-accent-ink">
      <CheckIcon />
    </MenuPrimitive.ItemIndicator>
  );
}

/** One of a `MenuRadioGroup`; the chosen one carries the tick. `pr-8` holds its place so labels do not shift. */
export function MenuRadioItem({ className, children, ...props }: ComponentProps<typeof MenuPrimitive.RadioItem>) {
  return (
    <MenuPrimitive.RadioItem className={cn(ITEM, 'data-[state=unchecked]:pr-10.5', className)} {...props}>
      {children}
      <Mark />
    </MenuPrimitive.RadioItem>
  );
}

/** An on/off entry; the menu stays open on toggle only if `onSelect` prevents default. */
export function MenuCheckboxItem({ className, children, ...props }: ComponentProps<typeof MenuPrimitive.CheckboxItem>) {
  return (
    <MenuPrimitive.CheckboxItem className={cn(ITEM, 'data-[state=unchecked]:pr-10.5', className)} {...props}>
      {children}
      <Mark />
    </MenuPrimitive.CheckboxItem>
  );
}

export function MenuShortcut({ className, ...props }: ComponentProps<'kbd'>) {
  return <kbd className={cn('ml-auto font-sans text-xs text-ink-tertiary', className)} {...props} />;
}

export function MenuSeparator({ className, ...props }: ComponentProps<typeof MenuPrimitive.Separator>) {
  return <MenuPrimitive.Separator className={cn('-mx-1 my-1 h-px bg-line', className)} {...props} />;
}

export function MenuLabel({ className, ...props }: ComponentProps<typeof MenuPrimitive.Label>) {
  return <MenuPrimitive.Label className={cn('px-2.5 py-1.5 text-xs text-ink-tertiary', className)} {...props} />;
}
