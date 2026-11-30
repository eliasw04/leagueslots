-- LeagueSlots schema (PostgreSQL 14+). Applied idempotently on startup.

CREATE TABLE IF NOT EXISTS users (
  id                   uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  puuid                text NOT NULL UNIQUE,          -- stable Riot identity; Riot ID may change
  game_name            text NOT NULL,
  tag_line             text NOT NULL,
  platform             text,                           -- e.g. euw1
  region               text,                           -- europe | americas | asia | sea
  profile_icon_id      integer,
  is_test              boolean NOT NULL DEFAULT false, -- development test data, never shown in production
  public_profile       boolean NOT NULL DEFAULT false, -- leaderboard + public profile (opt-in)
  public_history       boolean NOT NULL DEFAULT false, -- public challenge history (opt-in)
  gold_spins_drawn     integer NOT NULL DEFAULT 0,
  next_scored_spin_at  timestamptz,
  last_sync_at         timestamptz,
  created_at           timestamptz NOT NULL DEFAULT now(),
  updated_at           timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS sessions (
  token_hash  text PRIMARY KEY,
  user_id     uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at  timestamptz NOT NULL DEFAULT now(),
  expires_at  timestamptz NOT NULL
);
CREATE INDEX IF NOT EXISTS sessions_user_idx ON sessions(user_id);

CREATE TABLE IF NOT EXISTS rooms (
  id              text PRIMARY KEY,
  host_member_id  uuid,
  size            integer NOT NULL DEFAULT 5 CHECK (size BETWEEN 2 AND 5),
  spin_seq        integer NOT NULL DEFAULT 0,
  last_spin       jsonb,
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now(),
  expires_at      timestamptz NOT NULL
);

CREATE TABLE IF NOT EXISTS room_members (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  room_id       text NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
  user_id       uuid REFERENCES users(id) ON DELETE SET NULL,
  display_name  text NOT NULL,
  token_hash    text NOT NULL,
  seat          integer NOT NULL,
  joined_at     timestamptz NOT NULL DEFAULT now(),
  last_seen_at  timestamptz NOT NULL DEFAULT now(),
  UNIQUE (room_id, seat)
);
CREATE INDEX IF NOT EXISTS room_members_token_idx ON room_members(token_hash);

CREATE TABLE IF NOT EXISTS challenges (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id          uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  room_id          text REFERENCES rooms(id) ON DELETE SET NULL,
  spin_type        text NOT NULL CHECK (spin_type IN ('normal', 'gold')),
  champion_id      text NOT NULL,   -- Data Dragon id, e.g. MonkeyKing
  champion_key     integer NOT NULL, -- numeric id used in match data (participant.championId)
  champion_name    text NOT NULL,
  position         text NOT NULL CHECK (position IN ('TOP', 'JUNGLE', 'MIDDLE', 'BOTTOM', 'UTILITY')),
  build            jsonb,           -- frozen fun-build requirements (gold spins)
  status           text NOT NULL CHECK (status IN ('active', 'checking', 'completed', 'failed', 'expired', 'abandoned')),
  created_at       timestamptz NOT NULL DEFAULT now(),
  expires_at       timestamptz NOT NULL,
  last_checked_at  timestamptz,
  pending_match_id text,
  resolved_at      timestamptz,
  match_id         text,
  result           jsonb,           -- verification report shown to the player
  points           integer NOT NULL DEFAULT 0
);
-- One open (scoreable) challenge per player at a time.
CREATE UNIQUE INDEX IF NOT EXISTS challenges_one_open_idx ON challenges(user_id) WHERE status IN ('active', 'checking');
-- A match can resolve at most one challenge per player.
CREATE UNIQUE INDEX IF NOT EXISTS challenges_match_once_idx ON challenges(user_id, match_id) WHERE match_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS challenges_user_idx ON challenges(user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS challenges_open_idx ON challenges(status) WHERE status IN ('active', 'checking');
CREATE INDEX IF NOT EXISTS challenges_done_idx ON challenges(resolved_at DESC) WHERE status = 'completed';

-- Append-only points ledger. Totals are always SUM(points); nothing is trusted from the client.
CREATE TABLE IF NOT EXISTS point_events (
  id            bigserial PRIMARY KEY,
  user_id       uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  challenge_id  uuid NOT NULL UNIQUE REFERENCES challenges(id) ON DELETE CASCADE,
  match_id      text NOT NULL,
  points        integer NOT NULL CHECK (points > 0),
  reason        text NOT NULL CHECK (reason IN ('normal_win', 'gold_win')),
  created_at    timestamptz NOT NULL DEFAULT now(),
  UNIQUE (user_id, match_id)
);

-- Matches already inspected for a player, so syncs never re-download them.
CREATE TABLE IF NOT EXISTS seen_matches (
  user_id     uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  match_id    text NOT NULL,
  outcome     text NOT NULL,
  checked_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, match_id)
);
