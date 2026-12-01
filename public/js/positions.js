// Position metadata and geometry on the Summoner's Rift artwork (16:9 "world").
export const POSITIONS = ['TOP', 'JUNGLE', 'MIDDLE', 'BOTTOM', 'UTILITY'];

export const ICON = {
  TOP: '/assets/icons/Top_icon.png',
  JUNGLE: '/assets/icons/Jungle_icon.png',
  MIDDLE: '/assets/icons/Middle_icon.png',
  BOTTOM: '/assets/icons/Bottom_icon.png',
  UTILITY: '/assets/icons/Support_icon.png',
};

// Badge anchors in % of the artwork (1280×720): on the real lanes of the floating Rift.
export const ANCHOR = {
  TOP: [32.7, 30.3],
  JUNGLE: [37.7, 44.2],
  MIDDLE: [48.4, 43.3],
  UTILITY: [57.5, 63.5],
  BOTTOM: [66.6, 62.1],
};

// Lane highlight drawn when a position is rolled (viewBox 0 0 160 90 = artwork pixels / 8).
export const LANE = {
  TOP: 'M49.4 46.9 L51.3 29 Q51.5 26.5 53.8 26.3 L88.1 25',
  JUNGLE: 'M56.9 47.3 C60 43.1 63.1 41.9 61.9 38.1 S56.9 31.9 60 28.5',
  MIDDLE: 'M62.5 48.1 L71.3 43.1 L77.5 38.8 L83.8 35 L89.4 31.5',
  BOTTOM: 'M63.1 56.9 L105 56.5 Q107.3 56.3 107.3 54 L106.3 35',
  UTILITY: 'M63.1 56.9 L105 56.5 Q107.3 56.3 107.3 54 L106.3 35',
};

// Lolalytics lane names (existing build links are kept).
export const LOLA_LANE = { TOP: 'top', JUNGLE: 'jungle', MIDDLE: 'middle', BOTTOM: 'bottom', UTILITY: 'support' };
export const UGG_ROLE = { TOP: 'top', JUNGLE: 'jungle', MIDDLE: 'mid', BOTTOM: 'adc', UTILITY: 'support' };
export const OPGG_ROLE = { TOP: 'top', JUNGLE: 'jungle', MIDDLE: 'mid', BOTTOM: 'adc', UTILITY: 'support' };
