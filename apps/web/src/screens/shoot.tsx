import { useEffect, useId, useMemo, useState } from 'react';
import { LIMITS, shots, type Product, type Role, type Run, type Shot, type ShootRequest, type Theme } from '../api';
import { peek, put, useData } from '../data';
import { FORM_KEY as KEY, pathsFetch, pathsKey } from '../loads';
import { Film, frames, RunWhy, StateTag, Target, tookOf, variantsOf } from '../film';
import { Button, errorCode, Input, Listbox, Problem, Segmented, Switch, useScreen } from '../ui';
import { isWidth, Rows, ThemeChips, WidthPicker } from './variants';

// Shoot: the request on the left, the film on the right. The frames a request will make lie on the film as
// outlines before the first shot, and each run of this sitting stays above the older ones.

interface Form {
  mode: 'page' | 'url';
  product: string;
  path: string;
  url: string;
  themes: Theme[];
  /** Selected widths. */
  widths: number[];
  /** Widths typed by hand; each stays as its own chip. */
  custom: number[];
  full: boolean;
  role: Role;
}
const FIRST: Form = { mode: 'page', product: '', path: '/', url: '', themes: ['light', 'dark'], widths: [390, 1440], custom: [], full: false, role: 'anon' };

function remembered(): Form {
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) ?? 'null') as Partial<Form> | null;
    if (!saved || typeof saved !== 'object') return FIRST;
    const list = (v: unknown) => (Array.isArray(v) ? v.filter(isWidth) : []);
    return {
      mode: saved.mode === 'url' ? 'url' : 'page',
      product: typeof saved.product === 'string' ? saved.product : '',
      path: typeof saved.path === 'string' ? saved.path : '/',
      url: typeof saved.url === 'string' ? saved.url : '',
      themes: (['light', 'dark'] as const).filter((t) => (Array.isArray(saved.themes) ? saved.themes : FIRST.themes).includes(t)),
      widths: list(saved.widths).slice(0, LIMITS.widths),
      custom: list(saved.custom).slice(0, 12),
      full: saved.full === true,
      role: saved.role === 'signed' ? 'signed' : 'anon',
    };
  } catch {
    return FIRST;
  }
}

const REFUSED: Record<string, string> = {
  UNKNOWN_HOST: 'This host is not registered.',
  BAD_SCHEME: 'The address must start with https://.',
  BAD_REQUEST: 'The server refused this request. Check the path and the widths.',
  QUEUE_FULL: 'The queue is full. Try again when it clears.',
};

export const RUNS_KEY = 'shoot:runs';
type Detail = { run: Run; shots: Shot[] };

