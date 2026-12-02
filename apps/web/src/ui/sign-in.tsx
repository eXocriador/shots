import type { SignInInfo } from '@shots/contract';
import { useState, type FormEvent } from 'react';
import { Button } from './button';
import { Field } from './field';
import { Input } from './input';
import { Problem } from './states';
import { cn, errorCode } from './util';

export interface SignInFormProps {
  /** Which door the server has: a token field, or one button to the identity provider. */
  info: SignInInfo;
  /** Token mode: sends the token; resolves once the session cookie is set. */
  signIn(token: string): Promise<unknown>;
  /** Token mode: called after a right token. */
  onSignedIn(): void;
  /** Where the provider sends the person back. */
  returnTo?: string | undefined;
  className?: string | undefined;
}

const TOKEN_TEXTS: Record<string, string> = {
  WRONG_TOKEN: 'That token is not right.',
  TOO_MANY_TRIES: 'Too many tries. Wait a minute, then try again.',
};

/** The whole sign-in: the admin token field, or "Continue with <provider>". */
export function SignInForm({ info, signIn, onSignedIn, returnTo = '/', className }: SignInFormProps) {
  const [token, setToken] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);

  if (info.mode === 'oidc') {
    const go = () => {
      setBusy(true);
      window.location.assign(`${info.start}?rd=${encodeURIComponent(returnTo)}`);
    };
    return (
      <div className={cn('grid gap-3', className)}>
        <Button variant="primary" size="lg" disabled={busy} onClick={go}>
          {busy ? 'Opening…' : `Continue with ${info.label}`}
        </Button>
      </div>
    );
  }

  const code = error === null ? null : errorCode(error);
  const fieldError = code && TOKEN_TEXTS[code];
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!token.trim() || busy) return;
    setBusy(true);
    setError(null);
    signIn(token.trim()).then(onSignedIn, (reason: unknown) => {
      setError(reason);
      setBusy(false);
    });
  };
  return (
    <form className={cn('grid gap-3', className)} onSubmit={submit} noValidate>
      <Field label="Admin token" hint={fieldError ? undefined : 'ADMIN_TOKEN from the server environment.'} error={fieldError || undefined}>
        {(control) => (
          <Input
            {...control}
            type="password"
            name="token"
            autoComplete="current-password"
            spellCheck={false}
            maxLength={1024}
            value={token}
            onChange={(e) => {
              setToken(e.target.value);
              if (fieldError) setError(null);
            }}
          />
        )}
      </Field>
      <Button type="submit" variant="primary" size="lg" disabled={busy || !token.trim()}>
        {busy ? 'Signing in…' : 'Sign in'}
      </Button>
      {error !== null && !fieldError && <Problem error={error} />}
    </form>
  );
}
