-- v2: friends (requests + accepted friendships), team flag on challenges, season queries, admin-editable game data.

-- Challenges rolled in a team room keep this flag even after the room itself has expired.
ALTER TABLE challenges ADD COLUMN IF NOT EXISTS team boolean NOT NULL DEFAULT false;
UPDATE challenges SET team = true WHERE room_id IS NOT NULL AND team = false;

-- Friend requests: from_user asks to_user. Accepting turns the request into a friendship.
CREATE TABLE IF NOT EXISTS friend_requests (
  from_user   uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  to_user     uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (from_user, to_user),
  CHECK (from_user <> to_user)
);
CREATE INDEX IF NOT EXISTS friend_requests_to_idx ON friend_requests(to_user);

-- Accepted friendships, stored once per pair (user_a < user_b).
CREATE TABLE IF NOT EXISTS friendships (
  user_a      uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  user_b      uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_a, user_b),
  CHECK (user_a < user_b)
);
CREATE INDEX IF NOT EXISTS friendships_b_idx ON friendships(user_b);

-- Monthly seasons sum points by month.
CREATE INDEX IF NOT EXISTS point_events_created_idx ON point_events(created_at);

-- Admin-edited pools / fun builds and the last patch check.
CREATE TABLE IF NOT EXISTS app_settings (
  key         text PRIMARY KEY,
  value       jsonb NOT NULL,
  updated_at  timestamptz NOT NULL DEFAULT now()
);
