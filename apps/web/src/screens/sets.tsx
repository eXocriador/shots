import { useEffect, useRef, useState } from 'react';
import { LIMITS, sets, shots, type Run, type SetPage, type Shot, type ShotSet, type Theme } from '../api';
import { load, peek, put, useData } from '../data';
import { latestOfSet, SETS, setShotsKey } from '../loads';
import { Film, Frame, ICONS, RunWhy, StateTag, Target, timeOf, dayOf, variantsOf, whenOf, type FrameState } from '../film';
import { Link, useRouter } from '../router';
import { useCanEdit } from '../session';
import { Button, buttonClass, cn, confirm, Empty, errorCode, Problem, Skeleton, toast, useScreen } from '../ui';

// Sets: saved lists of pages shot together. The list and one set as strips of its latest shots (a re-shoot develops
// them in place); the editor is set-editor.tsx.

const runsKey = (id: string) => `set:runs:${id}`;
const progressKey = (id: string) => `set:progress:${id}`;

const pageKey = (p: { product: string; path: string }) => `${p.product} ${p.path}`;
const pagesOf = (n: number) => `${n} page${n === 1 ? '' : 's'}`;

// ── a re-shoot and its progress ──
type Detail = { run: Run; shots: Shot[] };
type Progress = Record<string, Detail>;
const isOver = (run: Run) => run.state === 'done' || run.state === 'failed';

/** One list of the active runs tells which wait; only the ones shooting or just finished are read in full. */
async function readProgress(ids: string[], known: Progress): Promise<Progress> {
  if (ids.every((id) => known[id] && isOver(known[id].run))) return known;
  const active = new Map((await shots.runs({ active: true, limit: 100 })).map((run) => [run.id, run]));
  const next: Progress = {};
  await Promise.all(
    ids.map(async (id) => {
      const old = known[id];
      const live = active.get(id);
      if (old && isOver(old.run)) next[id] = old;
      else if (live?.state === 'queued') next[id] = { run: live, shots: old?.shots ?? [] };
      else next[id] = await shots.run(id);
    }),
  );
  return next;
}

const REFUSED: Record<string, string> = {
  QUEUE_FULL: 'The queue is full. Try again when it clears.',
  FORBIDDEN: 'This account cannot shoot.',
  'not-found': 'This set no longer exists.',
};

function useReshoot(set: ShotSet | undefined) {
  const id = set?.id ?? '';
  const ids = useData<string[]>(runsKey(id), () => Promise.resolve([])).data ?? [];
  const known = peek<Progress>(progressKey(id)) ?? {};
  const active = ids.some((run) => !known[run] || !isOver(known[run].run));
  // The ids are read at call time: the timer keeps the first closure.
  const progress = useData<Progress>(progressKey(id), () => readProgress(peek<string[]>(runsKey(id)) ?? [], peek<Progress>(progressKey(id)) ?? {}), active ? 1000 : null).data ?? {};
  const [sending, setSending] = useState(false);

  // The runs are over: the newest shots and the set's last run are read once more.
  const was = useRef(active);
  useEffect(() => {
    if (was.current && !active && set) {
      void load(setShotsKey(set.name), () => latestOfSet(set));
      void load(SETS, sets.list);
    }
    was.current = active;
    // Deps on purpose: runs on the edge of `active` (shooting → done) only; `set` is read as it is at that moment.
    // oxlint-disable-next-line react-hooks/exhaustive-deps
  }, [active]);

  const start = () => {
    if (!set || sending || active) return;
    setSending(true);
    sets.shoot(set.id).then(
      (runs) => {
        put<Progress>(progressKey(set.id), Object.fromEntries(runs.map((run) => [run.id, { run, shots: [] }])));
        put<string[]>(
          runsKey(set.id),
          runs.map((run) => run.id),
        );
        setSending(false);
      },
      (error: unknown) => {
        toast(REFUSED[errorCode(error)] ?? 'The set was not queued. Try again.', 'problem');
        setSending(false);
      },
    );
  };

  const details = ids.map((run) => progress[run]).filter((d): d is Detail => d !== undefined);
  return { start, busy: sending || active, active, details };
}

