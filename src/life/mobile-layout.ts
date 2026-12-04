/** Shared Chinese master: 9:16 (width:height), square pixels. Margins are project QA
 * targets for regular mobile feeds, not an official or immutable platform mask. */
export const LIFE_MOBILE = {
  width: 1080, height: 1920,
  safe: { left: 112, top: 224, right: 864, bottom: 1440 },
  caption: { x: 112, y: 1264, width: 752, height: 144, size: 40, linePitch: 44 },
} as const;
