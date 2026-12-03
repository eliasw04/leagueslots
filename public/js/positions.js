// Position metadata and geometry on the Summoner's Rift artwork (16:9 "world").
export const POSITIONS = ['TOP', 'JUNGLE', 'MIDDLE', 'BOTTOM', 'UTILITY'];

export const ICON = {
  TOP: '/assets/icons/Top_icon.png',
  JUNGLE: '/assets/icons/Jungle_icon.png',
  MIDDLE: '/assets/icons/Middle_icon.png',
  BOTTOM: '/assets/icons/Bottom_icon.png',
  UTILITY: '/assets/icons/Support_icon.png',
};

// Where things are on the stage artwork (every map is the classic picture regraded, so all share this geometry):
//   ANCHOR         role badges, in % of the artwork
//   LANE           the ground that lights up when a position is rolled: the middle of the lane's path from the blue
//                  base to the red one, in units of the artwork / 8 (viewBox 0 0 160 90)
//   JUNGLE_GROUND  the two areas between the lanes (forests and river), same units
//   laneWidth      how wide a lane's light is, same units
const CLASSIC = {
  ANCHOR: {
    TOP: [32.7, 30.3],
    JUNGLE: [37.7, 44.2],
    MIDDLE: [48.4, 43.3],
    UTILITY: [57.5, 63.5],
    BOTTOM: [66.6, 62.1],
  },
  LANE: {
    TOP: 'M50.4 48.6 L51.6 43 L52.8 35 L53.3 30 Q53.6 26.4 57.2 26.3 L89.6 25.9',
    MIDDLE: 'M62.3 49.4 L90.6 31.3',
    BOTTOM: 'M63.4 57.5 L101 56.9 Q107.5 56.9 107 51.6 L105.3 39.5 L104.5 33.9',
    UTILITY: 'M63.4 57.5 L101 56.9 Q107.5 56.9 107 51.6 L105.3 39.5 L104.5 33.9',
  },
  JUNGLE_GROUND: [
    'M55.5 30.2 L57 28.5 L87.8 28.2 L89.3 29.6 L61.4 47.5 L56 47.3 L55 40 Z',
    'M64.6 51.4 L91.6 33.5 L101.4 34.7 L104.4 50 L103.9 53.4 L101 54.9 L66.2 55.2 L64.3 53.6 Z',
  ],
  laneWidth: 3.4,
};
// (Winter, Blood Moon, High Noon and Katarina are the classic picture in other colours: everything sits where it sits there)
export const geometry = () => CLASSIC;

// Lolalytics lane names (existing build links are kept).
export const LOLA_LANE = { TOP: 'top', JUNGLE: 'jungle', MIDDLE: 'middle', BOTTOM: 'bottom', UTILITY: 'support' };
export const UGG_ROLE = { TOP: 'top', JUNGLE: 'jungle', MIDDLE: 'mid', BOTTOM: 'adc', UTILITY: 'support' };
export const OPGG_ROLE = { TOP: 'top', JUNGLE: 'jungle', MIDDLE: 'mid', BOTTOM: 'adc', UTILITY: 'support' };
