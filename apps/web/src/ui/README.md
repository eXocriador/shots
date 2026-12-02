# UI parts

Ready controls of this app. Take one before writing a control: a native `<select>`, a bare checkbox, a `title=`
tooltip and `window.confirm` all have a part here. A missing part is added here, not written inside a screen.
Import from `./ui`; `/ui` on the dev server (`pnpm dev:web`) shows every part live.

| part | exports | what | usage |
|---|---|---|---|
| button | `Button`, `buttonClass` | sm, md, lg, icon; primary, secondary, outline, ghost, danger, link; `sm` and `link` reach 40 px to the finger by a pseudo-element; `buttonClass` dresses a link | `<Button variant="primary" onClick={save}>Save</Button>` |
| input | `Input`, `Textarea`, `inputClass` | text fields, sm and md (`sm` grows to 40 px under a finger); the textarea grows with its text | `<Input name="email" type="email" required value={email} onChange={(e) => setEmail(e.target.value)} />` |
| select | `Select` | native select with our face; `options` or `<option>` children; `name`, `required` | `<Select aria-label="Plan" options={PLANS} value={plan} onChange={(e) => setPlan(e.target.value)} />` |
| listbox | `Listbox` | select for long lists: typeahead, filter, never clipped; `name` submits it | `<Listbox label="Time zone" options={ZONES} value={zone} onChange={setZone} filter="Find a zone" />` |
| checkbox | `Checkbox` | native checkbox with a label, `indeterminate` | `<Checkbox checked={done} onChange={(e) => setDone(e.target.checked)}>Done</Checkbox>` |
| switch | `Switch` | a setting that applies at once | `<Switch checked={on} onChange={(e) => setOn(e.target.checked)}>Email me</Switch>` |
| radio | `RadioGroup`, `Radio` | one of a few options, all visible; `Radio` alone for options spread over rows (one `name`) | `<RadioGroup label="Notify me about" value={mode} onChange={setMode} options={MODES} />` |
| field | `Field` | label, hint or error around any control | `<Field label="Name" error={error}>{(control) => <Input {...control} name="name" />}</Field>` |
| tag | `Tag` | status pill: neutral, accent, ok, caution, critical | `<Tag tone="ok" dot>live</Tag>` |
| dialog | `Dialog`, `DialogContent`, `DialogHeader`, `DialogTitle`, `DialogDescription`, `DialogFooter`, `ConfirmDialog`, `confirm`, `Confirmer` | modal with focus trap and Escape, scrim and box animate in and out; `confirm()` replaces `window.confirm` (one `<Confirmer />` at the root) | `if (await confirm({ title: 'Delete the project?', confirmLabel: 'Delete project', danger: true })) remove();` |
| menu | `Menu`, `MenuTrigger`, `MenuContent`, `MenuItem`, `MenuRadioGroup`, `MenuRadioItem`, `MenuCheckboxItem`, `MenuSeparator`, `MenuLabel`, `MenuShortcut`, `MenuGroup`, `MenuPoint` | dropdown and context menu; lifts in, sinks out | `<Menu><MenuTrigger className={buttonClass()}>Actions</MenuTrigger><MenuContent><MenuItem onSelect={rename}>Rename</MenuItem><MenuItem tone="critical" onSelect={remove}>Delete</MenuItem></MenuContent></Menu>` |
| segmented | `Segmented` | two to five short options in view, arrow keys | `<Segmented label="Period" value={period} onChange={setPeriod} options={PERIODS} />` |
| tabs | `Tabs` | views of one screen, arrow keys | `<Tabs label="View" value={tab} onChange={setTab} options={TABS} />` |
| states | `Skeleton`, `Empty`, `Problem` | loading, nothing yet, failed (text by error code or `text` already worded, retry) | `{error ? <Problem error={error} onRetry={reload} /> : <Empty>Sets you save appear here.</Empty>}` |
| error-boundary | `ErrorBoundary`, `reloadOnStaleChunks`, `isStaleChunk` | a render throw or a stale lazy chunk after a deploy shows a heading and Reload, not a blank page; a stale chunk reloads once by itself; around the root in `main.tsx` (with `reloadOnStaleChunks()` before the first render), and around a screen inside a shell with `resetKey` = the route | `<ErrorBoundary resetKey={path}><Screen /></ErrorBoundary>` |
| screen | `useScreen`, `lazyScreen` | `useScreen` at the top of every screen: names the tab `<title> · shots` and, after a switch, moves focus to the screen's `h1`; `lazyScreen` declares a screen as its own chunk (see "Screens and the first frame") | `useScreen('Sets');` · `export const Sets = lazyScreen(() => import('./screens/sets'));` |
| skip-link | `SkipLink` | "Skip to content", the first thing in a shell with a header; hidden until Tab, then focuses the `h1` of `<main id="main">` | `<SkipLink />` |
| toast | `toast`, `Toaster` | the result of an action, from any handler (one `<Toaster />` at the root); rises in, sinks out on dismiss | `toast('Set saved', 'ok');` |
| tooltip | `Tooltip` | hint on hover and focus, in place of `title=`; fades in and out; empty `text` leaves the control alone | `<Tooltip text="Copy the link"><Button onClick={copy}>Copy</Button></Tooltip>` |
| theme-toggle | `ThemeToggle`, `useTheme`, `setTheme` | system, light or dark; needs `tokens` and `public/theme.js` | `<ThemeToggle />` |
| sign-in | `SignInForm` | the whole sign-in: the admin token field, or one button to the identity provider | `<SignInForm info={me.auth} signIn={account.signIn} onSignedIn={reload} />` |
| devices | `Devices`, `deviceName` | the account's signed-in devices (`/api/account/list-sessions`, `/revoke-session`, `/revoke-other-sessions`): sign out this one, revoke the others (needs `<Confirmer />`); `strings` for another language, `initial` for a list preloaded with the screen | `<Devices onSignOut={signOut} onSessionLost={refreshMe} />` |
| tokens | `tokens.css` | the palette by role and the theme by `data-theme`; only for a product without a token sheet | `@import "./ui/tokens.css";` |

