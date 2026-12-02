-- Why a run failed in words (the code alone says too little), how many times it was taken, and a shot's variant
-- beyond theme and width: full page or viewport, and the steps taken before the picture.

-- migrate:up
ALTER TABLE runs ADD COLUMN error_detail text CHECK (error_detail IS NULL OR length(error_detail) <= 600);
ALTER TABLE runs ADD COLUMN attempts integer NOT NULL DEFAULT 0;

-- `view` or `full`, then `:s<count>-<md5 of the steps' jsonb text, 8>` when there were steps. One function, so the
-- insert and the backfill cannot disagree about the text the hash is taken of.
CREATE FUNCTION shot_variant(full_page boolean, steps jsonb) RETURNS text
  LANGUAGE sql IMMUTABLE PARALLEL SAFE AS $$
  SELECT CASE WHEN full_page THEN 'full' ELSE 'view' END
    || CASE WHEN steps IS NULL OR jsonb_typeof(steps) <> 'array' OR jsonb_array_length(steps) = 0 THEN ''
            ELSE ':s' || jsonb_array_length(steps) || '-' || left(md5(steps::text), 8) END
$$;

ALTER TABLE shots ADD COLUMN variant text NOT NULL DEFAULT 'view';
UPDATE shots s SET variant = shot_variant(s.full_page, r.request -> 'steps') FROM runs r WHERE r.id = s.run_id;

DROP INDEX shots_variant_idx;
CREATE INDEX shots_variant_idx ON shots (product, path, theme, width, role, source, variant, created_at DESC);

-- migrate:down
DROP INDEX shots_variant_idx;
CREATE INDEX shots_variant_idx ON shots (product, path, theme, width, role, source, created_at DESC);
ALTER TABLE shots DROP COLUMN variant;
DROP FUNCTION shot_variant(boolean, jsonb);
ALTER TABLE runs DROP COLUMN attempts;
ALTER TABLE runs DROP COLUMN error_detail;
