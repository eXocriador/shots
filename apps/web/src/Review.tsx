import { useState, type ReactNode } from 'react';
import readme from './ui/README.md?raw';
import {
  Button,
  buttonClass,
  Checkbox,
  confirm,
  Confirmer,
  ConfirmDialog,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Devices,
  Empty,
  Field,
  SignInForm,
  Input,
  Listbox,
  Menu,
  MenuCheckboxItem,
  MenuContent,
  MenuItem,
  MenuLabel,
  MenuRadioGroup,
  MenuRadioItem,
  MenuSeparator,
  MenuShortcut,
  MenuTrigger,
  Problem,
  RadioGroup,
  Segmented,
  Select,
  Skeleton,
  Switch,
  Tabs,
  Tag,
  Textarea,
  ThemeToggle,
  toast,
  Toaster,
  Tooltip,
} from './ui';

// Every part in every state, for review at `/ui` (see main.tsx). Not a screen of the product.

const VARIANTS = ['primary', 'secondary', 'outline', 'ghost', 'danger', 'link'] as const;
const SIZES = ['sm', 'md', 'lg'] as const;
const PLANS = [
  { value: 'free', label: 'Free' },
  { value: 'team', label: 'Team' },
  { value: 'business', label: 'Business' },
];
const ZONES = ['Europe/Kyiv', 'Europe/Warsaw', 'Europe/Berlin', 'Europe/London', 'Europe/Lisbon', 'America/New_York', 'America/Chicago', 'America/Denver', 'America/Los_Angeles', 'Asia/Tokyo', 'Asia/Singapore', 'Australia/Sydney'].map(
  (zone) => ({ value: zone, label: zone.replace('_', ' '), hint: zone.split('/')[0] }),
);
const SURFACES = ['bg-page', 'bg-sunken', 'bg-raised', 'bg-lift', 'bg-chip', 'bg-accent', 'bg-ok', 'bg-caution', 'bg-critical'];
const INKS = ['text-ink', 'text-ink-secondary', 'text-ink-tertiary', 'text-ink-muted', 'text-accent', 'text-ok', 'text-caution', 'text-critical'];

// The usage lines are the README's own: one index for sessions and for this page.
const USAGE = new Map(
  readme
    .split('\n')
    .map((line) => line.split(' | '))
    .filter((cells) => cells.length === 4 && /^\| [a-z-]+$/.test(cells[0] ?? ''))
    .map((cells) => [(cells[0] ?? '').slice(2), (cells[3] ?? '').replace(/^`|` \|$/g, '')] as const),
);

function Part({ name, parts, children }: { name: string; parts: string[]; children: ReactNode }) {
  return (
    <section className="grid gap-3 border-t border-line py-6 sm:grid-cols-[9rem_1fr] sm:gap-6">
      <h2 className="text-sm font-semibold text-ink-secondary">{name}</h2>
      <div className="grid min-w-0 gap-4">
        {children}
        <pre className="overflow-x-auto rounded-control bg-sunken px-3 py-2 text-xs leading-relaxed text-ink-secondary">
          {parts.map((part) => USAGE.get(part) ?? part).join('\n')}
        </pre>
      </div>
    </section>
  );
}

function Row({ children }: { children: ReactNode }) {
  return <div className="flex flex-wrap items-center gap-3">{children}</div>;
}