Not parts: `util.ts` (`cn`, `fetchJson`, `errorCode`, `RequestError`), `icons.tsx`,
`roving.ts`, `theme.ts`, `parts.css` (the motion scale — press 80, hover 120, entrance 180, panel 240, sheet 320 ms, exit
120 — its keyframes, `transition-press` and the one `prefers-reduced-motion` rule; imported next to the token sheet) — they
come with the parts that use them. A duration outside the scale is written as `duration-(--motion-panel)`, never a literal.

## Screens and the first frame

Every screen is a `lazyScreen` in `src/screens.ts`, the shell included; `main.tsx` imports parts by file
(`./ui/error-boundary`), never through `./ui`, and the entry stays React plus start-up. `main.tsx` preloads the
path's screens together with their data and draws once all are in: nothing is drawn before it is real.
Switch screens inside `startTransition`: a screen not yet loaded suspends, and a transition keeps the old one up
until the new one is drawn; `Screen.preload()` neighbours once the first screen lands. `apps/web/vite.config.ts`
fails the build when the entry passes its budget (110 KB gzip) and names the heaviest modules.

## Accessibility gates

`pnpm lint` (at the root) is oxlint with every jsx-a11y rule as an error (`.oxlintrc.json`); a rule is turned off
only with its reason, in the config or by `oxlint-disable-next-line` under a comment that says why. `ui/tokens.test.ts`
checks the contrast of every text and background pair of `tokens.css` in both themes (primary 7:1, the rest 4.5:1,
each tone on its tag tint): change a colour, run the test. Both run in CI and in the image's web stage. The e2e smoke runs axe
on every screen in both themes (`e2e/smoke.spec.ts`).

## Fonts

Archivo (SIL Open Font License, `public/fonts/OFL.txt`) is self-hosted from `src/fonts/` and preloaded in
`index.html`; everything else draws in the system stack.

## Options and fields

Options everywhere are `{ value, label }[]`. `Field` hands `id`, `aria-describedby` and `aria-invalid` to any control,
`Listbox` included.
