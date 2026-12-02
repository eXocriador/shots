import { api, isAdmin, type Me, type Person } from '../api';
import { useData } from '../data';
import { Button, Devices, Empty, Problem, Skeleton, useScreen } from '../ui';

// Account: who is signed in, their devices, and for the owner and admins the people let in.

export function Account({ user, onSignOut, onSessionLost }: { user: NonNullable<Me['user']>; onSignOut: () => void; onSessionLost: () => void }) {
  useScreen('Account');
  return (
    <div className="account">
      <div className="flex flex-wrap items-end gap-x-4 gap-y-3">
        <div className="grid min-w-0 grow gap-1">
          <h1>Account</h1>
          <p className="truncate text-ink-secondary">{user.email}</p>
        </div>
        <Button onClick={onSignOut}>Sign out</Button>
      </div>
      <section className="grid gap-3">
        <h2>My devices</h2>
        <Devices onSignOut={onSignOut} onSessionLost={onSessionLost} />
      </section>
      {isAdmin(user.level) && <People />}
    </div>
  );
}

// Owner and admins only; the server refuses a member the same rows.
function People() {
  const { data: people, error, reload } = useData<Person[]>('people', api.people);
  const date = new Intl.DateTimeFormat('en-US', { day: 'numeric', month: 'short', year: 'numeric' });
  return (
    <section className="grid gap-3">
      <h2>People</h2>
      {error !== null ? (
        <Problem error={error} onRetry={() => void reload()} />
      ) : !people ? (
        <Skeleton className="h-12" />
      ) : people.length === 0 ? (
        <Empty>Nobody has signed in yet.</Empty>
      ) : (
        <ul className="grid animate-fade divide-y divide-line rounded-surface border border-line">
          {people.map((person) => (
            <li key={person.id} className="flex items-baseline gap-3 px-4 py-2.5 text-sm">
              <span className="truncate">{person.name ?? person.email}</span>
              {person.name && <span className="truncate text-ink-secondary">{person.email}</span>}
              <span className="grow" />
              <span className="shrink-0 text-ink-tertiary">{date.format(new Date(person.createdAt))}</span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