// ── the list ──
export function Sets() {
  useScreen('Sets');
  const canEdit = useCanEdit();
  const { data, error, reload } = useData<ShotSet[]>(SETS, sets.list);
  const create = canEdit && (
    <Link className={cn(buttonClass({ variant: 'primary' }), 'gap-2')} href="/sets/new">
      {ICONS.plus}New set
    </Link>
  );

  return (
    <div className="sets" aria-busy={!data && error === null ? true : undefined}>
      <div className="shd">
        <h1>Sets</h1>
        {data && data.length > 0 && create}
      </div>
      {error !== null ? (
        <Problem className="mt-6" error={error} onRetry={() => void reload()} />
      ) : !data ? (
        <Skeleton className="mt-8 h-64" />
      ) : data.length === 0 ? (
        <Empty className="mt-10" action={create}>
          Save the pages you shoot together as a set.
        </Empty>
      ) : (
        <section>
          <div className="shead" aria-hidden="true">
            <span>Name</span>
            <span>Pages</span>
            <span>Variants</span>
            <span>Last run</span>
            <span />
          </div>
          {data.map((set) => (
            <SetRow key={set.id} set={set} canEdit={canEdit} />
          ))}
        </section>
      )}
    </div>
  );
}

function SetRow({ set, canEdit }: { set: ShotSet; canEdit: boolean }) {
  const { start, busy, active, details } = useReshoot(set);
  const widths = [...set.widths].sort((a, b) => b - a);
  return (
    <div className="srow">
      <Link className="sname" href={`/sets/${set.id}`}>
        {set.name}
      </Link>
      <span className="spages num">{pagesOf(set.pages.length)}</span>
      <span className="svar">
        {widths.map((w) => (
          <span key={w} className="tg">
            {w}
          </span>
        ))}
        {set.themes.map((t) => (
          <span key={t} className="tg">
            {t}
          </span>
        ))}
        {set.fullPage && <span className="tg">full page</span>}
        {set.role === 'signed' && <span className="tg">signed in</span>}
      </span>
      {active ? (
        <span className="ticks slast" role="img" aria-label={`${details.filter((d) => isOver(d.run)).length} of ${details.length} pages`}>
          {details.map(({ run }) => (
            <i key={run.id} data-s={run.state === 'queued' ? '' : run.state} />
          ))}
        </span>
      ) : (
        <span className="slast num">{set.lastRunAt ? whenOf(set.lastRunAt) : 'Not shot yet'}</span>
      )}
      <span className="act">
        {canEdit && (
          <Button size="sm" className="gap-2" onClick={start} disabled={busy}>
            {ICONS.again}
            {busy ? 'Shooting' : 'Re-shoot'}
          </Button>
        )}
      </span>
    </div>
  );
}

// ── one set ──
export const GONE = { 'not-found': 'This set no longer exists.' };

