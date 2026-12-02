import { StrictMode, Suspense, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { api, isAdmin } from './api';
import { needs, readOnly, screenOf } from './routes';
import { chunkOf, NotFound, Review, Shell } from './screens';
// By file, not through `./ui`: the index would pull every part into the entry chunk.
import { ErrorBoundary, reloadOnStaleChunks } from './ui/error-boundary';
import './styles.css';

reloadOnStaleChunks();
const root = createRoot(document.getElementById('root')!);
const show = (screen: ReactNode) =>
  root.render(
    <StrictMode>
      <ErrorBoundary>
        {/* Drawn only when a chunk failed before the first render and its retry is on the way. */}
        <Suspense>{screen}</Suspense>
      </ErrorBoundary>
    </StrictMode>,
  );

// Nothing is drawn until the first screen's data, its chunks and the font are here: the first frame is the real one.
// A chunk that fails twice is drawn by the error boundary (a stale one reloads the page once).
const settled = (preload: () => Promise<unknown>) => preload().catch(() => preload().catch(() => undefined));

// The parts page is a development tool: the dev server only.
if (import.meta.env.DEV && window.location.pathname === '/ui')
  void settled(Review.preload).then(() => show(<Review />));
// The server answered 404 for a path no screen draws (apps/api `routes`) and marked the shell.
// The app's own paths are screens even while the server's list of them lags behind (it marks them 404).
else if (document.documentElement.dataset.status === '404' && !screenOf(window.location.pathname)) void settled(NotFound.preload).then(() => show(<NotFound />));
else {
  // Data and the font each have a ceiling, so a slow one never holds the page blank; the chunks have none.
  const within = (work: Promise<unknown>, ms: number) => Promise.race([work.catch(() => undefined), new Promise((done) => setTimeout(done, ms))]);
  const font = within(document.fonts.load('700 1em Archivo'), 1500);
  const shell = settled(Shell.preload);
  // The path's screen chunk too, beside the session: a member sent to the gallery fetches that one after it.
  void settled(() => chunkOf(window.location.pathname));
  api.me().then(
    async (me) => {
      // A member starts in the gallery: the other screens ask the server for what it refuses them.
      if (me.user && !isAdmin(me.user.level) && !readOnly(screenOf(window.location.pathname))) window.history.replaceState(null, '', '/gallery');
      const path = window.location.pathname;
      if (me.user) await Promise.all([within(needs({ path, search: window.location.search }), 4000), settled(() => chunkOf(path))]);
      await Promise.all([font, shell]);
      show(<Shell me={me} />);
    },
    (error: unknown) => void shell.then(() => show(<Shell me={null} error={error} />)),
  );
}
