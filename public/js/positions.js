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
  TOP: [13.5, 13.5],
  JUNGLE: [27, 57],
  MIDDLE: [50, 50],
  UTILITY: [64, 83],
  BOTTOM: [86.5, 86.5],
};

// Lane highlight drawn when a position is rolled.
export const LANE = {
  TOP: 'M8.7 66 L8.7 23 Q8.7 8.7 23 8.7 L66 8.7',
  JUNGLE: 'M15 82 C34 74 18 62 31 50 S47 31 28 22',
  MIDDLE: 'M22 78 L78 22',
  BOTTOM: 'M34 91.3 L77 91.3 Q91.3 91.3 91.3 77 L91.3 34',
  UTILITY: 'M34 91.3 L77 91.3 Q91.3 91.3 91.3 77 L91.3 34',
};

// Lolalytics lane names (existing build links are kept).
export const LOLA_LANE = { TOP: 'top', JUNGLE: 'jungle', MIDDLE: 'middle', BOTTOM: 'bottom', UTILITY: 'support' };
export const UGG_ROLE = { TOP: 'top', JUNGLE: 'jungle', MIDDLE: 'mid', BOTTOM: 'adc', UTILITY: 'support' };
export const OPGG_ROLE = { TOP: 'top', JUNGLE: 'jungle', MIDDLE: 'mid', BOTTOM: 'adc', UTILITY: 'support' };
