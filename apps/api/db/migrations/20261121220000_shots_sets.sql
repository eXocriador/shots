-- Saved sets (a list of pages shot together) and the share of pixels a shot changed against its previous one.

-- migrate:up
CREATE TABLE sets (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name        text NOT NULL UNIQUE,
  pages       jsonb NOT NULL,
  themes      jsonb NOT NULL,
  widths      jsonb NOT NULL,
  full_page   boolean NOT NULL DEFAULT false,
  role        text NOT NULL DEFAULT 'anon' CHECK (role IN ('anon', 'signed')),
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now(),
  last_run_at timestamptz
);
ALTER TABLE shots ADD COLUMN changed double precision CHECK (changed IS NULL OR (changed >= 0 AND changed <= 1));
CREATE INDEX shots_changed_idx ON shots (created_at DESC) WHERE changed > 0.001;

-- migrate:down
DROP INDEX shots_changed_idx;
ALTER TABLE shots DROP COLUMN changed;
DROP TABLE sets;
