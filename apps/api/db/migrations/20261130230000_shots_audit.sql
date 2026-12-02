-- A shot's live audit: axe, vitals, console, requests, JS weight, caching.
-- Null for every shot taken without `audit: true`.

-- migrate:up
ALTER TABLE shots ADD COLUMN audit jsonb;

-- migrate:down
ALTER TABLE shots DROP COLUMN audit;
