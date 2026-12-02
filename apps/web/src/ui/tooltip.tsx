import * as TooltipPrimitive from '@radix-ui/react-tooltip';
import type { ReactNode } from 'react';

export interface TooltipProps {
  /** Empty (`null`, `undefined`, `''`): no hint, the control alone — for a hint that exists only in some states. */
  text: ReactNode;
  side?: 'top' | 'right' | 'bottom' | 'left' | undefined;
  /** The control itself: one button or link. */
  children: ReactNode;
}

/** In place of `title=`: a hint on hover and keyboard focus that stays inside the screen. An icon-only control still needs its `aria-label`. */
export function Tooltip({ text, side = 'top', children }: TooltipProps) {
  if (text == null || text === '' || text === false) return children;
  return (
    <TooltipPrimitive.Provider delayDuration={400}>
      <TooltipPrimitive.Root>
        <TooltipPrimitive.Trigger asChild>{children}</TooltipPrimitive.Trigger>
        <TooltipPrimitive.Portal>
          <TooltipPrimitive.Content
            side={side}
            sideOffset={6}
            collisionPadding={8}
            className="z-60 max-w-64 animate-fade rounded-control border border-line-strong bg-raised px-2.5 py-1.5 text-xs text-pretty text-ink shadow-float data-[state=closed]:animate-fade-out"
          >
            {text}
          </TooltipPrimitive.Content>
        </TooltipPrimitive.Portal>
      </TooltipPrimitive.Root>
    </TooltipPrimitive.Provider>
  );
}
