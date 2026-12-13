import { useEffect, useId, useState } from 'react';
import { sets, shots, type Product, type Role, type SetBody, type SetPage, type ShotSet, type Theme } from '../api';
import { drop, put, useData } from '../data';
import { SETS, setShotsKey } from '../loads';
import { Film, frames, ICONS, Target, variantsOf } from '../film';
import { Link, useRouter } from '../router';
import { Button, buttonClass, ChevronIcon, CloseIcon, cn, Input, Listbox, Problem, Segmented, Skeleton, Switch, toast, useScreen } from '../ui';
import { GONE } from './sets';
import { PRESETS, Rows, ThemeChips, WidthPicker } from './variants';

// The set editor: the Shoot form with a list of pages. A new set at /sets/new, an existing one at /sets/<id>/edit.

const NAME = /^[a-z0-9][a-z0-9-]{0,40}$/;
const PAGES_MAX = 40;

/** A page in the editor: `uid` keeps its row while the path is typed. */
type Row = SetPage & { uid: number };
let serial = 0;
const rowOf = (page: SetPage): Row => ({ ...page, uid: ++serial });
const pageOf = ({ uid: _uid, ...page }: Row): SetPage => page;

interface Form {
  name: string;
  pages: Row[];
  themes: Theme[];
  widths: number[];
  custom: number[];
  full: boolean;
  role: Role;
}
const BLANK: Form = { name: '', pages: [], themes: ['light', 'dark'], widths: [390, 1440], custom: [], full: false, role: 'anon' };
const formOf = (set: ShotSet): Form => ({
  name: set.name,
  pages: set.pages.map(rowOf),
  themes: set.themes,
  widths: set.widths,
  custom: set.widths.filter((w) => !PRESETS.some((p) => p.width === w)),
  full: set.fullPage,
  role: set.role,
});

const SAVE_REFUSED: Record<string, string> = {
  NAME_TAKEN: 'Another set has this name.',
  UNKNOWN_HOST: 'A page is on a host that is not registered.',
  BAD_REQUEST: 'The server refused this set. Check the name, the paths and the widths.',
  FORBIDDEN: 'This account cannot edit sets.',
  'not-found': 'This set no longer exists.',
};

export function SetEditor({ id }: { id: string | null }) {
  const list = useData<ShotSet[]>(SETS, sets.list);
  const original = id === null ? null : list.data?.find((s) => s.id === id);
  useScreen(id === null ? 'New set' : 'Edit set', id);

  if (id !== null && (list.error !== null || (list.data && !original)))
    return (
      <div className="lone grid content-start justify-items-start gap-4">
        <Problem error={list.error ?? 'not-found'} texts={GONE} onRetry={list.error !== null ? () => void list.reload() : undefined} />
        <Link className={buttonClass()} href="/sets">
          {ICONS.back}Sets
        </Link>
      </div>
    );
  if (id !== null && !original)
    return (
      <div className="lone" aria-busy="true">
        <Skeleton className="h-[60dvh] w-full" />
      </div>
    );
  return <EditorForm key={id ?? 'new'} original={original ?? null} />;
}

