import { useEffect, useState } from 'react';
import { isChanged, LIMITS, shareOf, shots, type Run, type Shot, type ShotAudit } from '../api';
import { drop, put, useData } from '../data';
import { pageFetch, pageKey, shotKey, type Detail } from '../loads';
import { byVariant, dayOf, Film, ICONS, lineOf, Ring, runErrorText, sizeOf, timeOf, whenOf } from '../film';
import { Link, useRouter } from '../router';
import { useCanEdit } from '../session';
import { Button, buttonClass, ChevronIcon, cn, confirm, errorCode, Menu, MenuContent, MenuItem, MenuRadioGroup, MenuRadioItem, MenuTrigger, Problem, Segmented, Skeleton, toast, Tooltip, useScreen } from '../ui';

// Viewer: one shot at its full width. The page's other variants and its earlier shots are one click or an arrow key
// away; the previous shot of the same variant lies beside it, under a slider, or as a difference picture.

const GONE = { 'not-found': 'This shot no longer exists.' };

type Mode = 'single' | 'pair' | 'slider' | 'diff';
const MODE_KEY = 'shots.compare';
function remembered(): Mode {
  try {
    const mode = localStorage.getItem(MODE_KEY);
    return mode === 'pair' || mode === 'slider' || mode === 'diff' ? mode : 'single';
  } catch {
    return 'single';
  }
}

function save(id: string, format: 'webp' | 'png') {
  const a = document.createElement('a');
  a.href = shots.file(id, format);
  a.download = '';
  a.click();
}

const typing = (target: EventTarget | null) => target instanceof HTMLElement && (target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName));

