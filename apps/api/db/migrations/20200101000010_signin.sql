-- Sign-in: people (`users`, `subject` holds the identity provider's subject) and the service's own sessions.
-- Idempotent: safe on a fresh database and on one that already has these tables.

-- migrate:up
CREATE TABLE IF NOT EXISTS users (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name           text,
  email          text NOT NULL,
  email_verified boolean NOT NULL DEFAULT false,
  created_at     timestamptz NOT NULL DEFAULT now(),
  updated_at     timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE users ADD COLUMN IF NOT EXISTS name           text;
ALTER TABLE users ADD COLUMN IF NOT EXISTS email_verified boolean NOT NULL DEFAULT false;
ALTER TABLE users ADD COLUMN IF NOT EXISTS updated_at     timestamptz NOT NULL DEFAULT now();
-- `subject` arrives in 20261201200000_users_subject (a database made before it had the column under another name).
CREATE UNIQUE INDEX IF NOT EXISTS users_email_lower_key ON users (lower(email));

CREATE TABLE IF NOT EXISTS account_sessions (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  token_hash     text NOT NULL UNIQUE,
  user_id        uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  level          text NOT NULL CHECK (level IN ('owner', 'admin', 'member')),
  refresh_token  bytea NOT NULL,
  created_at     timestamptz NOT NULL DEFAULT now(),
  expires_at     timestamptz NOT NULL,
  checked_at     timestamptz NOT NULL DEFAULT now(),
  next_check_at  timestamptz NOT NULL DEFAULT now() + interval '10 minutes',
  ip             text,
  user_agent     text
);
CREATE INDEX IF NOT EXISTS account_sessions_user_idx ON account_sessions (user_id);

-- migrate:down
DO $$ BEGIN RAISE EXCEPTION 'no rollback: 20200101000010_signin'; END $$;
