-- shots: products that may be shot, runs (one request each) and their shots (one image per variant).

-- migrate:up
CREATE TABLE products (
  id         text PRIMARY KEY,
  name       text NOT NULL,
  hosts      text[] NOT NULL DEFAULT '{}',
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE runs (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  created_at  timestamptz NOT NULL DEFAULT now(),
  asked_by    text NOT NULL,
  product     text NOT NULL,
  path        text NOT NULL,
  request     jsonb NOT NULL,
  state       text NOT NULL DEFAULT 'queued' CHECK (state IN ('queued', 'running', 'done', 'failed')),
  error       text,
  started_at  timestamptz,
  finished_at timestamptz
);
CREATE INDEX runs_created_idx ON runs (created_at DESC);
CREATE INDEX runs_active_idx ON runs (state) WHERE state IN ('queued', 'running');

CREATE TABLE shots (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  run_id         uuid NOT NULL REFERENCES runs (id) ON DELETE CASCADE,
  product        text NOT NULL,
  path           text NOT NULL,
  theme          text NOT NULL CHECK (theme IN ('light', 'dark')),
  width          integer NOT NULL,
  height         integer NOT NULL,
  full_page      boolean NOT NULL,
  role           text NOT NULL CHECK (role IN ('anon', 'signed')),
  bytes          integer NOT NULL,
  version        text,
  console_errors integer NOT NULL DEFAULT 0,
  clipped        boolean NOT NULL DEFAULT false,
  pinned         boolean NOT NULL DEFAULT false,
  file           text NOT NULL,
  created_at     timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX shots_variant_idx ON shots (product, path, theme, width, role, created_at DESC);
CREATE INDEX shots_created_idx ON shots (created_at DESC);
CREATE INDEX shots_run_idx ON shots (run_id);

-- migrate:down
DROP TABLE shots;
DROP TABLE runs;
DROP TABLE products;