export function Viewer({ id }: { id: string }) {
  const { go } = useRouter();
  const canEdit = useCanEdit();
  const { data, error, reload } = useData<Detail>(shotKey(id), () => shots.shot(id));
  const family = useData<Shot[]>(data ? pageKey(data.shot) : 'page:', () => (data ? pageFetch(data.shot)() : Promise.resolve([]))).data ?? [];
  const [wanted, setWanted] = useState<Mode>(remembered);
  const [busy, setBusy] = useState(false);
  const [rerun, setRerun] = useState<string | null>(null);
  const run = useData<{ run: Run; shots: Shot[] } | null>(`run:${rerun ?? 'none'}`, () => (rerun ? shots.run(rerun) : Promise.resolve(null)), rerun ? 1000 : null).data;
  useScreen(data ? `${data.shot.product} ${data.shot.path}` : 'Shot', id);

  const shot = data?.shot;
  // The page's own line: a live shot never mixes with a stand's, a signed one never with an anonymous one.
  const line = shot ? family.filter((s) => lineOf(s) === lineOf(shot)) : [];
  const history = shot ? [...new Map([shot, ...line.filter((s) => s.theme === shot.theme && s.width === shot.width)].map((s) => [s.id, s])).values()].sort((a, b) => b.createdAt.localeCompare(a.createdAt)) : [];
  const at = history.findIndex((s) => s.id === id);
  const older = history[at + 1];
  const newer = at > 0 ? history[at - 1] : undefined;

  // The run this viewer started is over: its shot of the same variant takes the screen.
  const state = run?.run.state;
  useEffect(() => {
    if (!rerun || !run || !shot) return;
    if (state === 'done') {
      const next = run.shots.find((s) => s.theme === shot.theme && s.width === shot.width) ?? run.shots[0];
      drop('shots:');
      drop('page:');
      setRerun(null);
      if (next) go(`/shot/${next.id}`);
    } else if (state === 'failed') {
      toast(runErrorText(run.run.error), 'problem');
      setRerun(null);
    }
    // Deps on purpose: reacts once per change of the run's state; the run, the shot and the setters are read as they are then.
    // oxlint-disable-next-line react-hooks/exhaustive-deps
  }, [state]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.metaKey || event.ctrlKey || event.altKey || typing(event.target) || document.querySelector('[role="menu"], [role="dialog"]')) return;
      const to = event.key === 'ArrowLeft' ? older : event.key === 'ArrowRight' ? newer : undefined;
      if (!to) return;
      event.preventDefault();
      go(`/shot/${to.id}`);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [older, newer, go]);

  if (error !== null)
    return (
      <div className="lone grid content-start justify-items-start gap-4">
        <Problem error={error} texts={GONE} onRetry={errorCode(error) === 'not-found' ? undefined : () => void reload()} />
        <Link className={buttonClass()} href="/gallery">
          {ICONS.back}Gallery
        </Link>
      </div>
    );
  if (!data || !shot)
    return (
      <div className="lone" aria-busy="true">
        <Skeleton className="h-[60dvh] w-full" />
      </div>
    );

  const { previous } = data;
  // The same page in its other themes and widths: of this run when it has them, else the nearest in time.
  const rank = (s: Shot) => (s.runId === shot.runId ? -1 : Math.abs(Date.parse(s.createdAt) - Date.parse(shot.createdAt)));
  const best = new Map<string, Shot>();
  for (const s of line) {
    const old = best.get(`${s.theme} ${s.width}`);
    if (!old || rank(s) < rank(old)) best.set(`${s.theme} ${s.width}`, s);
  }
  best.set(`${shot.theme} ${shot.width}`, shot);
  const siblings = [...best.values()].sort(byVariant);
  // The slider lays one picture over the other: same size only. The difference is counted on the rows both have,
  // so a full page that grew or shrank still has one.
  const comparable = previous !== null && previous.width === shot.width && previous.height === shot.height;
  const diffable = previous !== null && previous.width === shot.width;
  const mode: Mode = !previous ? 'single' : (!comparable && wanted === 'slider') || (!diffable && wanted === 'diff') ? 'pair' : wanted;
  const setMode = (next: Mode) => {
    setWanted(next);
    try {
      localStorage.setItem(MODE_KEY, next);
    } catch {
      // Private mode: the choice lasts for this visit.
    }
  };

  const pin = () => {
    const pinned = !shot.pinned;
    put<Detail>(shotKey(id), { shot: { ...shot, pinned }, previous });
    shots.pin(id, pinned).then(
      () => {
        drop('shots:');
        drop('page:');
      },
      () => {
        put<Detail>(shotKey(id), { shot, previous });
        toast('The pin was not saved. Try again.', 'problem');
      },
    );
  };
  const remove = async () => {
    if (!(await confirm({ title: 'Delete this shot?', confirmLabel: 'Delete shot', danger: true }))) return;
    setBusy(true);
    shots.remove(id).then(
      () => {
        drop('shots:');
        drop('shot:');
        drop('page:');
        toast('Shot deleted', 'ok');
        go('/gallery', { replace: true });
      },
      () => {
        setBusy(false);
        toast('The shot was not deleted. Try again.', 'problem');
      },
    );
  };
  // The whole page again, in every variant it has: one run, and its shot of this variant opens when it lands.
  const again = () => {
    const themes = [...new Set(siblings.map((s) => s.theme))];
    const widths = [...new Set(siblings.map((s) => s.width))].slice(0, LIMITS.widths);
    shots.shoot({ product: shot.product, path: shot.path, themes, widths, fullPage: shot.fullPage, role: shot.role }).then(
      (next) => {
        put(`run:${next.id}`, { run: next, shots: [] });
        setRerun(next.id);
      },
      (refusal: unknown) => toast(errorCode(refusal) === 'QUEUE_FULL' ? 'The queue is full. Try again when it clears.' : 'The page was not queued. Try again.', 'problem'),
    );
  };

  const compare = (phone: boolean) => (
    <Segmented<Mode>
      label="Compare"
      className={phone ? 'cmp' : 'cmpw'}
      value={phone && mode === 'pair' ? 'single' : mode}
      onChange={setMode}
      options={[
        { value: 'single', label: 'Single' },
        ...(phone ? [] : [{ value: 'pair' as const, label: 'Side by side' }]),
        { value: 'slider', label: 'Slider', disabled: !comparable },
        { value: 'diff', label: 'Difference', disabled: !diffable },
      ]}
    />
  );

  return (
    <div className="viewer">
      <div className="vbar">
        <Link className={cn(buttonClass({ variant: 'ghost' }), '-ml-2 gap-2 px-2.5')} href={`/gallery?product=${encodeURIComponent(shot.product)}`}>
          {ICONS.back}Gallery
        </Link>
        <h1>
          <b>{shot.product}</b> {shot.path}
        </h1>
        <span className="tags">
          {shot.fullPage && <span className="tg">full page</span>}
          {shot.role === 'signed' && <span className="tg">signed in</span>}
          {shot.source === 'stand' && <span className="tg">stand{shot.set ? ` ${shot.set}` : ''}</span>}
          {shot.changed !== null && (isChanged(shot) ? <span className="tg chg">{shareOf(shot.changed)} changed</span> : <span className="tg">unchanged</span>)}
        </span>
        <span className="spacer" />
        <div className="vact">
          {canEdit && shot.source === 'live' && (
            <Button variant="primary" className="gap-2" onClick={again} disabled={rerun !== null}>
              {ICONS.again}
              {rerun !== null ? 'Shooting' : 'Shoot again'}
            </Button>
          )}
          {canEdit && (
            <Button className="gap-2" aria-pressed={shot.pinned} onClick={pin}>
              {ICONS.pin}
              {shot.pinned ? 'Pinned' : 'Pin'}
            </Button>
          )}
          <Menu>
            <MenuTrigger className={cn(buttonClass(), 'gap-2')}>
              {ICONS.down}Download
              <ChevronIcon />
            </MenuTrigger>
            <MenuContent align="end">
              <MenuItem onSelect={() => save(id, 'webp')}>WebP</MenuItem>
              <MenuItem onSelect={() => save(id, 'png')}>PNG</MenuItem>
            </MenuContent>
          </Menu>
          {canEdit && (
            <Tooltip text="Delete this shot">
              <Button size="icon" className="hover:border-critical hover:text-critical" aria-label="Delete" onClick={() => void remove()} disabled={busy}>
                {ICONS.trash}
              </Button>
            </Tooltip>
          )}
        </div>
      </div>
      <Film className="vstage">
        <div className="vtools">
          <nav className="vvars" aria-label="Variants">
            {siblings.map((s) => (
              <Link key={`${s.theme} ${s.width}`} className="vv" href={`/shot/${s.id}`} aria-current={s.id === id ? 'true' : undefined}>
                {s.width}
                <span>{s.theme}</span>
                {isChanged(s) && <i aria-label="changed" />}
              </Link>
            ))}
          </nav>
          <div className="vhist">
            {history.length > 1 ? (
              <>
                <Tooltip text="Older shot">
                  <Button variant="ghost" size="icon" aria-label="Older shot" disabled={!older} onClick={() => older && go(`/shot/${older.id}`)}>
                    {ICONS.back}
                  </Button>
                </Tooltip>
                <Menu>
                  <MenuTrigger className="vwhen" aria-label="History">
                    <span>
                      {dayOf(shot.createdAt)} {timeOf(shot.createdAt)}
                    </span>
                    <em>
                      {history.length - at} of {history.length}
                    </em>
                    <ChevronIcon />
                  </MenuTrigger>
                  <MenuContent align="center">
                    <MenuRadioGroup value={id} onValueChange={(next) => go(`/shot/${next}`)}>
                      {history.map((s) => (
                        <MenuRadioItem key={s.id} value={s.id} className="tabular-nums">
                          {whenOf(s.createdAt)}
                          <span className={cn('text-xs', isChanged(s) ? 'font-semibold text-accent-ink' : 'text-ink-tertiary')}>
                            {s.changed === null ? (s.version ?? '') : isChanged(s) ? `${shareOf(s.changed)} changed` : 'unchanged'}
                          </span>
                        </MenuRadioItem>
                      ))}
                    </MenuRadioGroup>
                  </MenuContent>
                </Menu>
                <Tooltip text="Newer shot">
                  <Button variant="ghost" size="icon" aria-label="Newer shot" disabled={!newer} onClick={() => newer && go(`/shot/${newer.id}`)}>
                    <span className="rotate-180">{ICONS.back}</span>
                  </Button>
                </Tooltip>
              </>
            ) : (
              <span className="vwhen lone-when">
                {dayOf(shot.createdAt)} {timeOf(shot.createdAt)}
              </span>
            )}
          </div>
          {previous && (
            <>
              {compare(true)}
              {compare(false)}
            </>
          )}
        </div>
        <div key={`${id} ${mode}`} className={cn('panes', shot.pinned && 'pinned')} data-mode={mode}>
          {mode === 'pair' && previous && <Pane which="prev" shot={previous} titled />}
          {(mode === 'single' || mode === 'pair') && <Pane which="new" shot={shot} titled={mode === 'pair'} />}
          {mode === 'slider' && previous && <Slider shot={shot} previous={previous} />}
          {mode === 'diff' && previous && <Difference shot={shot} previous={previous} />}
        </div>
      </Film>
    </div>
  );
}

