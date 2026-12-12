-- v6: "Role only" challenges. A roll of a role alone can be a challenge too: win a game on that role (or, with
-- "2nd Role", on the second one). Such a challenge names no champion.
ALTER TABLE challenges ALTER COLUMN champion_id DROP NOT NULL;
ALTER TABLE challenges ALTER COLUMN champion_key DROP NOT NULL;
ALTER TABLE challenges ALTER COLUMN champion_name DROP NOT NULL;
ALTER TABLE challenges DROP CONSTRAINT IF EXISTS challenges_spin_type_check;
ALTER TABLE challenges ADD CONSTRAINT challenges_spin_type_check CHECK (spin_type IN ('normal', 'gold', 'role'));
-- (every other challenge keeps its champion, and a role challenge never has one)
ALTER TABLE challenges DROP CONSTRAINT IF EXISTS challenges_role_champion_check;
ALTER TABLE challenges ADD CONSTRAINT challenges_role_champion_check CHECK ((spin_type = 'role') = (champion_id IS NULL));
ALTER TABLE point_events DROP CONSTRAINT IF EXISTS point_events_reason_check;
ALTER TABLE point_events ADD CONSTRAINT point_events_reason_check CHECK (reason IN ('normal_win', 'gold_win', 'role_win'));
