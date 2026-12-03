`rift.jpg`: Summoner's Rift artwork from the League of Legends client
(`plugins/rcp-be-lol-game-data/.../gamemodeassets/classic_sru/img/map-south.png`, via CommunityDragon),
re-encoded as JPEG. © Riot Games. Used under Riot's "Legal Jibber Jabber" policy for free fan projects;
the required notice is in the site footer.

`rift-winter.jpg`: the winter stage. It is `rift.jpg` (the artwork above, © Riot Games, same policy) under snow at
night: the grade of `scripts/make-winter-rift.py` (snow on the ground and the firs, a frozen river, a cold sky),
then `scripts/make-theme-rift.py` (theme `winter`) draws onto it what the real winter map shows: the turrets along the
three lanes with their fires, the inhibitors at the mouths of the bases, the lanes as trodden paths, cracks in the ice
and the pits of Baron and the Dragon, stars over the clouds. The walls, the tower under the blue base with its nexus
and beam, and the red crystal are the artwork's own, so both bases match. Nothing in it comes from anywhere else, and
there is no third party's mark in it. Same geometry as `rift.jpg`. Shown from 1 December to 6 January (or as long
as the game's own winter map is around, see `lib/maptheme.js`).

`rift-bloodmoon.jpg`, `rift-highnoon.jpg`, `rift-katarina.jpg`: the themed maps. All are `rift.jpg` (the artwork
above, © Riot Games, same policy) regraded and drawn over by `scripts/make-theme-rift.py`: nothing in them comes from
anywhere else, and there is no third party's mark in them. Blood Moon: crimson forests, pale lanes with paper lanterns, a dark red river,
a red moon, a bare branch, far towers. High Noon: scorched forests, dusty lanes, the river as glowing rock, rails and
a small train on the middle lane, a low sun, a water tower, a wind pump, cacti. Katarina: Bilgewater at night in the
green of her first look (Mercenary Katarina): a town piled up a headland with a light at its end, a ship before the
moon, fog on the sea, the lanes as board walks, plain blades standing in them, a ship's wheel of blades where the
middle lane crosses the river; on the banners and on the ship's main sail the map's own sign, two crossed blades in a
ring (our drawing, not a crest of Riot's). The themes take their names and mood from Riot's skin lines and champion;
no skin artwork, logo, crest or character is in these pictures. (The two framed pictures the page shows on the
Katarina map are not part of the picture: the browser loads Riot's own artwork from Riot's server, see `FIGURES` in
`public/js/stage.js`.) They are computed, not painted: fine for the
stage's size, coarse when enlarged. Same proportions and geometry as `rift.jpg` (see `GEOMETRY` in
`public/js/positions.js`). A player sees them when they pick them in the map picker, when the operator has put one
up on the admin page (for everyone who has not picked), or with `?map=bloodmoon` / `?map=highnoon` / `?map=katarina`
in the address for a preview. After a change raise their `?v=` in `stage.js`.

`thumbs/*.jpg` (480 x 270): the map picker's previews, cut out of the pictures above (the island and what stands
around it). After a picture changes, cut its preview again and raise the `?v=` in `public/js/mappicker.js`.
