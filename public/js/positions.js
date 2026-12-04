// Position metadata and geometry on the Summoner's Rift artwork (16:9 "world").
export const POSITIONS = ['TOP', 'JUNGLE', 'MIDDLE', 'BOTTOM', 'UTILITY'];

export const ICON = {
  TOP: '/assets/icons/Top_icon.png',
  JUNGLE: '/assets/icons/Jungle_icon.png',
  MIDDLE: '/assets/icons/Middle_icon.png',
  BOTTOM: '/assets/icons/Bottom_icon.png',
  UTILITY: '/assets/icons/Support_icon.png',
};

// Where things are on the stage. Both maps (the normal one and the winter one) are the real map drawn into the island
// of the artwork, laid onto the same place, so they share one geometry (scripts/make-rift-stage.py prints it):
//   ANCHOR         role badges, in % of the artwork
//   LANE           the ground that lights up when a position is rolled: the middle of the lane's path from the blue
//                  base to the red one, in units of the artwork / 8 (viewBox 0 0 160 90)
//   JUNGLE_GROUND  the two areas between the lanes (forests and river), same units
//   laneWidth      how wide a lane's light is, same units
// (The artwork's own painted map, which the switched-off themes of scripts/make-theme-rift.py still show, had other
// places; they are in the Git history of this file.)
const REAL_MAP = {
  ANCHOR: {
    TOP: [33.9, 31.1],
    JUNGLE: [38.8, 41.4],
    MIDDLE: [48.6, 43.6],
    UTILITY: [56.2, 63.3],
    BOTTOM: [64.7, 60.6],
  },
  LANE: {
    TOP: 'M48.6 45.7 L49.7 39.8 L51.4 32.7 L52.9 29.1 L55.6 26.9 L61.1 26.3 L78.2 26.1 L89.8 25.9',
    MIDDLE: 'M62.1 47.1 L67.9 44.1 L77.8 39.3 L84.0 35.8 L90.0 32.5',
    BOTTOM: 'M65.1 57.1 L78.5 57.1 L95.2 56.8 L101.0 55.9 L104.3 53.6 L105.2 49.4 L104.3 44.2 L103.4 38.9 L103.1 34.4',
    UTILITY: 'M65.1 57.1 L78.5 57.1 L95.2 56.8 L101.0 55.9 L104.3 53.6 L105.2 49.4 L104.3 44.2 L103.4 38.9 L103.1 34.4',
  },
  JUNGLE_GROUND: [
    'M53.2 43.7 L53.7 36.1 L54.9 30.9 L58.0 28.4 L66.4 28.1 L85.9 27.8 L87.8 31.0 L86.9 32.5 L82.3 34.5 L76.1 37.8 L69.4 41.2 L64.3 43.9 L60.0 44.8 Z',
    'M66.3 46.7 L71.4 44.3 L78.5 40.7 L85.7 36.9 L91.1 34.4 L100.6 35.1 L100.7 39.8 L101.7 45.1 L102.2 50.2 L100.8 53.6 L95.4 55.1 L78.5 55.4 L67.8 55.3 L66.3 54.5 L65.6 48.6 Z',
  ],
  laneWidth: 4.2,
};
const GEOMETRY = { classic: REAL_MAP, winter: REAL_MAP };
export const geometry = (theme) => GEOMETRY[theme] || REAL_MAP;

// Lolalytics lane names (existing build links are kept).
export const LOLA_LANE = { TOP: 'top', JUNGLE: 'jungle', MIDDLE: 'middle', BOTTOM: 'bottom', UTILITY: 'support' };
export const UGG_ROLE = { TOP: 'top', JUNGLE: 'jungle', MIDDLE: 'mid', BOTTOM: 'adc', UTILITY: 'support' };
export const OPGG_ROLE = { TOP: 'top', JUNGLE: 'jungle', MIDDLE: 'mid', BOTTOM: 'adc', UTILITY: 'support' };
