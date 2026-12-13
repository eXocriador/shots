import { Suspense, useEffect, useState, type ReactNode } from 'react';
import { account, api, isAdmin, shots, type Me, type Run } from './api';
import { drop, useData } from './data';
import { ICONS, SHOOT_ICON } from './film';
import { Link, RouterProvider, useRouter } from './router';
import { readOnly, screenOf } from './routes';
import { Account, Gallery, preloadSections, Queue, ready, SetEditor, Sets, SetView, Shoot, Viewer } from './screens';
import { LevelContext } from './session';
import { buttonClass, cn, Confirmer, ErrorBoundary, Problem, SignInForm, SkipLink, ThemeToggle, Toaster, Tooltip, useScreen } from './ui';

const TITLE = 'shots';

const REFUSALS: Record<string, string> = {
  signed_out: 'You are signed out.',
  no_access: 'This account is not let in.',
  access_denied: 'This account is not let in.',
  unavailable: 'The sign-in service is not answering. Try again in a few minutes.',
};

export function App({ me: first, error }: { me: Me | null; error?: unknown }) {
  const [me, setMe] = useState(first);
  const [problem, setProblem] = useState<unknown>(error ?? null);
  const reload = () => api.me().then(setMe, setProblem);

  if (!me || problem !== null) return <Silent problem={problem} />;
  if (!me.user) return <SignIn me={me} onSignedIn={reload} />;

  const signOut = () =>
    void account.signOut().then(() => {
      // With a provider the sign-out lands on its own page, not on a page of this product.
      if (me.account) return window.location.assign(me.account);
      drop('');
      window.history.replaceState(null, '', me.auth.mode === 'oidc' ? '/?reason=signed_out' : '/');
      return reload();
    }, setProblem);

  return (
    <RouterProvider needs={ready}>
      <Shell user={me.user} onSignOut={signOut} onSessionLost={() => void reload()} />
    </RouterProvider>
  );
}

const NAV = [
  { href: '/', name: 'shoot', label: 'Shoot', icon: SHOOT_ICON },
  { href: '/gallery', name: 'gallery', label: 'Gallery', icon: ICONS.gallery },
  { href: '/sets', name: 'sets', label: 'Sets', icon: ICONS.sets },
  { href: '/queue', name: 'queue', label: 'Queue', icon: ICONS.queue },
] as const;

function Shell({ user, onSignOut, onSessionLost }: { user: NonNullable<Me['user']>; onSignOut: () => void; onSessionLost: () => void }) {
  const { location, pending, slow, go } = useRouter();
  const screen = screenOf(location.path);
  // The nav answers a click at once, before the next screen has its data.
  const aim = screenOf((pending ?? location).path);
  const current = aim?.name === 'viewer' ? 'gallery' : aim?.name === 'set' || aim?.name === 'set-edit' ? 'sets' : aim?.name;
  // A member only reads the gallery: no screen that shoots or edits, and no poll the server would refuse.
  const member = !isAdmin(user.level);
  const waiting = useData<Run[]>(member ? 'runs:none' : 'runs:active', () => (member ? Promise.resolve([]) : shots.runs({ active: true, limit: 100 })), member ? null : 3000).data?.length ?? 0;
  const away = member && !readOnly(screen);
  useEffect(() => {
    // After the first frame, when the network is free: a click on a section then waits only for its data.
    const timer = setTimeout(() => preloadSections(member), 1500);
    return () => clearTimeout(timer);
  }, [member]);
  useEffect(() => {
    if (away) go('/gallery', { replace: true });
  }, [away, go]);

  const links = NAV.filter((item) => !member || item.name === 'gallery').map((item) => (
    <Link key={item.name} href={item.href} className="nl" aria-current={current === item.name ? 'page' : undefined}>
      {item.icon}
      <span>{item.label}</span>
      {item.name === 'queue' && waiting > 0 && (
        <b className="cnt" aria-label={`${waiting} active`}>
          {waiting}
        </b>
      )}
    </Link>
  ));

  return (
    <LevelContext value={user.level}>
      <div className="app" data-level={member ? 'member' : undefined}>
        <SkipLink />
        <header className="hd">
          <Link className="mark" href={member ? '/gallery' : '/'}>
            {SHOOT_ICON}
            {TITLE}
          </Link>
          <nav className="nav" aria-label="Sections">
            {links}
          </nav>
          <span className="spacer" />
          <ThemeToggle />
          <Tooltip text={user.email}>
            <Link className="me" href="/account" aria-label="Account" aria-current={current === 'account' ? 'page' : undefined}>
              {user.email.slice(0, 1)}
            </Link>
          </Tooltip>
          {slow && <i className="wait" />}
        </header>
        {/* Inside the viewer a switch of shot replays the picture alone. */}
        <main id="main" key={screen?.name === 'viewer' ? 'viewer' : location.path} className="main animate-screen">
          <ErrorBoundary resetKey={location.path}>
            {/* A switch waits for the screen's chunk (`ready`); this only holds the header if one ever arrives late. */}
            <Suspense>
            {away ? null : !screen ? (
              <Lost home={member ? '/gallery' : '/'} />
            ) : screen.name === 'sets' ? (
              <Sets />
            ) : screen.name === 'set' ? (
              <SetView id={screen.id} />
            ) : screen.name === 'set-edit' ? (
              <SetEditor id={screen.id} />
            ) : screen.name === 'shoot' ? (
              <Shoot />
            ) : screen.name === 'gallery' ? (
              <Gallery />
            ) : screen.name === 'queue' ? (
              <Queue me={user.id} />
            ) : screen.name === 'viewer' ? (
              <Viewer id={screen.id} />
            ) : (
              <Account user={user} onSignOut={onSignOut} onSessionLost={onSessionLost} />
            )}
            </Suspense>
          </ErrorBoundary>
        </main>
        {!member && (
          <nav className="tabbar" aria-label="Sections">
            {links}
          </nav>
        )}
        <Confirmer />
        <Toaster />
      </div>
    </LevelContext>
  );
}

