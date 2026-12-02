-- The identity provider's subject of a person: `users.subject`. A database made by an earlier version keeps its
-- column and index under their old names; they are renamed in place, values untouched.

-- migrate:up
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'users' AND column_name = 'exo_sub') THEN
    ALTER TABLE users RENAME COLUMN exo_sub TO subject;
  END IF;
  IF to_regclass('users_exo_sub_key') IS NOT NULL THEN
    ALTER INDEX users_exo_sub_key RENAME TO users_subject_key;
  END IF;
END $$;
ALTER TABLE users ADD COLUMN IF NOT EXISTS subject text;
CREATE UNIQUE INDEX IF NOT EXISTS users_subject_key ON users (subject) WHERE subject IS NOT NULL;

-- migrate:down
ALTER TABLE users RENAME COLUMN subject TO exo_sub;
ALTER INDEX users_subject_key RENAME TO users_exo_sub_key;
