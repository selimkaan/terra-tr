-- Add join_code to teams: short shareable code for joining a team
ALTER TABLE teams ADD COLUMN IF NOT EXISTS join_code VARCHAR(8);

-- Backfill existing teams with unique codes derived from their id
UPDATE teams
SET join_code = UPPER(SUBSTR(REPLACE(id::text, '-', ''), 1, 6))
WHERE join_code IS NULL;

-- Unique constraint so codes can be looked up safely
ALTER TABLE teams ADD CONSTRAINT teams_join_code_unique UNIQUE (join_code);
