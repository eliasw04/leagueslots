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

`rift-winter.jpg`: the winter stage, made by `scripts/make-winter-stage.py` from two pictures:
- the surroundings (walls, cliffs, sky) are `rift-2560.jpg` in a winter grade (snow, a cold night sky; the grade of
  `scripts/make-winter-rift.py`). The two towers of the artwork that the real map does not have (the arches with the
  red crystal behind the red base, the round tower under the blue base) are taken off: filled with the sky, the crag
  and the front wall next to them, their light matched along the border; the rails run on where they stood;
- the top of the island is the real winter Summoner's Rift: an aerial picture of the map (the field with both bases,
  its walls and the fir forest around it) in perspective, with its own colours, light and detail. Its edge is not cut
  along a line: the forest thins out towards the cliffs and sinks into the dark, the fog around the map in the picture
  is left out, at the back the map ends under the artwork's rail, at the front the rail and the wall stand in front of
  it. The map is © Riot Games (same policy as above). The
  aerial picture was supplied by the site owner and comes from a frame a leaks channel published; the channel's logo
  in it (bottom centre of the field) is painted out by the script (`LOGO_*`), so no third party's mark is in the
  stage. A picture published by Riot would be the better source; the script takes any such picture (see its header).
- the beams: the blue one of the artwork is drawn on down to the blue nexus of the real map; the red one is the same
  light in red, over the red nexus.

`rift-winter-3840.jpg` is the same stage in 3840 x 2160, made from `rift-3840.jpg` (the script's last argument, 3).
The steps are in the header of `scripts/make-winter-stage.py`.

When a picture changes, raise its `?v=` in `public/js/stage.js` (`ART`), because assets are cached for a week,
and copy the geometry the script prints into `public/js/positions.js` (`WINTER`). Shown from 1 December to
6 January (or as long as the game's own winter map is around, see `lib/maptheme.js`).

`thumbs/*.jpg` (480 x 270): the map picker's previews, cut out of the pictures above (the island and what stands
around it). After a picture changes, cut its preview again and raise the `?v=` in `public/js/mappicker.js`.