export function SetView({ id }: { id: string }) {
  const { go } = useRouter();
  const canEdit = useCanEdit();
  const list = useData<ShotSet[]>(SETS, sets.list);
  const set = list.data?.find((s) => s.id === id);
  const latest = useData<Shot[]>(setShotsKey(set?.name ?? ''), () => (set ? latestOfSet(set) : Promise.resolve([])));
  const { start, busy, active, details } = useReshoot(set);
  const [removing, setRemoving] = useState(false);
  useScreen(set ? set.name : 'Set', id);

  const back = (
    <Link className={cn(buttonClass({ variant: 'ghost' }), '-ml-2 gap-2 px-2.5')} href="/sets">
      {ICONS.back}Sets
    </Link>
  );
  if (list.error !== null || (list.data && !set))
    return (
      <div className="lone grid content-start justify-items-start gap-4">
        <Problem error={list.error ?? 'not-found'} texts={GONE} onRetry={list.error !== null ? () => void list.reload() : undefined} />
        {back}
      </div>
    );
  if (!set)
    return (
      <div className="lone" aria-busy="true">
        <Skeleton className="h-[60dvh] w-full" />
      </div>
    );

  const variants = variantsOf(set);
  const total = set.pages.length * variants.length;
  const shot = details.reduce((n, d) => n + d.shots.length, 0);
  const remove = async () => {
    if (!(await confirm({ title: `Delete the set ${set.name}?`, text: 'Its shots stay in the gallery.', confirmLabel: 'Delete set', danger: true }))) return;
    setRemoving(true);
    sets.remove(set.id).then(
      () => {
        put<ShotSet[]>(SETS, (old) => (old ?? []).filter((s) => s.id !== set.id));
        toast('Set deleted', 'ok');
        go('/sets', { replace: true });
      },
      () => {
        setRemoving(false);
        toast('The set was not deleted. Try again.', 'problem');
      },
    );
  };

  // A run belongs to the page it shoots; two equal pages take the runs in order.
  const left = [...details];
  const pages = set.pages.map((page) => {
    const at = left.findIndex((d) => d.run.product === page.product && d.run.path === page.path);
    return { page, detail: at < 0 ? undefined : left.splice(at, 1)[0] };
  });

  return (
    <div className="viewer">
      <div className="vbar">
        {back}
        <h1>
          <b>{set.name}</b>
        </h1>
        <span className="tags">
          <span className="tg">{pagesOf(set.pages.length)}</span>
          {[...set.widths]
            .sort((a, b) => b - a)
            .map((w) => (
              <span key={w} className="tg">
                {w}
              </span>
            ))}
          {set.themes.map((t) => (
            <span key={t} className="tg">
              {t}
            </span>
          ))}
          {set.fullPage && <span className="tg">full page</span>}
          {set.role === 'signed' && <span className="tg">signed in</span>}
        </span>
        <span className="spacer" />
        {active && (
          <span className="print" role="status">
            {shot} of {total}
          </span>
        )}
        {canEdit && (
          <div className="vact">
            <Button variant="primary" className="gap-2" onClick={start} disabled={busy}>
              {ICONS.again}
              {busy ? 'Shooting' : 'Re-shoot'}
            </Button>
            <Link className={cn(buttonClass(), 'gap-2')} href={`/sets/${set.id}/edit`}>
              {ICONS.edit}Edit
            </Link>
            <Button className="gap-2 hover:border-critical hover:text-critical" onClick={() => void remove()} disabled={removing}>
              {ICONS.trash}Delete
            </Button>
          </div>
        )}
      </div>
      <div className="sheet setsheet">
        {latest.error !== null ? (
          <Problem className="mt-3" error={latest.error} onRetry={() => void latest.reload()} />
        ) : !latest.data ? (
          <>
            <Skeleton className="skel w-full max-w-3xl" />
            <Skeleton className="skel w-full max-w-xl" />
          </>
        ) : (
          <>
            {latest.data.length === 0 && details.length === 0 && (
              <p className="note mt-3 mb-1">{canEdit ? 'No shots yet. Re-shoot fills these frames.' : 'No shots yet.'}</p>
            )}
            <div className="strips">
              {pages.map(({ page, detail }, i) => (
                <PageStrip key={`${pageKey(page)} ${i}`} page={page} variants={variants} latest={latest.data ?? []} detail={detail} full={set.fullPage} />
              ))}
            </div>
          </>
        )}
      </div>
    </div>
  );
}

function PageStrip({ page, variants, latest, detail, full }: { page: SetPage; variants: { theme: Theme; width: number }[]; latest: Shot[]; detail: Detail | undefined; full: boolean }) {
  const live = detail && !isOver(detail.run) ? detail.run.state : null;
  // Two captures run at a time: the first two frames without a new shot show as shooting.
  let running = live === 'running' ? LIMITS.concurrency : 0;
  const mine = (v: { theme: Theme; width: number }) => (s: Shot) => s.product === page.product && s.path === page.path && s.theme === v.theme && s.width === v.width;
  const cells = variants.map((v) => {
    const fresh = detail?.shots.find(mine(v));
    const shot = fresh ?? (live ? undefined : latest.find(mine(v)));
    let state: FrameState = shot ? 'done' : live === 'queued' ? 'queued' : 'missing';
    if (!shot && running > 0) {
      running -= 1;
      state = 'running';
    }
    return { ...v, shot, state };
  });
  const newest = cells.reduce<string | null>((at, c) => (c.shot && (!at || c.shot.createdAt > at) ? c.shot.createdAt : at), null);
  const failed = detail?.run.state === 'failed' ? detail.run : null;
  return (
    <Film className="strip">
      <header className="edge">
        <Target product={page.product} path={page.path} />
        {live ? (
          <StateTag state={live} />
        ) : failed ? (
          <StateTag state="failed" />
        ) : (
          newest && (
            <span className="print">
              {dayOf(newest)} {timeOf(newest)}
            </span>
          )
        )}
        {failed && (
          <RunWhy run={failed} className="runerr" />
        )}
      </header>
      <div className="frames">
        {cells.map((c) => (
          <Frame key={`${c.theme} ${c.width}`} width={c.width} theme={c.theme} shot={c.shot} state={c.state} fullPage={full} />
        ))}
      </div>
    </Film>
  );
}
