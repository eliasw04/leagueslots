// Position metadata and map geometry (board coordinates 0–100).
export const POSITIONS = ['TOP', 'JUNGLE', 'MIDDLE', 'BOTTOM', 'UTILITY'];

export const ICON = {
  TOP: '/assets/icons/Top_icon.png',
  JUNGLE: '/assets/icons/Jungle_icon.png',
  MIDDLE: '/assets/icons/Middle_icon.png',
  BOTTOM: '/assets/icons/Bottom_icon.png',
  UTILITY: '/assets/icons/Support_icon.png',
};

// Badge anchors, placed on the lanes like the reference board.
export const ANCHOR = {
  TOP: [16, 16],
  JUNGLE: [26, 58],
  MIDDLE: [50, 50],
  UTILITY: [62, 80],
  BOTTOM: [84, 84],
};

// Lane highlight drawn when a position is rolled.
export const LANE = {
  TOP: 'M8 72 L7 7 L72 8',
  JUNGLE: 'M15 82 C34 74 18 62 31 50 S47 31 28 22',
  MIDDLE: 'M17 83 L83 17',
  BOTTOM: 'M28 92.6 L93 93 L92.6 28',
  UTILITY: 'M28 92.6 L93 93 L92.6 28',
};

// Lolalytics lane names (existing build links are kept).
export const LOLA_LANE = { TOP: 'top', JUNGLE: 'jungle', MIDDLE: 'middle', BOTTOM: 'bottom', UTILITY: 'support' };
export const UGG_ROLE = { TOP: 'top', JUNGLE: 'jungle', MIDDLE: 'mid', BOTTOM: 'adc', UTILITY: 'support' };
export const OPGG_ROLE = { TOP: 'top', JUNGLE: 'jungle', MIDDLE: 'mid', BOTTOM: 'adc', UTILITY: 'support' };