const style = (shot: Shot) => ({ '--r': `${shot.width}/${shot.height}`, '--w': `${shot.width}px` }) as React.CSSProperties;

/** The shot dimmed, with the pixels that differ from the previous one in one flat colour. */
function Difference({ shot, previous }: { shot: Shot; previous: Shot }) {
  const [state, setState] = useState<'loading' | 'loaded' | 'failed'>('loading');
  return (
    <section className="pane" data-k="diff" style={style(shot)}>
      <header className="ph">
        <h2>Difference</h2>
        <span className="when">
          since {dayOf(previous.createdAt)} {timeOf(previous.createdAt)}
        </span>
      </header>
      {state === 'failed' ? (
        <p className="nodiff" role="alert">
          The difference did not load.
        </p>
      ) : (
        <a className="big" href={shots.diff(shot.id)} target="_blank" rel="noreferrer" data-loaded={state === 'loaded' ? '' : undefined}>
          <span className="pic">
            <img
              className="art"
              src={shots.diff(shot.id)}
              alt="Difference from the previous shot"
              ref={(img) => {
                if (img?.complete && img.naturalWidth > 0) setState('loaded');
              }}
              onLoad={() => setState('loaded')}
              onError={() => setState('failed')}
            />
          </span>
        </a>
      )}
    </section>
  );
}

