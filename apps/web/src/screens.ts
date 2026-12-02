import type { Location } from './router';
import { needs, screenOf, type Screen } from './routes';
import { lazyScreen } from './ui/screen';

// Every screen is its own chunk, the shell included: the entry holds only React and the start-up in main.tsx, which
// fetches the first screen's chunks together with its data. A new screen is a line here, in routes.ts and in apps/api `routes`.
export const Shell = lazyScreen(async () => ({ default: (await import('./App')).App }));
export const NotFound = lazyScreen(async () => ({ default: (await import('./App')).NotFound }));
export const Shoot = lazyScreen(async () => ({ default: (await import('./screens/shoot')).Shoot }));
export const Gallery = lazyScreen(async () => ({ default: (await import('./screens/gallery')).Gallery }));
export const Queue = lazyScreen(async () => ({ default: (await import('./screens/queue')).Queue }));
export const Viewer = lazyScreen(async () => ({ default: (await import('./screens/viewer')).Viewer }));
export const Account = lazyScreen(async () => ({ default: (await import('./screens/account')).Account }));
export const Sets = lazyScreen(async () => ({ default: (await import('./screens/sets')).Sets }));
export const SetView = lazyScreen(async () => ({ default: (await import('./screens/sets')).SetView }));
export const SetEditor = lazyScreen(async () => ({ default: (await import('./screens/set-editor')).SetEditor }));
// The parts review: dev server and stands only.
export const Review = lazyScreen(() => import('./Review'));

const CHUNKS: Record<Screen['name'], { preload(): Promise<unknown> }> = {
  shoot: Shoot,
  gallery: Gallery,
  queue: Queue,
  viewer: Viewer,
  account: Account,
  sets: Sets,
  set: SetView,
  'set-edit': SetEditor,
};

/** The chunk of the screen a path draws (none for a path no screen draws). */
export const chunkOf = (path: string): Promise<unknown> => {
  const screen = screenOf(path);
  return screen ? CHUNKS[screen.name].preload() : Promise.resolve();
};

/** A switch waits for the next screen's data and its chunk together, so the old screen stays up until the new one is whole. */
export const ready = (location: Location): Promise<unknown> => Promise.all([needs(location), chunkOf(location.path)]);

/** Neighbours once the first screen is drawn: the sections a click away. */
export const preloadSections = (member: boolean) => {
  for (const screen of member ? [Gallery, Viewer, Account] : [Shoot, Gallery, Sets, Queue, Viewer, Account]) void screen.preload().catch(() => undefined);
};
