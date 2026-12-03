-- v4: streamer mode. A player may create one secret link for a stream overlay (OBS cannot sign in). The overlay
-- shows the rank, the games of the running session and the league points won or lost with each of them.

-- One link per player. Only the hash of the secret is kept, like a session. Riot hands out the current league
-- points only, never the change per game: the standing is noted here and compared after each game (see stream.js).
CREATE TABLE IF NOT EXISTS stream_links (
  user_id             uuid PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  token_hash          text NOT NULL UNIQUE,
  created_at          timestamptz NOT NULL DEFAULT now(),
  session_started_at  timestamptz,           -- the overlay was opened after a long break: a new session
  last_seen_at        timestamptz,           -- the overlay asked last
  last_refresh_at     timestamptz,           -- Riot was asked last (throttle)
  tier                text,                  -- current Solo/Duo standing as Riot gave it, e.g. EMERALD / II / 64
  division            text,
  lp                  integer,
  base_score          integer,               -- standing (as one number) up to which games have their points
  drift_since         timestamptz,           -- the standing moved and no game was there to take the change
  session_base_score  integer                -- standing when the session began
);

-- The games the overlay has seen. counted = false: looked at and left out (a remake, another queue, from before
-- the session), kept so that Riot is not asked for it again.
CREATE TABLE IF NOT EXISTS stream_games (
  user_id      uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  match_id     text NOT NULL,
  queue_id     integer NOT NULL,
  champion_id  text NOT NULL,
  win          boolean NOT NULL,
  ended_at     timestamptz NOT NULL,
  lp_delta     integer,                      -- NULL: not known (not a Solo/Duo game, or it could not be told apart)
  counted      boolean NOT NULL DEFAULT true,
  PRIMARY KEY (user_id, match_id)
);
CREATE INDEX IF NOT EXISTS stream_games_user_idx ON stream_games(user_id, ended_at DESC);