function EditorForm({ original }: { original: ShotSet | null }) {
  const { go } = useRouter();
  const products = useData('products', shots.products);
  const [form, setForm] = useState<Form>(() => (original ? formOf(original) : BLANK));
  const [product, setProduct] = useState('');
  const [path, setPath] = useState('/');
  const [saving, setSaving] = useState(false);
  const [refusal, setRefusal] = useState<unknown>(null);
  const ids = { name: useId(), nameError: useId(), path: useId() };
  const set = (patch: Partial<Form>) => setForm((old) => ({ ...old, ...patch }));

  const list: Product[] = products.data ?? [];
  useEffect(() => {
    if (list.length > 0 && !list.some((p) => p.id === product)) setProduct(list[0]!.id);
    // Deps on purpose: only a new product list may reset the choice; reacting to `product` would undo the person's pick.
    // oxlint-disable-next-line react-hooks/exhaustive-deps
  }, [products.data]);

  const badName = form.name !== '' && !NAME.test(form.name);
  const widths = [...form.widths].sort((a, b) => b - a);
  const variants = variantsOf({ themes: form.themes, widths });
  const count = form.pages.length * variants.length;
  const canSign = form.pages.length > 0 && form.pages.every((page) => list.find((p) => p.id === page.product)?.signed === true);
  const role: Role = canSign ? form.role : 'anon';
  const full = form.pages.length >= PAGES_MAX;
  const canAdd = Boolean(product) && path.startsWith('/') && !full && !form.pages.some((p) => p.product === product && p.path === path);
  // A path typed in place: it starts with a slash and no other row has it.
  const badRow = (row: Row) => !row.path.startsWith('/') || form.pages.some((p) => p !== row && p.product === row.product && p.path === row.path);
  const why = !NAME.test(form.name)
    ? 'Name the set first'
    : form.pages.length === 0
      ? 'Add a page first'
      : form.pages.some(badRow)
        ? 'Fix the marked paths first'
        : variants.length === 0
          ? 'Pick a theme and a width first'
          : null;
  const ready = !why && !saving;
  const home = original ? `/sets/${original.id}` : '/sets';

  const add = () => {
    if (!canAdd) return;
    set({ pages: [...form.pages, rowOf({ product, path })] });
    setPath('/');
  };
  const move = (from: number, to: number) => {
    const pages = [...form.pages];
    const [page] = pages.splice(from, 1);
    pages.splice(to, 0, page!);
    set({ pages });
  };

  const save = () => {
    if (!ready) return;
    const body: SetBody = { name: form.name, pages: form.pages.map(pageOf), themes: form.themes, widths, fullPage: form.full, role };
    setSaving(true);
    setRefusal(null);
    (original ? sets.update(original.id, body) : sets.create(body)).then(
      (saved) => {
        put<ShotSet[]>(SETS, (old) => [...(old ?? []).filter((s) => s.id !== saved.id), saved].sort((a, b) => a.name.localeCompare(b.name)));
        if (original && original.name !== saved.name) drop(setShotsKey(original.name));
        drop(setShotsKey(saved.name));
        toast('Set saved', 'ok');
        go(`/sets/${saved.id}`, { replace: true });
      },
      (error: unknown) => {
        setRefusal(error);
        setSaving(false);
      },
    );
  };

  return (
    <div className="shoot">
      <form
        className="form"
        onSubmit={(event) => {
          event.preventDefault();
          save();
        }}
      >
        <h1>{original ? 'Edit set' : 'New set'}</h1>
        <div className="f">
          <label htmlFor={ids.name}>Name</label>
          <Input
            id={ids.name}
            value={form.name}
            onChange={(e) => set({ name: e.target.value })}
            spellCheck={false}
            autoCapitalize="none"
            autoComplete="off"
            placeholder="shop-showcase"
            aria-invalid={badName || undefined}
            aria-describedby={badName ? ids.nameError : undefined}
          />
          {badName && (
            <p id={ids.nameError} role="alert" className="ferr">
              A name is lowercase letters, digits and hyphens, 41 characters at most.
            </p>
          )}
        </div>

        <div className="f">
          <span className="lbl">Pages</span>
          {form.pages.length > 0 && (
            <ol className="pgs" aria-label="Pages">
              {form.pages.map((page, i) => {
                const label = `${page.product} ${page.path}`;
                return (
                  <li key={page.uid} className="pg">
                    <b>{page.product}</b>
                    <Input
                      size="sm"
                      className="pgpath"
                      aria-label={`Path of ${page.product}`}
                      aria-invalid={badRow(page) || undefined}
                      value={page.path}
                      onChange={(e) => set({ pages: form.pages.map((p) => (p === page ? { ...p, path: e.target.value } : p)) })}
                      spellCheck={false}
                      autoCapitalize="none"
                    />
                    <Button variant="ghost" size="sm" className="px-0 w-8" aria-label={`Move ${label} up`} disabled={i === 0} onClick={() => move(i, i - 1)}>
                      <ChevronIcon className="rotate-180" />
                    </Button>
                    <Button variant="ghost" size="sm" className="px-0 w-8" aria-label={`Move ${label} down`} disabled={i === form.pages.length - 1} onClick={() => move(i, i + 1)}>
                      <ChevronIcon />
                    </Button>
                    <Button variant="ghost" size="sm" className="px-0 w-8 hover:text-critical" aria-label={`Remove ${label}`} onClick={() => set({ pages: form.pages.filter((_, at) => at !== i) })}>
                      <CloseIcon />
                    </Button>
                  </li>
                );
              })}
            </ol>
          )}
          {products.error !== null ? (
            <Problem error={products.error} onRetry={() => void products.reload()} />
          ) : (
            <>
              <div className="two">
                <div className="f">
                  <span className="lbl">Product</span>
                  <Listbox label="Product" value={product} onChange={setProduct} options={list.map((p) => ({ value: p.id, label: p.name }))} filter="Find a product" placeholder="Pick a product" />
                </div>
                <div className="f">
                  <label htmlFor={ids.path}>Path</label>
                  <Input
                    id={ids.path}
                    value={path}
                    onChange={(e) => setPath(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key !== 'Enter') return;
                      e.preventDefault();
                      add();
                    }}
                    spellCheck={false}
                    autoCapitalize="none"
                    placeholder="/"
                  />
                </div>
              </div>
              <Button className="gap-2" onClick={add} disabled={!canAdd}>
                {ICONS.plus}Add page
              </Button>
              {full && <p className="note">Forty pages at most.</p>}
            </>
          )}
        </div>

        <ThemeChips value={form.themes} onChange={(themes) => set({ themes })} />
        <WidthPicker widths={form.widths} custom={form.custom} onChange={set} />

        <div className="f">
          <span className="lbl">Role</span>
          <Segmented
            label="Role"
            className="seg-fit"
            value={role}
            onChange={(next) => set({ role: next })}
            options={[
              { value: 'anon', label: 'Anonymous' },
              { value: 'signed', label: 'Signed in', disabled: !canSign },
            ]}
          />
          {!canSign && form.pages.length > 0 && <p className="note">Signed-in shots need the robot account on every product of the set.</p>}
        </div>

        <Switch checked={form.full} onChange={(e) => set({ full: e.target.checked })}>
          Full page
        </Switch>

        <div className="savebar">
          <Button type="submit" variant="primary" size="lg" className="go" reason={why} disabled={saving}>
            {saving ? 'Saving' : 'Save set'}
          </Button>
          <Link className={cn(buttonClass({ variant: 'ghost', size: 'lg' }), 'h-[54px]')} href={home}>
            Cancel
          </Link>
        </div>
        {refusal !== null && <Problem error={refusal} texts={SAVE_REFUSED} />}
      </form>

      <section className="lighttable" aria-label="Frames">
        {count > 0 && <p className="print">{frames(count)} a run</p>}
        {form.pages.map((page) => (
          <Film key={page.uid} className="runb arrive" data-s="plan">
            <header className="runhd">
              <Target product={page.product} path={page.path} />
            </header>
            <Rows variants={variants} shotsOfRun={[]} state="plan" full={form.full} />
          </Film>
        ))}
        {form.pages.length === 0 && <p className="note">Pages you add lie here as frames.</p>}
      </section>
    </div>
  );
}