export default function Review() {
  const [plan, setPlan] = useState('team');
  const [zone, setZone] = useState('Europe/Kyiv');
  const [view, setView] = useState('week');
  const [tab, setTab] = useState('members');
  const [notify, setNotify] = useState('all');
  const [sort, setSort] = useState('name');
  const [archived, setArchived] = useState(false);
  const [dialog, setDialog] = useState<'form' | 'confirm' | null>(null);

  return (
    <main className="mx-auto w-full max-w-4xl px-4 pb-24">
      <header className="flex items-center gap-2 py-4">
        <h1 className="grow text-2xl font-semibold">Parts</h1>
        <ThemeToggle />
      </header>

      <Part name="Button" parts={['button']}>
        {SIZES.map((size) => (
          <Row key={size}>
            {VARIANTS.map((variant) => (
              <Button key={variant} variant={variant} size={size}>
                {variant}
              </Button>
            ))}
          </Row>
        ))}
        <Row>
          {VARIANTS.map((variant) => (
            <Button key={variant} variant={variant} disabled>
              {variant}
            </Button>
          ))}
          <a href="/ui" className={buttonClass({ variant: 'outline' })}>
            Parts review
          </a>
        </Row>
      </Part>

      <Part name="Input, Textarea" parts={['input']}>
        <div className="grid gap-3 sm:grid-cols-2">
          <Input aria-label="Empty" placeholder="Placeholder" />
          <Input aria-label="Filled" defaultValue="Filled in" />
          <Input aria-label="Invalid" defaultValue="not-an-email" aria-invalid />
          <Input aria-label="Disabled" defaultValue="Disabled" disabled />
          <Input aria-label="Small" size="sm" placeholder="Small" />
          <Input aria-label="Date" type="date" defaultValue="2026-11-16" />
        </div>
        <Textarea aria-label="Note" placeholder="Grows with its text" />
      </Part>

      <Part name="Select, Listbox" parts={['select', 'listbox']}>
        <div className="grid gap-3 sm:grid-cols-2">
          <Select aria-label="Plan" options={PLANS} value={plan} onChange={(event) => setPlan(event.target.value)} />
          <Select aria-label="Plan, disabled" value={plan} disabled onChange={() => undefined}>
            <option value={plan}>Disabled</option>
          </Select>
          <Listbox label="Plan" value={plan} options={PLANS} onChange={setPlan} />
          <Listbox label="Time zone" value={zone} options={ZONES} onChange={setZone} filter="Find a zone" />
          <Select aria-label="Plan, small" size="sm" value={plan} onChange={(event) => setPlan(event.target.value)}>
            {PLANS.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </Select>
          <Listbox label="Time zone, small" size="sm" value={zone} options={ZONES} onChange={setZone} />
        </div>
      </Part>

      <Part name="Checkbox, Switch, Radio" parts={['checkbox', 'switch', 'radio']}>
        <Row>
          <Checkbox>Off</Checkbox>
          <Checkbox defaultChecked>On</Checkbox>
          <Checkbox indeterminate>Some</Checkbox>
          <Checkbox disabled>Disabled</Checkbox>
          <Checkbox defaultChecked disabled>
            Disabled, on
          </Checkbox>
        </Row>
        <Row>
          <Switch>Off</Switch>
          <Switch defaultChecked>On</Switch>
          <Switch disabled>Disabled</Switch>
          <Switch defaultChecked disabled>
            Disabled, on
          </Switch>
        </Row>
        <RadioGroup
          label="Notifications"
          row
          value={notify}
          onChange={setNotify}
          options={[
            { value: 'all', label: 'Everything' },
            { value: 'mentions', label: 'Mentions' },
            { value: 'none', label: 'Nothing' },
            { value: 'digest', label: 'Digest', disabled: true },
          ]}
        />
      </Part>

      <Part name="Field" parts={['field']}>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Project name" hint="Shown to everyone you invite.">
            {(control) => <Input {...control} defaultValue="Harbor" />}
          </Field>
          <Field label="Email" error="This address has no @.">
            {(control) => <Input {...control} defaultValue="olena.example.com" />}
          </Field>
          <Field label="Plan">
            {(control) => (
              <Select {...control} defaultValue="team">
                {PLANS.map((option) => (
                  <option key={option.value} value={option.value}>
                    {option.label}
                  </option>
                ))}
              </Select>
            )}
          </Field>
          <Field label="Time zone" hint="Used for the weekly digest.">
            {(control) => <Listbox {...control} label="Time zone" name="zone" value={zone} options={ZONES} onChange={setZone} />}
          </Field>
        </div>
      </Part>

      <Part name="Tag" parts={['tag']}>
        <Row>
          <Tag>neutral</Tag>
          <Tag tone="accent">accent</Tag>
          <Tag tone="ok" dot>
            live
          </Tag>
          <Tag tone="caution" dot>
            lagging
          </Tag>
          <Tag tone="critical" dot>
            down
          </Tag>
          <Tag size="md">medium</Tag>
          <Tag size="md" tone="ok" dot>
            live
          </Tag>
        </Row>
      </Part>

      <Part name="Segmented, Tabs" parts={['segmented', 'tabs']}>
        <Row>
          <Segmented
            label="Period"
            value={view}
            onChange={setView}
            options={[
              { value: 'day', label: 'Day' },
              { value: 'week', label: 'Week' },
              { value: 'month', label: 'Month' },
              { value: 'year', label: 'Year', disabled: true },
            ]}
          />
          <Segmented
            label="Period, small"
            size="sm"
            value={view}
            onChange={setView}
            options={[
              { value: 'day', label: 'Day' },
              { value: 'week', label: 'Week' },
              { value: 'month', label: 'Month' },
            ]}
          />
        </Row>
        <Tabs
          label="Project"
          value={tab}
          onChange={setTab}
          options={[
            { value: 'overview', label: 'Overview' },
            { value: 'members', label: 'Members' },
            { value: 'billing', label: 'Billing' },
            { value: 'settings', label: 'Settings' },
          ]}
        />
      </Part>

      <Part name="Dialog, Menu" parts={['dialog', 'menu']}>
        <Row>
          <Button onClick={() => setDialog('form')}>Open a dialog</Button>
          <Button onClick={() => setDialog('confirm')}>Open a confirmation</Button>
          <Button onClick={() => void confirm({ title: 'Archive the Harbor project?', confirmLabel: 'Archive project' }).then((yes) => toast(yes ? 'Project archived' : 'Nothing changed'))}>
            Ask with confirm()
          </Button>
          <Menu>
            <MenuTrigger className={buttonClass()}>Open a menu</MenuTrigger>
            <MenuContent align="start">
              <MenuItem>
                Rename <MenuShortcut>F2</MenuShortcut>
              </MenuItem>
              <MenuItem disabled>Move</MenuItem>
              <MenuSeparator />
              <MenuLabel>Sort by</MenuLabel>
              <MenuRadioGroup value={sort} onValueChange={setSort}>
                <MenuRadioItem value="name">Name</MenuRadioItem>
                <MenuRadioItem value="date">Date changed</MenuRadioItem>
              </MenuRadioGroup>
              <MenuSeparator />
              <MenuCheckboxItem checked={archived} onCheckedChange={setArchived}>
                Show archived
              </MenuCheckboxItem>
              <MenuSeparator />
              <MenuItem tone="critical">Delete</MenuItem>
            </MenuContent>
          </Menu>
        </Row>
        <Dialog open={dialog === 'form'} onOpenChange={(open) => !open && setDialog(null)}>
          <DialogContent closeLabel="Close">
            <DialogHeader>
              <DialogTitle>Invite a person to the Harbor project and its three boards</DialogTitle>
              <DialogDescription>They get an email with a link that works for seven days.</DialogDescription>
            </DialogHeader>
            <Field label="Email">{(control) => <Input {...control} type="email" placeholder="name@example.com" />}</Field>
            <DialogFooter>
              <Button onClick={() => setDialog(null)}>Cancel</Button>
              <Button variant="primary" onClick={() => setDialog(null)}>
                Send invite
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
        <ConfirmDialog
          open={dialog === 'confirm'}
          danger
          title="Delete the Harbor project?"
          text="Its three boards and 48 cards go with it. This cannot be undone."
          confirmLabel="Delete project"
          onConfirm={() => setDialog(null)}
          onCancel={() => setDialog(null)}
        />
      </Part>

      <Part name="Tooltip, Toast" parts={['tooltip', 'toast']}>
        <Row>
          <Tooltip text="Shown on hover and on keyboard focus">
            <Button variant="outline">Hover or focus me</Button>
          </Tooltip>
          <Button onClick={() => toast('Link copied')}>Plain toast</Button>
          <Button onClick={() => toast('Project saved', 'ok')}>Success toast</Button>
          <Button onClick={() => toast('The project was not saved. Try again.', 'problem')}>Problem toast</Button>
        </Row>
      </Part>

      <Part name="Skeleton, Empty, Problem" parts={['states']}>
        <div className="grid gap-3" data-skeletons="">
          {[0, 1, 2].map((row) => (
            <div key={row} className="flex h-12 items-center gap-3">
              <Skeleton className="size-10 rounded-full" />
              <div className="grid grow gap-1.5">
                <Skeleton className="h-3.5 w-2/5" />
                <Skeleton className="h-3 w-1/4" />
              </div>
              <Skeleton className="h-4 w-16" />
            </div>
          ))}
        </div>
        <Empty action={<Button variant="primary">New project</Button>}>Projects you create or are invited to appear here.</Empty>
        <Problem error="network" onRetry={() => toast('Tried again')} />
        <Problem error="no-session" />
        <Problem error="quota-exceeded" texts={{ 'quota-exceeded': 'The plan allows three projects. Archive one or change the plan.' }} />
        <Problem error="teapot" />
      </Part>

      <Part name="Theme, Sign-in, Devices" parts={['theme-toggle', 'sign-in', 'devices']}>
        <Row>
          <ThemeToggle />
        </Row>
        <Devices onSignOut={() => toast('Signed out')} onSessionLost={() => toast('Session ended')} />
        <div className="grid gap-3 sm:grid-cols-2">
          <SignInForm info={{ mode: 'token' }} signIn={() => new Promise(() => undefined)} onSignedIn={() => undefined} />
          <SignInForm info={{ mode: 'oidc', label: 'Example ID', start: '#' }} signIn={() => Promise.resolve()} onSignedIn={() => undefined} />
        </div>
      </Part>

      <Part name="Tokens" parts={['tokens']}>
        <Row>
          {SURFACES.map((surface) => (
            <Tooltip key={surface} text={surface}>
              <span className={`grid h-12 w-20 place-items-end rounded-control border border-line p-1 text-[0.625rem] text-ink-secondary ${surface}`}>
                <span className="rounded-sm bg-raised px-1">{surface.slice(3)}</span>
              </span>
            </Tooltip>
          ))}
        </Row>
        <Row>
          {INKS.map((ink) => (
            <span key={ink} className={`text-sm font-medium ${ink}`}>
              {ink.slice(5)}
            </span>
          ))}
        </Row>
        <div className="grid gap-3 sm:grid-cols-2">
          {(['light', 'dark'] as const).map((theme) => (
            <div key={theme} data-theme={theme} className="flex flex-wrap items-center gap-3 rounded-surface border border-line p-4">
              <span className="text-sm text-ink-secondary">Always {theme}</span>
              <Button variant="primary" size="sm">
                Save
              </Button>
              <Tag tone="ok" dot>
                live
              </Tag>
              <Input aria-label={`Field on ${theme}`} size="sm" placeholder="Field" className="w-28" />
            </div>
          ))}
        </div>
      </Part>

      <Toaster />
      <Confirmer />
    </main>
  );
}
