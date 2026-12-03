`rift.jpg`: Summoner's Rift artwork from the League of Legends client
(`plugins/rcp-be-lol-game-data/.../gamemodeassets/classic_sru/img/map-south.png`, via CommunityDragon),
re-encoded as JPEG. © Riot Games. Used under Riot's "Legal Jibber Jabber" policy for free fan projects;
the required notice is in the site footer. It exists in 1280 x 720 only. The site no longer shows this file
itself (it stays as the original the others are made from):

`rift-2560.jpg`, `rift-3840.jpg`: the same artwork for the stage, enlarged. A desktop window draws the stage 2400 to
5000 px wide, so the 1280 px original was stretched to twice its size and more. `map-south.png` was enlarged four
times with the Real-ESRGAN network (`scripts/upscale-art.py`) and scaled down to 2560 x 1440 and 3840 x 2160
(Lanczos; JPEG quality 86, full colour resolution). The network redraws edges and brushwork at the larger size;
detail the original does not have is its guess, not Riot's drawing. Scaled back to 1280 px the result differs from
the original by less than the JPEG above does. `public/js/stage.js` picks the size by how wide the stage is drawn
in device pixels (`LARGE_FROM`).

`rift-winter.jpg`: the winter stage. Two pictures made into one:
- the surroundings (walls, cliffs, sky, the tower under the blue base, the crystal of the red base) are `rift.jpg`
  in a winter grade (snow, a cold night sky), made with `scripts/make-winter-rift.py`;
- the field on top of the island (except the blue base and the walls and crystal of the red one, which keep the artwork's drawing in the field's colours) is the real winter Summoner's Rift,
  drawn into it by `scripts/make-winter-stage.py` in the colours of the aerial picture:
  an aerial picture of the map is laid on the island in perspective and painted over (its colours flattened into
  brush-like patches), so it reads as part of the painting. The map is © Riot Games (same policy as above). The
  aerial picture was supplied by the site owner and comes from a frame a leaks channel published; the channel's logo
  in it (bottom centre of the field) is painted out by the script (`LOGO_*`), so no third party's mark is in the
  stage. A picture published by Riot would be the better source; the script takes any such picture (see its header).

`rift-winter-3840.jpg` is the same stage in 3840 x 2160 (the script's last argument, 3). Since December 2026 the
surroundings of both are no longer the 1280 px grade stretched, but that grade enlarged with
`scripts/upscale-art.py` (the steps are in the header of `scripts/make-winter-stage.py`).

When a picture changes, raise its `?v=` in `public/js/stage.js` (`ART`), because assets are cached for a week,
and copy the geometry the script prints into `public/js/positions.js` (`WINTER`). Shown from 1 December to
6 January (or as long as the game's own winter map is around, see `lib/maptheme.js`).

`thumbs/*.jpg` (480 x 270): the map picker's previews, cut out of the pictures above (the island and what stands
around it). After a picture changes, cut its preview again and raise the `?v=` in `public/js/mappicker.js`.
