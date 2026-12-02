-- v3: Plan B. A solo challenge may carry alternatives to its champion: a second role with its own champion and a
-- reserve champion per role (see rollPlan in spin.js and evaluate in verify.js).
-- [{ slot: 'a2' | 'b' | 'b2', position, champion: { id, key, name }, build }]; once a challenge was decided through
-- an alternative, that one becomes the challenge's champion and the first pick moves in here as slot 'a'.
ALTER TABLE challenges ADD COLUMN IF NOT EXISTS alts jsonb;
