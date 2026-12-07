-- v6: a room roll holds the room while it is made. Two rolls arriving together (two tabs, a retried request)
-- would otherwise both take the same number, and the room would show one while the players play the other.
ALTER TABLE rooms ADD COLUMN IF NOT EXISTS spinning_until timestamptz;
