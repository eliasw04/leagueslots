`champion-roll.mp3`: the roll sound for the champion reel (a ratchet that ticks ever more slowly, a pause, the
reveal). It is LeagueSlots' own sound, generated from scratch by `scripts/make-roll-sound.py`: every click and
the boom are computed (filtered noise and sine tones); no recording and no part of any other sound is in it.

    python3 scripts/make-roll-sound.py roll.wav
    ffmpeg -i roll.wav -codec:a libmp3lame -q:a 3 public/assets/sounds/champion-roll.mp3

The reels follow its timeline; the times are in `public/js/reel.js` (`TIMELINE`), `public/js/sound.js`
(`REVEAL_AT`) and at the top of the script. They have to stay the same in all three places.

`role-roll.mp3`: the sounds of the role roulette, generated the same way by `scripts/make-role-sound.py`: six
ticks of the same ratchet (one per slot of 0.34 s) and the hit when the role locks in. The page plays them one
at a time (`ROLE` in `public/js/sound.js`); the slot times there and at the top of the script have to match.

    python3 scripts/make-role-sound.py role.wav
    ffmpeg -i role.wav -codec:a libmp3lame -q:a 3 public/assets/sounds/role-roll.mp3
