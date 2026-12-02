import { ThemeIcon } from './icons';
import { cn } from './util';
import { Menu, MenuContent, MenuRadioGroup, MenuRadioItem, MenuTrigger } from './menu';
import { setTheme, useTheme, type ThemeChoice } from './theme';
import { Tooltip } from './tooltip';

const CHOICES = ['system', 'light', 'dark'] as const;

export interface ThemeToggleProps {
  labels?: { title: string } & Record<ThemeChoice, string>;
  className?: string | undefined;
}

export function ThemeToggle({ labels = { title: 'Theme', system: 'Match system', light: 'Light', dark: 'Dark' }, className }: ThemeToggleProps) {
  const theme = useTheme();
  return (
    <Menu>
      <Tooltip text={labels.title}>
        <MenuTrigger
          aria-label={labels.title}
          className={cn(
            'grid size-10 shrink-0 cursor-pointer place-items-center rounded-control text-ink-secondary transition-colors',
            'hover:bg-lift hover:text-ink focus-visible:outline-2 focus-visible:outline-focus data-[state=open]:bg-lift',
            className,
          )}
        >
          <ThemeIcon />
        </MenuTrigger>
      </Tooltip>
      <MenuContent align="end" className="min-w-40">
        <MenuRadioGroup value={theme} onValueChange={(next) => setTheme(next as ThemeChoice)}>
          {CHOICES.map((choice) => (
            <MenuRadioItem key={choice} value={choice}>
              {labels[choice]}
            </MenuRadioItem>
          ))}
        </MenuRadioGroup>
      </MenuContent>
    </Menu>
  );
}
