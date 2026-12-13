import { useState } from 'react';
import { shots, type Run, type ShootRequest, type Shot } from '../api';
import { load, peek, put, useData } from '../data';
import { RUNS, runsFetch } from '../loads';
import { RunWhy, StateTag, Target, tookOf, variantsOf, whenOf, ICONS } from '../film';
import { Link } from '../router';
import { Button, buttonClass, Empty, Problem, Skeleton, toast, useScreen } from '../ui';

// Queue: what waits and runs now, then what finished, with the reason of a failure in one plain line.

const isActive = (run: Run) => run.state === 'queued' || run.state === 'running';
// Finished runs on the screen at once; the rest come a page at a time.
const PAGE = 50;

const askedBy = (askedBy: string, me: string): string =>
  askedBy === `owner:${me}` ? 'you' : askedBy === 'key:cli' ? 'API key' : askedBy === 'key:mcp' ? 'MCP' : askedBy.startsWith('owner:') ? 'owner' : askedBy;

export function Queue({ me }: { me: string }) {
  const [shown, setShown] = useState(PAGE);
  useScreen('Queue');
  const busy = (peek<Run[]>(RUNS) ?? []).some(isActive);
  const { data, error, reload } = useData<Run[]>(RUNS, runsFetch, busy ? 2000 : 8000);

  if (error !== null)
    return (
      <div className="queue">
        <h1>Queue</h1>
        <Problem className="mt-6" error={error} onRetry={() => void reload()} />
      </div>
    );
  if (!data)
    return (
      <div className="queue" aria-busy="true">
        <h1>Queue</h1>
        <Skeleton className="mt-8 h-64" />
      </div>
    );

  // Running above waiting, each oldest first: the order they will finish in.
  const now = data.filter(isActive).sort((a, b) => (a.state === b.state ? a.createdAt.localeCompare(b.createdAt) : a.state === 'running' ? -1 : 1));
  const finished = data.filter((run) => !isActive(run));
  const head = (
    <div className="qhead" aria-hidden="true">
      <span>State</span>
      <span>Page</span>
      <span>Frames</span>
      <span>Asked by</span>
      <span>Started</span>
      <span>Took</span>
      <span />
    </div>
  );

  return (
    <div className="queue">
      <h1>Queue</h1>
      {data.length === 0 && (
        <Empty
          className="mt-10"
          action={
            <Link className={buttonClass({ variant: 'primary' })} href="/">
              Shoot a page
            </Link>
          }
        >
          Runs you start appear here.
        </Empty>
      )}
      {now.length > 0 && (
        <section>
          <h2>Now</h2>
          {head}
          {now.map((run) => (
            <Row key={run.id} run={run} me={me} />
          ))}
          {finished.length > shown && (
            <Button className="more" onClick={() => setShown(shown + PAGE)}>
              Show more
            </Button>
          )}
        </section>
      )}
      {finished.length > 0 && (
        <section>
          <h2>Finished</h2>
          {now.length === 0 && head}
          {finished.slice(0, shown).map((run) => (
            <Row key={run.id} run={run} me={me} />
          ))}
        </section>
      )}
    </div>
  );
}

function Row({ run, me }: { run: Run; me: string }) {
  const active = isActive(run);
  const [sending, setSending] = useState(false);
  // Progress of a live run comes from its own route; a finished row needs no request.
  const detail = useData<{ run: Run; shots: Shot[] } | null>(`run:${run.id}`, () => (active ? shots.run(run.id) : Promise.resolve(null)), active ? 1000 : null).data;
  const imported = 'imported' in run.request;
  const total = imported ? 1 : variantsOf(run.request).length;
  const done = run.state === 'done' ? total : (detail?.shots.length ?? 0);
  const running = run.state === 'running' ? Math.min(2, total - done) : 0;

  const again = () => {
    setSending(true);
    shots.shoot(run.request as ShootRequest).then(
      (next) => {
        put<Run[]>(RUNS, (old) => [next, ...(old ?? [])]);
        void load(RUNS, runsFetch);
        toast('Queued again', 'ok');
        setSending(false);
      },
      () => {
        toast('The run was not queued. Try again.', 'problem');
        setSending(false);
      },
    );
  };

  return (
    <div className="qrow arrive" data-s={run.state}>
      <StateTag state={run.state} />
      <div className="qt">
        <Link href={`/gallery?product=${encodeURIComponent(run.product)}`}>
          <Target product={run.product} path={run.path} />
        </Link>
        {run.state === 'failed' && (
          <RunWhy run={run} className="err" />
        )}
      </div>
      <span className="ticks" role="img" aria-label={`${done} of ${total} frames`}>
        {Array.from({ length: total }, (_, i) => (
          <i key={i} data-s={i < done ? 'done' : i < done + running ? 'running' : run.state === 'failed' ? 'failed' : ''} />
        ))}
      </span>
      <span className="who">{askedBy(run.askedBy, me)}</span>
      <span className="num at">{whenOf(run.startedAt ?? run.createdAt)}</span>
      <span className="num took">{tookOf(run)}</span>
      <span className="act">
        {run.state === 'failed' && !imported && (
          <Button size="sm" className="gap-2" onClick={again} disabled={sending}>
            {ICONS.again}Shoot again
          </Button>
        )}
      </span>
    </div>
  );
}
