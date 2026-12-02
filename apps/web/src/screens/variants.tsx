import { useId, useState } from 'react';
import { LIMITS, type Run, type Shot, type Theme } from '../api';
import { Frame, type FrameState } from '../film';
import { Button, CheckIcon, Input } from '../ui';

// The variants of a request, shared by Shoot and the set editor: theme chips, width presets with a manual field,
// and the rows of frames a request makes.

export const PRESETS = [
  { label: 'Phone', width: 390 },
  { label: 'Tablet', width: 820 },
  { label: 'Laptop', width: 1280 },
  { label: 'Desktop', width: 1440 },
  { label: 'Wide', width: 1920 },
] as const;

export const isWidth = (w: unknown): w is number => typeof w === 'number' && Number.isInteger(w) && w >= LIMITS.widthMin && w <= LIMITS.widthMax;

export function ThemeChips({ value, onChange }: { value: Theme[]; onChange(themes: Theme[]): void }) {
  return (
    <div className="f">
      <span className="lbl">Theme</span>
      <div className="chips" role="group" aria-label="Theme">
        {(['light', 'dark'] as const).map((theme) => (
          <button
            key={theme}
            type="button"
            className="chip"
            aria-pressed={value.includes(theme)}
            onClick={() => onChange(value.includes(theme) ? value.filter((t) => t !== theme) : [...value, theme])}
          >
            <CheckIcon />
            {theme === 'light' ? 'Light' : 'Dark'}
          </button>
        ))}
      </div>
    </div>
  );
}

export interface Widths {
  /** Selected widths. */
  widths: number[];
  /** Widths typed by hand; each stays as its own chip. */
  custom: number[];
}

export function WidthPicker({ widths, custom, onChange }: Widths & { onChange(next: Widths): void }) {
  const [typed, setTyped] = useState('');
  const [bad, setBad] = useState(false);
  const ids = { width: useId(), error: useId() };
  const atCap = widths.length >= LIMITS.widths;

  const add = () => {
    const text = typed.trim();
    const width = Number(text);
    if (!/^\d+$/.test(text) || !isWidth(width)) return setBad(true);
    const known = PRESETS.some((p) => p.width === width) || custom.includes(width);
    onChange({ custom: known ? custom : [...custom, width], widths: widths.includes(width) || atCap ? widths : [...widths, width] });
    setTyped('');
  };

  return (
    <div className="f">
      <span className="lbl">Width</span>
      <div className="chips" role="group" aria-label="Width">
        {[...PRESETS, ...custom.map((width) => ({ label: String(width), width }))].map(({ label, width }) => {
          const on = widths.includes(width);
          return (
            <button
              key={width}
              type="button"
              className="chip w"
              aria-pressed={on}
              disabled={!on && atCap}
              onClick={() => onChange({ custom, widths: on ? widths.filter((w) => w !== width) : [...widths, width] })}
            >
              {label}
              {label !== String(width) && <i>{width}</i>}
            </button>
          );
        })}
      </div>
      <div className="wadd">
        <span className="field">
          <Input
            id={ids.width}
            aria-label="Other width, 320 to 2560 px"
            aria-invalid={bad || undefined}
            aria-describedby={bad ? ids.error : undefined}
            inputMode="numeric"
            placeholder="Other width"
            value={typed}
            onChange={(e) => {
              setTyped(e.target.value);
              setBad(false);
            }}
            onKeyDown={(e) => {
              if (e.key !== 'Enter') return;
              e.preventDefault();
              add();
            }}
          />
          <span className="unit">px</span>
        </span>
        <Button onClick={add}>Add</Button>
      </div>
      {bad ? (
        <p id={ids.error} role="alert" className="ferr">
          Width is {LIMITS.widthMin} to {LIMITS.widthMax} px.
        </p>
      ) : (
        atCap && <p className="note">Six widths at most.</p>
      )}
    </div>
  );
}

export function Rows({ variants, shotsOfRun, state, full }: { variants: { theme: Theme; width: number }[]; shotsOfRun: Shot[]; state: 'plan' | Run['state']; full: boolean }) {
  // Two captures run at a time; which two the server does not say, so the first two without a shot show as shooting.
  let running = state === 'running' ? LIMITS.concurrency : 0;
  const themes = [...new Set(variants.map((v) => v.theme))];
  return (
    <div className="rows">
      {themes.map((theme) => (
        <div key={theme} className="trow">
          {variants
            .filter((v) => v.theme === theme)
            .map((v) => {
              const shot = shotsOfRun.find((s) => s.theme === v.theme && s.width === v.width);
              let frame: FrameState = shot ? 'done' : state === 'plan' ? 'plan' : state === 'queued' ? 'queued' : 'missing';
              if (!shot && running > 0) {
                running -= 1;
                frame = 'running';
              }
              return <Frame key={v.width} width={v.width} theme={v.theme} shot={shot} state={frame} fullPage={full} long />;
            })}
        </div>
      ))}
    </div>
  );
}