function Silent({ problem }: { problem: unknown }) {
  useScreen('');
  return (
    <Page title={TITLE}>
      <Problem error={problem} onRetry={() => window.location.reload()} />
    </Page>
  );
}

// With a provider and nothing to explain: straight to its sign-in page, nothing drawn on the way. A refusal or a
// sign-out stays here and waits for a click, so it never loops. Token mode has its form.
function SignIn({ me, onSignedIn }: { me: Me; onSignedIn: () => void }) {
  const reason = new URLSearchParams(window.location.search).get('reason');
  const refusal = me.signIn === 'unavailable' ? REFUSALS.unavailable : reason ? (REFUSALS[reason] ?? 'Sign-in did not finish. Try again.') : null;
  const here = new URL(window.location.href);
  here.searchParams.delete('reason');
  here.searchParams.delete('login');
  const returnTo = here.pathname + here.search;
  const handOver = me.auth.mode === 'oidc' && !refusal ? `${me.auth.start}?rd=${encodeURIComponent(returnTo)}` : null;
  useEffect(() => {
    if (handOver) window.location.replace(handOver);
  }, [handOver]);
  useScreen(handOver ? '' : 'Sign in');
  if (handOver) return null;
  return (
    <Page title={TITLE}>
      <p className="text-pretty text-ink-secondary">
        {me.auth.mode === 'token' ? 'Sign in with the admin token of this server.' : 'Sign in with your account; the administrator lets people in.'}
      </p>
      {refusal && (
        <p role={reason === 'signed_out' ? undefined : 'alert'} className={cn('text-sm', reason === 'signed_out' ? 'text-ink-secondary' : 'text-critical')}>
          {refusal}
        </p>
      )}
      <SignInForm info={me.auth} signIn={account.signIn} onSignedIn={onSignedIn} returnTo={returnTo} />
      <a href="/third-party-licenses.txt" className="justify-self-start text-sm text-ink-tertiary underline-offset-4 transition-colors hover:text-ink hover:underline">
        Licences
      </a>
    </Page>
  );
}

// A path no screen draws, reached inside the app.
function Lost({ home }: { home: string }) {
  useScreen('Not found');
  return (
    <div className="lone grid content-start justify-items-start gap-4">
      <h1>Nothing lives here</h1>
      <p className="text-pretty text-ink-secondary">The link is wrong or the page is gone.</p>
      <Link href={home} className={buttonClass({ variant: 'primary' })}>
        Go to the start
      </Link>
    </div>
  );
}

// Any path no screen draws: the server answers 404 with the shell, this is its face.
export function NotFound() {
  useScreen('Not found');
  return (
    <Page title="Nothing lives here">
      <p className="text-pretty text-ink-secondary">The link is wrong or the page is gone.</p>
      <a href="/" className={cn(buttonClass({ variant: 'primary' }), 'justify-self-start')}>
        Go to the start
      </a>
    </Page>
  );
}

// Frame for a screen without the product's shell: sign-in, "server silent".
function Page({ title, children }: { title: string; children: ReactNode }) {
  return (
    <main className="flex min-h-dvh justify-center px-4 py-12">
      <div className="grid h-fit w-full max-w-xl gap-4 rounded-surface border border-line bg-raised p-5 shadow-card">
        <div className="flex items-center justify-between gap-3">
          <h1 className="text-2xl font-semibold">{title}</h1>
          <ThemeToggle className="-my-1 -mr-2" />
        </div>
        {children}
      </div>
    </main>
  );
}
