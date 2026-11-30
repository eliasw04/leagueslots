# Riot Developer Portal – product application (LeagueSlots)

Text used for "Register Product" on https://developer.riotgames.com. Update the URLs if the domain changes.

**Product name:** LeagueSlots
**Game focus:** League of Legends
**Product URL:** https://leagueslots.vercel.app (planned domain: https://leagueslots.gg)
**Privacy policy:** https://leagueslots.vercel.app/privacy
**Legal notice:** https://leagueslots.vercel.app/impressum
**RSO redirect URI:** https://leagueslots.vercel.app/api/auth/callback (scopes: openid cpid)
**Logo:** https://leagueslots.vercel.app/assets/icon-512.png

## Short description

LeagueSlots is a free randomizer and challenge tracker for League of Legends. Players roll a random position and
champion, play the game, and LeagueSlots verifies the result from Match-V5 data to award points, unlock champions in a
personal collection and rank players on an opt-in leaderboard.

## Detailed description

**What it does**
Players roll a random position (Top, Jungle, Mid, ADC, Support) and a champion that fits it, either solo or for a
premade team of 2–5 players (every player gets a different position and champion). About 10% of rolls are "Gold Spins"
that add an off-meta fun build (summoner spells, runes, core items). Each roll creates one challenge: win a game with
that champion on that position, and for Gold Spins follow the fun build. Completed challenges earn points and unlock
the champion in the player's collection.

**How Riot data is used**
- Riot Sign On (openid, cpid) to link the player's own Riot account. We never see passwords; the access token is used
  once for /riot/account/v1/accounts/me and then discarded.
- Account-V1 (account and region) and Summoner-V4 (profile icon only).
- Match-V5: match IDs by PUUID with startTime set to the time of the roll, match details, and the timeline only for
  Gold Spins (to check items and purchase order). Only games started after the roll and only Summoner's Rift queues
  count, remakes are ignored, and each match counts once per player.
- Data Dragon for champion, item, rune and spell data and images.

**Volume and rate limits**
Matches are checked when the player opens the site, via a throttled "check now" button, and by a background job.
Evaluated matches are stored so they are never fetched twice, and 429 / Retry-After is respected. Expected traffic
is a small community, well within production limits.

**Player data and privacy**
Stored: PUUID, Riot ID, region, profile icon ID, challenge results and points. Players only appear on the leaderboard
or a public profile after explicit opt-in, and can export or delete all of their data at any time.

**No gambling, no monetization**
LeagueSlots is free. There are no stakes, no wagers, no purchases, no real-money or in-game prizes and no betting on
match outcomes. The slot-machine design is only a visual metaphor for the randomizer. Points have no monetary value
and cannot be bought, sold or traded.

**Fair play and legal**
No in-game advantage, no overlay and no scouting of other players: only the signed-in player's own matches are
evaluated. The Riot Games legal disclaimer is shown on every page. The LeagueSlots logo and map artwork are our own;
champion, item and rune images come from Data Dragon.
