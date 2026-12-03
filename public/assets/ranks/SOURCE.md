`wings-<tier>.webp`: the rank wings of the League of Legends client
(`plugins/rcp-fe-lol-static-assets/global/default/images/ranked-emblem/wings/wings_<tier>.png`, via CommunityDragon),
scaled to 432 px width and re-encoded as WebP. © Riot Games. Used under Riot's "Legal Jibber Jabber" policy for free
fan projects; the stream overlay they are for carries no footer, the notice is on the site itself.

The ring of every tier sits at the same place: its centre at 50 % of the width and 60 % of the height, its diameter a
third of the width. The overlay (`public/css/stream.css`) puts the player's profile picture there.

In the project so far: `gold`, `emerald`, `master`. The other seven (`iron`, `bronze`, `silver`, `platinum`, `diamond`,
`grandmaster`, `challenger`) are made with `scripts/make-rank-wings.py` on a machine that can reach CommunityDragon;
then add their names to `WINGS` in `public/js/stream.js`. Until then the overlay shows a plain ring in the tier's
colour for them.