export function Shoot() {
  useScreen('Shoot');
  const products = useData('products', shots.products);
  const [form, setForm] = useState(remembered);
  const [sending, setSending] = useState(false);
  const [refusal, setRefusal] = useState<unknown>(null);
  const [flash, setFlash] = useState(0);
  const runs = useData<string[]>(RUNS_KEY, () => Promise.resolve([])).data ?? [];
  const ids = { path: useId(), url: useId() };

  const set = (patch: Partial<Form>) =>
    setForm((old) => {
      const next = { ...old, ...patch };
      try {
        localStorage.setItem(KEY, JSON.stringify(next));
      } catch {
        // Private mode: the form simply starts over next time.
      }
      return next;
    });

  const list = products.data ?? [];
  // The first product once the list is here, unless the remembered one still exists.
  useEffect(() => {
    if (list.length > 0 && !list.some((p) => p.id === form.product)) set({ product: list[0]!.id });
    // Deps on purpose: only a new product list may reset the choice; reacting to the form would undo the person's pick.
    // oxlint-disable-next-line react-hooks/exhaustive-deps
  }, [products.data]);

  const product: Product | undefined = useMemo(() => {
    if (form.mode === 'page') return list.find((p) => p.id === form.product);
    try {
      const host = new URL(form.url).hostname.toLowerCase();
      return list.find((p) => p.hosts.includes(host));
    } catch {
      return undefined;
    }
    // Deps on purpose: the fields this reads, not the whole `form` object, which changes on every keystroke elsewhere.
    // oxlint-disable-next-line react-hooks/exhaustive-deps
  }, [form.mode, form.product, form.url, products.data]);

  const pageProduct = form.mode === 'page' ? (product?.id ?? '') : '';
  const paths = (useData<string[]>(pathsKey(pageProduct), () => (pageProduct ? pathsFetch(pageProduct)() : Promise.resolve([]))).data ?? []).filter((path) => path !== form.path);
  const canSign = product?.signed === true;
  const role: Role = canSign ? form.role : 'anon';
  const widths = [...form.widths].sort((a, b) => b - a);
  const count = form.themes.length * widths.length;
  const target = form.mode === 'page' ? Boolean(product) && form.path.startsWith('/') : form.url.startsWith('https://');
  const address = form.mode === 'page' && product?.hosts[0] ? `https://${product.hosts[0]}${form.path}` : null;

  const shoot = () => {
    if (!target || count === 0 || sending) return;
    const base: ShootRequest = { themes: form.themes, widths, fullPage: form.full, role };
    const request: ShootRequest = form.mode === 'page' ? { ...base, product: form.product, path: form.path } : { ...base, url: form.url };
    setSending(true);
    setRefusal(null);
    setFlash((n) => n + 1);
    shots.shoot(request).then(
      (run) => {
        put<Detail>(`run:${run.id}`, { run, shots: [] });
        put<string[]>(RUNS_KEY, (old) => [run.id, ...(old ?? [])].slice(0, 12));
        setSending(false);
      },
      (error: unknown) => {
        setRefusal(error);
        setSending(false);
      },
    );
  };

  return (
    <div className="shoot">
      <form
        className="form"
        onSubmit={(event) => {
          event.preventDefault();
          shoot();
        }}
      >
        <h1>Shoot</h1>
        <Segmented
          label="Target"
          className="seg-fit self-start"
          value={form.mode}
          onChange={(mode) => set({ mode })}
          options={[
            { value: 'page', label: 'Product page' },
            { value: 'url', label: 'Address' },
          ]}
        />
        {products.error !== null ? (
          <Problem error={products.error} onRetry={() => void products.reload()} />
        ) : form.mode === 'page' ? (
          <>
            <div className="two">
              <div className="f">
                <span className="lbl">Product</span>
                <Listbox
                  label="Product"
                  value={form.product}
                  onChange={(id) => set({ product: id })}
                  options={list.map((p) => ({ value: p.id, label: p.name }))}
                  filter="Find a product"
                  placeholder="Pick a product"
                />
              </div>
              <div className="f">
                <label htmlFor={ids.path}>Path</label>
                <Input id={ids.path} value={form.path} onChange={(e) => set({ path: e.target.value })} spellCheck={false} autoCapitalize="none" placeholder="/" />
              </div>
            </div>
            <div className="recent" role="group" aria-label="Recent paths">
              {paths.map((path) => (
                <button key={path} type="button" className="rc" onClick={() => set({ path })}>
                  {path}
                </button>
              ))}
            </div>
            {address && <p className="url">{address}</p>}
          </>
        ) : (
          <div className="f">
            <label htmlFor={ids.url}>Address</label>
            <Input id={ids.url} type="url" value={form.url} onChange={(e) => set({ url: e.target.value })} spellCheck={false} autoCapitalize="none" placeholder="https://" />
          </div>
        )}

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
          {!canSign && <p className="note">{product ? `The robot account is not set up for ${product.name} yet.` : 'Signed-in shots need a product with the robot account.'}</p>}
        </div>

        <Switch checked={form.full} onChange={(e) => set({ full: e.target.checked })}>
          Full page
        </Switch>

        <Button
          type="submit"
          variant="primary"
          size="lg"
          className="go"
          reason={!target ? (form.mode === 'page' ? 'Choose a product and a path first' : 'Enter an https:// address first') : count === 0 ? 'Pick a theme and a width first' : null}
          disabled={sending}
        >
          {sending ? 'Shooting' : count > 0 ? `Shoot ${frames(count)}` : 'Shoot'}
        </Button>
        {refusal !== null && <Problem error={refusal} texts={REFUSED} text={REFUSED[errorCode(refusal)]} />}
      </form>

      <section className="lighttable" aria-label="Frames">
        {flash > 0 && <i key={flash} className="flashlayer" />}
        {runs.map((id) => (
          <RunBlock key={id} id={id} />
        ))}
        {runs.length === 0 && count > 0 && (
          <Film className="runb" data-s="plan">
            <header className="runhd">
              {product && form.mode === 'page' ? <Target product={product.id} path={form.path} /> : <span className="tgt">{form.mode === 'url' ? form.url : ''}</span>}
            </header>
            <Rows variants={variantsOf({ themes: form.themes, widths })} shotsOfRun={[]} state="plan" full={form.full} />
          </Film>
        )}
      </section>
    </div>
  );
}

function RunBlock({ id }: { id: string }) {
  const known = peek<Detail>(`run:${id}`);
  const active = !known || known.run.state === 'queued' || known.run.state === 'running';
  const { data } = useData<Detail>(`run:${id}`, () => shots.run(id), active ? 1000 : null);
  if (!data) return null;
  const { run } = data;
  const variants = variantsOf(run.request);
  return (
    <Film className="runb arrive" data-s={run.state}>
      <header className="runhd">
        <StateTag state={run.state} />
        <Target product={run.product} path={run.path} />
        <span className="took print">{run.state === 'done' ? `${frames(data.shots.length)} in ${tookOf(run)}` : run.state === 'failed' ? '' : `${data.shots.length} of ${variants.length}`}</span>
        {run.state === 'failed' && (
          <RunWhy run={run} className="runerr" />
        )}
      </header>
      <Rows variants={variants} shotsOfRun={data.shots} state={run.state} full={'fullPage' in run.request && run.request.fullPage === true} />
    </Film>
  );
}
