-- v5: Riot IDs kept up to date. A player can change their Riot ID, and a freed one can be taken by somebody else.
-- The PUUID never changes. riot_id_at says when Riot last confirmed the name (at sign-in, or asked again by the
-- PUUID, at most once a day): of two players with the same name the more recently confirmed one holds it.
ALTER TABLE users ADD COLUMN IF NOT EXISTS riot_id_at timestamptz;
UPDATE users SET riot_id_at = updated_at WHERE riot_id_at IS NULL;

-- Lookups by Riot ID (profiles, friend requests) ignore upper and lower case.
CREATE INDEX IF NOT EXISTS users_riot_id_idx ON users (lower(game_name), lower(tag_line));