/** The previous shot on the left of the handle, the new one on the right. */
function Slider({ shot, previous }: { shot: Shot; previous: Shot }) {
  const [split, setSplit] = useState(50);
  return (
    <section className="pane" data-k="slider" style={style(shot)}>
      <header className="ph">
        <h2>Previous</h2>
        <span className="when">
          {dayOf(previous.createdAt)} {timeOf(previous.createdAt)}
        </span>
        <span className="spacer" />
        <h2>New</h2>
      </header>
      <div className="big split" style={{ '--x': `${split}%` } as React.CSSProperties}>
        <span className="pic">
          <img className="art" src={shots.file(shot.id)} alt={`${shot.product} ${shot.path}, ${shot.width} ${shot.theme}`} />
          <img className="art under" src={shots.file(previous.id)} alt="The previous shot" />
        </span>
        <i className="handle" />
        <input type="range" min={0} max={100} step={0.1} value={split} onChange={(event) => setSplit(Number(event.target.value))} aria-label="Split between the previous and the new shot" />
      </div>
    </section>
  );
}

function Pane({ which, shot, titled }: { which: 'new' | 'prev'; shot: Shot; titled: boolean }) {
  const [loaded, setLoaded] = useState(false);
  const picture = (
    <span className="pic">
      <img
        className="art"
        src={shots.file(shot.id)}
        alt={`${shot.product} ${shot.path}, ${shot.width} ${shot.theme}`}
        ref={(img) => {
          if (img?.complete && img.naturalWidth > 0) setLoaded(true);
        }}
        onLoad={() => setLoaded(true)}
      />
    </span>
  );
  return (
    <section className="pane" data-k={which} style={style(shot)}>
      {titled && (
        <header className="ph">
          <h2>{which === 'new' ? 'New' : 'Previous'}</h2>
          <span className="when">
            {dayOf(shot.createdAt)} {timeOf(shot.createdAt)}
          </span>
        </header>
      )}
      {which === 'prev' ? (
        <Link className="big" href={`/shot/${shot.id}`} data-loaded={loaded ? '' : undefined}>
          {picture}
        </Link>
      ) : (
        <a className="big" href={shots.file(shot.id, 'png')} target="_blank" rel="noreferrer" data-loaded={loaded ? '' : undefined}>
          {picture}
          <Ring className="vr" />
        </a>
      )}
      <p className="facts">
        {shot.version && (
          <span>
            <em>Version</em>
            {shot.version}
          </span>
        )}
        <span>
          {shot.width} × {shot.height} px
        </span>
        <span>{sizeOf(shot.bytes)}</span>
        {shot.consoleErrors > 0 ? <span className="warn">{shot.consoleErrors === 1 ? '1 console error' : `${shot.consoleErrors} console errors`}</span> : <span>No console errors</span>}
        {shot.clipped && <span>Clipped at {LIMITS.fullPageMax} px</span>}
      </p>
      {which === 'new' && shot.audit && <Audit audit={shot.audit} />}
    </section>
  );
}

