`champion-roll.mp3`: the roll sound for the champion reel (a ratchet that ticks ever more slowly, a pause, the
reveal). It is LeagueSlots' own sound, generated from scratch by `scripts/make-roll-sound.py`: every click and
the boom are computed (filtered noise and sine tones); no recording and no part of any other sound is in it.

    python3 scripts/make-roll-sound.py roll.wav
    ffmpeg -i roll.wav -codec:a libmp3lame -q:a 3 public/assets/sounds/champion-roll.mp3

The reels follow its timeline; the times are in `public/js/reel.js` (`TIMELINE`), `public/js/sound.js`
(`REVEAL_AT`) and at the top of the script. They have to stay the same in all three places.
