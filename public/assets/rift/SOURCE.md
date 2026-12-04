`rift.jpg`: Summoner's Rift artwork from the League of Legends client
(`plugins/rcp-be-lol-game-data/.../gamemodeassets/classic_sru/img/map-south.png`, via CommunityDragon),
re-encoded as JPEG. © Riot Games. Used under Riot's "Legal Jibber Jabber" policy for free fan projects;
the required notice is in the site footer. It exists in 1280 x 720 only. The site no longer shows this file
itself (it stays as the original the others are made from):

`rift-2560.jpg`, `rift-3840.jpg`: the same artwork for the stage, enlarged (both stage pictures below are made from
them; the site does not show them as they are). A desktop window draws the stage 2400 to
5000 px wide, so the 1280 px original was stretched to twice its size and more. `map-south.png` was enlarged four
times with the Real-ESRGAN network (`scripts/upscale-art.py`) and scaled down to 2560 x 1440 and 3840 x 2160
(Lanczos; JPEG quality 86, full colour resolution). The network redraws edges and brushwork at the larger size;
detail the original does not have is its guess, not Riot's drawing. Scaled back to 1280 px the result differs from
the original by less than the JPEG above does. `public/js/stage.js` picks the size by how wide the stage is drawn
in device pixels (`LARGE_FROM`).

`rift-classic.jpg`: the normal stage, made by `scripts/make-rift-stage.py classic` from two pictures:
- the surroundings (walls, cliffs, sky) are `rift-2560.jpg` in its own colours. The two towers of the artwork that the
  real map does not have are taken off as on the winter stage (below);
- the top of the island is the real Summoner's Rift: a picture of the whole map seen at an angle from above (the field
  with both bases, its walls and the forest around it; supplied by the site owner, 1200 x 798 pixels), in perspective,
  with its own colours, light and detail. Its edge is made as on the winter stage; the light green haze and the
  painted mountains around the map in the picture are left out, and so is a lit ledge behind the top left corner of
  the field. The map is © Riot Games (same policy as above). There is no mark of anyone else in the picture.
  At 1200 pixels the picture is smaller than the stage draws it, so it is enlarged first, like the artwork:
  `python3 scripts/upscale-art.py RealESRGAN_x4plus.pth 4 classic-map-1200.png classic-map.png 3600 2394 --keep-colours`
  (four times with Real-ESRGAN, scaled to three times, its light and colours kept: the network alone made it about
  5 % darker). Compared on the stage with the picture merely scaled up, the edges of walls, rocks and trees come out
  clean instead of blocky; the grass turns a little smoother.
- the beams as on the winter stage.
The picture lies where the winter picture lies (the script's `frame`: where each point of the winter picture is in
this one). It was found by matching the two pictures: the edges of walls, pits and camps, made independent of the
light (gradient magnitude over its local average), aligned with OpenCV's `findTransformECC` (a homography), checked by
eye at both nexuses, Baron and the dragon. A larger copy of the same picture needs nothing new; another picture needs
`frame` found again. `rift-classic-3840.jpg` is the same stage in 3840 x 2160, made from `rift-3840.jpg`.

`rift-winter.jpg`: the winter stage, made by `scripts/make-rift-stage.py winter` from two pictures:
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
Shown from 1 December to 6 January (or as long as the game's own winter map is around, see `lib/maptheme.js`).

The steps are in the header of `scripts/make-rift-stage.py`. When a picture changes, raise its `?v=` in
`public/js/stage.js` (`ART`), because assets are cached for a week, and copy the geometry the script prints into
`public/js/positions.js` (`REAL_MAP`, the same for both maps).

`thumbs/*.jpg` (480 x 270): the map picker's previews, cut out of the pictures above (the island and what stands
around it). After a picture changes, cut its preview again and raise the `?v=` in `public/js/mappicker.js`.