const ms = (v: number | null | undefined) => (v === null || v === undefined ? '—' : v < 1000 ? `${v} ms` : `${(v / 1000).toFixed(1)} s`);

/** The live audit of this shot: one line of numbers, the findings on demand. */
function Audit({ audit }: { audit: ShotAudit }) {
  const { a11y, vitals, js, cache, requests, profile } = audit;
  const bad = a11y ? a11y.counts.critical + a11y.counts.serious : 0;
  const more = (a11y?.rules.length ?? 0) + audit.console.first.length + requests.first.length + cache.bad.length + audit.errors.length > 0;
  return (
    <section className="audit" aria-label="Audit">
      <p className="facts">
        <span className={a11y && !a11y.pass ? 'warn' : undefined}>
          <em>Accessibility</em>
          {!a11y ? 'Not measured' : a11y.pass ? 'No serious issues' : `${bad} serious or critical`}
        </span>
        <span>
          <em>LCP</em>
          {ms(vitals?.lcpMs)}
        </span>
        <span>
          <em>CLS</em>
          {vitals ? vitals.cls.toFixed(3) : '—'}
        </span>
        <span>
          <em>TTFB</em>
          {ms(vitals?.ttfbMs)}
        </span>
        <span>
          <em>Entry JS</em>
          {js.entryBytes === null ? '—' : sizeOf(js.entryBytes)}
        </span>
        <span>
          <em>All JS</em>
          {sizeOf(js.totalBytes)}
        </span>
        <span className={cache.pass === false ? 'warn' : undefined}>
          <em>Assets</em>
          {cache.pass === null ? 'None seen' : cache.pass ? 'Cached for a year' : `${cache.checked - cache.ok} of ${cache.checked} not immutable`}
        </span>
        {requests.failed > 0 && <span className="warn">{requests.failed === 1 ? '1 failed request' : `${requests.failed} failed requests`}</span>}
        {profile.cpu > 1 && (
          <span>
            <em>Throttled</em>
            CPU {profile.cpu}×, {profile.latencyMs} ms
          </span>
        )}
      </p>
      {more && (
        <details className="audit-more">
          <summary>Findings</summary>
          <ul>
            {a11y?.rules.map((r) => (
              <li key={r.id}>
                <b>{r.impact}</b> {r.help} <code>{r.id}</code> ×{r.count}
                {r.selectors.length > 0 && <small>{r.selectors.join(' · ')}</small>}
              </li>
            ))}
            {audit.console.first.map((t, i) => (
              <li key={`c${i}`}>
                <b>console</b> {t}
              </li>
            ))}
            {requests.first.map((t, i) => (
              <li key={`r${i}`}>
                <b>request</b> {t}
              </li>
            ))}
            {cache.bad.map((c) => (
              <li key={c.path}>
                <b>cache</b> <code>{c.path}</code> {c.header ?? 'no Cache-Control'}
              </li>
            ))}
            {audit.errors.map((t, i) => (
              <li key={`e${i}`}>
                <b>not measured</b> {t}
              </li>
            ))}
          </ul>
        </details>
      )}
    </section>
  );
}
