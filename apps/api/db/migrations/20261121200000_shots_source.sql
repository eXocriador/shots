-- Shots made outside the service (showcase stands) sit beside live ones: `source`, the stand `set_name`, and which
-- format is the stored original (the other one is made on demand).

-- migrate:up
ALTER TABLE shots
  ADD COLUMN source   text NOT NULL DEFAULT 'live' CHECK (source IN ('live', 'stand')),
  ADD COLUMN set_name text,
  ADD COLUMN original text NOT NULL DEFAULT 'png' CHECK (original IN ('png', 'webp'));
DROP INDEX shots_variant_idx;
CREATE INDEX shots_variant_idx ON shots (product, path, theme, width, role, source, created_at DESC);
CREATE INDEX shots_set_idx ON shots (set_name, created_at DESC) WHERE set_name IS NOT NULL;

-- migrate:down
DROP INDEX shots_set_idx;
DROP INDEX shots_variant_idx;
CREATE INDEX shots_variant_idx ON shots (product, path, theme, width, role, created_at DESC);
ALTER TABLE shots DROP COLUMN original, DROP COLUMN set_name, DROP COLUMN source;
