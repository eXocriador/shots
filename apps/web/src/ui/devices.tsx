import { useCallback, useEffect, useRef, useState } from 'react';
import { Button } from './button';
import { confirm } from './dialog';
import { cn, errorCode, fetchJson, jsonBody } from './util';
import { Problem, Skeleton } from './states';
import { Tag } from './tag';

export interface Device {
  id: string;
  ip: string | null;
  userAgent: string | null;
  createdAt: string;
  expiresAt: string;
  current: boolean;
}

export interface DevicesStrings {
  thisDevice: string;
  signOut: string;
  revoke: string;
  signOutOthers: string;
  confirmTitle: string;
  confirmText: string;
  confirmLabel: string;
  cancel: string;
  unknown: string;
  since(date: string, ip: string | null): string;
}

const EN: DevicesStrings = {
  thisDevice: 'This device',
  signOut: 'Sign out',
  revoke: 'Revoke',
  signOutOthers: 'Sign out other devices',
  confirmTitle: 'Sign out the other devices?',
  confirmText: 'They need to sign in again; this one stays signed in.',
  confirmLabel: 'Sign out others',
  cancel: 'Cancel',
  unknown: 'Unknown device',
  since: (date, ip) => `${ip ? `${ip} · ` : ''}since ${date}`,
};

export interface DevicesProps {
  /** Signs this device out (the cookie goes with it); the server refuses to revoke the current session. */
  onSignOut(): void;
  /** The session ended while the list was open. */
  onSessionLost(): void;
  /** Where the server serves `/list-sessions`, `/revoke-session`, `/revoke-other-sessions`. */
  basePath?: string | undefined;
  locale?: string | undefined;
  /** The product's wording; anything missing stays English. */
  strings?: Partial<DevicesStrings> | undefined;
  /** A list the screen already has (preloaded with it): shown at once, no first request. */
  initial?: Device[] | undefined;
  /** Every list the part reads, for a product that caches it. */
  onList?: ((devices: Device[]) => void) | undefined;
  className?: string | undefined;
}

const AGENTS: [RegExp, string][] = [
  [/Edg\//, 'Edge'],
  [/OPR\//, 'Opera'],
  [/Firefox\//, 'Firefox'],
  [/Chrome\//, 'Chrome'],
  [/Safari\//, 'Safari'],
];
const SYSTEMS: [RegExp, string][] = [
  [/iPhone|iPad/, 'iOS'],
  [/Android/, 'Android'],
  [/Mac OS X/, 'macOS'],
  [/Windows/, 'Windows'],
  [/Linux/, 'Linux'],
];

/** "Firefox on macOS" from a user agent; the raw string stays in the row's tooltip. */
export function deviceName(agent: string | null, unknown = EN.unknown): string {
  if (!agent) return unknown;
  const browser = AGENTS.find(([re]) => re.test(agent))?.[1];
  const system = SYSTEMS.find(([re]) => re.test(agent))?.[1];
  return [browser, system].filter(Boolean).join(' on ') || agent;
}

/** The account's signed-in devices: this one signs out, the others are revoked one by one or all at once. */
export function Devices({ onSignOut, onSessionLost, basePath = '/api/account', locale, strings, initial, onList, className }: DevicesProps) {
  const s = { ...EN, ...strings };
  const [devices, setDevices] = useState<Device[] | null>(initial ?? null);
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  const date = new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'short', year: 'numeric' });
  // A fresh `onList` each render must not re-create `load`: the effect below would refetch in a loop.
  const listed = useRef(onList);
  listed.current = onList;

  const load = useCallback(async () => {
    try {
      const { sessions } = await fetchJson<{ sessions: Device[] }>(`${basePath}/list-sessions`);
      setDevices(sessions);
      listed.current?.(sessions);
      setError(null);
    } catch (reason) {
      if (errorCode(reason) === 'no-session') return onSessionLost();
      setError(reason);
    }
  }, [basePath, onSessionLost]);

  const preloaded = initial !== undefined;
  useEffect(() => {
    if (!preloaded) void load();
  }, [load, preloaded]);

  const act = async (path: string, body: object) => {
    setBusy(true);
    try {
      await fetchJson(`${basePath}${path}`, jsonBody(body));
    } catch (reason) {
      setError(reason);
    } finally {
      setBusy(false);
    }
    await load();
  };

  const others = (devices ?? []).filter((device) => !device.current);
  const revokeOthers = async () => {
    const yes = await confirm({ title: s.confirmTitle, text: s.confirmText, confirmLabel: s.confirmLabel, cancelLabel: s.cancel, danger: true });
    if (yes) await act('/revoke-other-sessions', {});
  };

  return (
    <div className={cn('grid gap-3', className)}>
      {error !== null && <Problem error={error} onRetry={() => void load()} />}
      {devices === null ? (
        error === null && (
          <div className="grid gap-1" aria-busy="true">
            <Skeleton className="h-15" />
          </div>
        )
      ) : (
        <ul className="grid gap-1">
          {devices.map((device) => (
            <li
              key={device.id}
              className={cn(
                'grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-0.5 rounded-control px-3 py-2.5',
                device.current && 'bg-lift',
              )}
            >
              <span className="flex min-w-0 items-center gap-2">
                <span className="truncate" title={device.userAgent ?? undefined}>
                  {deviceName(device.userAgent, s.unknown)}
                </span>
                {device.current && <Tag tone="accent">{s.thisDevice}</Tag>}
              </span>
              <span className="col-start-1 text-sm text-ink-tertiary tabular-nums">
                {s.since(date.format(new Date(device.createdAt)), device.ip)}
              </span>
              <Button
                variant="link"
                className="col-start-2 row-span-2 row-start-1"
                disabled={busy}
                onClick={device.current ? onSignOut : () => void act('/revoke-session', { id: device.id })}
              >
                {device.current ? s.signOut : s.revoke}
              </Button>
            </li>
          ))}
        </ul>
      )}
      {others.length > 0 && (
        <Button variant="danger" className="justify-self-start" disabled={busy} onClick={() => void revokeOthers()}>
          {s.signOutOthers}
        </Button>
      )}
    </div>
  );
}
