import { useEffect, useState } from 'react';
import { isChanged, shots, type Shot, type Source, type Theme } from '../api';
import { load, put, useData } from '../data';
import { galleryFetch, galleryKey, sourceOf } from '../loads';
import { byVariant, dayOf, Film, Frame, lineOf, sameDay, Target, timeOf, variantText } from '../film';
import { Link, useRouter } from '../router';
import { useCanEdit } from '../session';
import { Button, buttonClass, CheckIcon, cn, Empty, Listbox, Problem, Segmented, Skeleton, useScreen } from '../ui';

// Gallery: a contact sheet of pages. One strip of film is one page as it looks now — the newest shot of each
// variant; a day is a heading; the product comes from the rail. Older shots of a page are the viewer's history.

export type Page = { shots: Shot[]; next: string | null };

const href = (q: { product: string; source: string; changed: boolean; theme: string; width: string }) => {
  const p = new URLSearchParams();
  if (q.product) p.set('product', q.product);
  if (q.source) p.set('source', q.source);
  if (q.changed) p.set('changed', '1');
  if (q.theme) p.set('theme', q.theme);
  if (q.width) p.set('width', q.width);
  const s = p.toString();
  return s ? `/gallery?${s}` : '/gallery';
};

export function Gallery() {
  useScreen('Gallery');
  const { location, go } = useRouter();
  // A member sees live shots only: no source to pick, nothing to shoot.
  const canEdit = useCanEdit();
  const params = new URLSearchParams(location.search);
  const q = {
    product: params.get('product') ?? '',
    source: sourceOf(params.get('source')),
    changed: params.get('changed') === '1',
    theme: params.get('theme') ?? '',
    width: params.get('width') ?? '',
  };
  const products = useData('products', shots.products);
  const key = galleryKey(q.product, q.source);
  const page = useData<Page>(key, galleryFetch(q.product, q.source));
  const [more, setMore] = useState<'idle' | 'loading' | 'failed'>('idle');

  // What is cached shows at once; the newest page replaces it when it lands.
  useEffect(() => {
    void load(key, galleryFetch(q.product, q.source));
    setMore('idle');
    // Deps on purpose: `key` is built from q.product and q.source: one fetch per key, not per render of q.
    // oxlint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  const all = page.data?.shots ?? [];
  const widths = [...new Set(all.map((s) => s.width))].sort((a, b) => a - b);
  const fits = (s: Shot) => (!q.theme || s.theme === q.theme) && (!q.width || String(s.width) === q.width);

  const earlier = () => {
    const before = page.data?.next;
    if (!before) return;
    setMore('loading');
    shots.list({ product: q.product || undefined, source: q.source || undefined, before, limit: 60 }).then(
      (next) => {
        put<Page>(key, (old) => ({ shots: [...(old?.shots ?? []), ...next.shots], next: next.next }));
        setMore('idle');
      },
      () => setMore('failed'),
    );
  };

  // Newest first: a page takes the first shot of each variant it meets, so a strip is the page as it looks now.
  const lines = new Map<string, Shot[]>();
  for (const shot of all) {
    const line = lines.get(lineOf(shot)) ?? [];
    lines.set(lineOf(shot), line);
    if (!line.some((s) => s.theme === shot.theme && s.width === shot.width)) line.push(shot);
  }
  const pages = [...lines.values()].filter((line) => !q.changed || line.some(isChanged));
  const shown = pages.map((line) => line.filter(fits)).filter((line) => line.length > 0);
  const days: { day: string; pages: Shot[][] }[] = [];
  for (const line of shown) {
    const day = days.at(-1);
    if (day && sameDay(day.pages[0]![0]!.createdAt, line[0]!.createdAt)) day.pages.push(line);
    else days.push({ day: dayOf(line[0]!.createdAt), pages: [line] });
  }

  const names = [{ value: '', label: 'All products' }, ...(products.data ?? []).map((p) => ({ value: p.id, label: p.name }))];

  return (
    <div className="gal">
      <nav className="rail" aria-label="Products">
        {names.map((p) => (
          <Link key={p.value} className="pl" href={href({ ...q, product: p.value })} aria-current={p.value === q.product ? 'true' : undefined}>
            {p.label}
          </Link>
        ))}
      </nav>
      <div className="gmain">
        <div className="gbar">
          <h1>Gallery</h1>
          <Listbox className="pick" label="Product" value={q.product} onChange={(product) => go(href({ ...q, product }))} options={names} filter="Find a product" />
          <span className="spacer" />
          <button type="button" className="chip conly" aria-pressed={q.changed} onClick={() => go(href({ ...q, changed: !q.changed }), { replace: true })}>
            <CheckIcon />
            Changed
          </button>
          {canEdit && (
            <Segmented
              label="Source"
              className="ssel"
              value={(q.source || 'all') as Source | 'all'}
              onChange={(source) => go(href({ ...q, source: source === 'all' ? '' : source }), { replace: true })}
              options={[
                { value: 'all', label: 'All' },
                { value: 'live', label: 'Live' },
                { value: 'stand', label: 'Stand' },
              ]}
            />
          )}
          <Segmented
            label="Theme"
            className="tsel"
            value={(q.theme || 'both') as Theme | 'both'}
            onChange={(theme) => go(href({ ...q, theme: theme === 'both' ? '' : theme }), { replace: true })}
            options={[
              { value: 'both', label: 'Both' },
              { value: 'light', label: 'Light' },
              { value: 'dark', label: 'Dark' },
            ]}
          />
          <Listbox
            className="wsel"
            label="Width"
            value={q.width}
            onChange={(width) => go(href({ ...q, width }), { replace: true })}
            options={[{ value: '', label: 'All widths' }, ...[...new Set([...widths, ...(q.width ? [Number(q.width)] : [])])].map((w) => ({ value: String(w), label: String(w) }))]}
          />
        </div>

        {page.error !== null ? (
          <Problem className="mt-6" error={page.error} onRetry={() => void page.reload()} />
        ) : !page.data ? (
          <div className="sheet" aria-busy="true">
            <Skeleton className="skel mt-10 w-full max-w-3xl" />
            <Skeleton className="skel w-full max-w-xl" />
          </div>
        ) : all.length === 0 && q.source ? (
          <Empty className="mt-10" action={<Button onClick={() => go(href({ ...q, source: '' }), { replace: true })}>Show all sources</Button>}>
            {q.source === 'stand' ? 'No stand shots here yet.' : 'No live shots here yet.'}
          </Empty>
        ) : all.length === 0 ? (
          <Empty
            className="mt-10"
            action={
              canEdit && (
                <Link className={buttonClass({ variant: 'primary' })} href="/">
                  Shoot a page
                </Link>
              )
            }
          >
            {canEdit ? 'Shots you take appear here.' : 'No shots here yet.'}
          </Empty>
        ) : pages.length === 0 ? (
          <Empty className="mt-10" action={<Button onClick={() => go(href({ ...q, changed: false }), { replace: true })}>Show all pages</Button>}>
            No page here differs from its shot before.
          </Empty>
        ) : shown.length === 0 ? (
          <Empty className="mt-10" action={<Button onClick={() => go(href({ ...q, theme: '', width: '' }), { replace: true })}>Show every theme and width</Button>}>
            No shots with this theme and width.
          </Empty>
        ) : (
          <div className="sheet">
            {days.map(({ day, pages: lines }) => (
              <section key={lineOf(lines[0]![0]!)}>
                <h2 className="day">{day}</h2>
                <div className="strips">
                  {lines.map((line) => (
                    <Strip key={lineOf(line[0]!)} line={line} />
                  ))}
                </div>
              </section>
            ))}
          </div>
        )}

        {page.data?.next && all.length > 0 && (
          <>
            <Button className={cn('more')} onClick={earlier} disabled={more === 'loading'}>
              {more === 'loading' ? 'Loading' : 'Show earlier'}
            </Button>
            {more === 'failed' && <Problem className="mt-3" error="network" onRetry={earlier} />}
          </>
        )}
      </div>
    </div>
  );
}

function Strip({ line }: { line: Shot[] }) {
  const first = line[0]!;
  return (
    <Film className="strip">
      <header className="edge">
        <Target product={first.product} path={first.path} />
        <span className="print">{timeOf(first.createdAt)}</span>
        {first.role === 'signed' && <span className="print">signed in</span>}
        {first.source === 'stand' && <span className="print">stand{first.set ? ` ${first.set}` : ''}</span>}
        {variantText(first.variant) && <span className="print">{variantText(first.variant)}</span>}
      </header>
      <div className="frames">
        {[...line].sort(byVariant).map((shot) => (
          <Frame key={shot.id} width={shot.width} theme={shot.theme} shot={shot} state="done" />
        ))}
      </div>
    </Film>
  );
}
