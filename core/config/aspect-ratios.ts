/**
 * Aspect ratio constants — ONE source of truth for the three formats the
 * assignment mandates. Every ratio-touching piece of code (provider request
 * type, brief schema enum, compositor dimensions, fake image dims) reads from
 * HERE and nowhere else.
 *
 * WHY these three shapes: 1:1 = Instagram feed; 9:16 = Stories / Reels /
 * TikTok; 16:9 = Facebook landscape / YouTube pre-roll. Industry-standard
 * native canvases so the image model generates at the target resolution
 * directly — the compositor never upscales.
 *
 * WHY these pixel sizes: each canvas caps at 1920px on the long edge so it's
 * high-DPI for common social feed rendering without exceeding Stability
 * SD3.5's supported resolution range for aspect_ratio-native generation.
 */

export const ASPECT_RATIOS = ["1:1", "9:16", "16:9"] as const;
export type Ratio = (typeof ASPECT_RATIOS)[number];

/** Native pixel dimensions per ratio. Used by fake providers, the compositor,
 *  and (later) any resize/crop step that needs canonical target dimensions. */
export const RATIO_DIMS: Record<Ratio, { w: number; h: number }> = {
  "1:1": { w: 1080, h: 1080 },
  "9:16": { w: 1080, h: 1920 },
  "16:9": { w: 1920, h: 1080 },
};

/** The portrait/mobile-first canvas has less horizontal room, so headline
 *  sizing needs to bump up. The compositor imports this name (not the string
 *  literal `"9:16"`) so a future change surfaces at the definition, not
 *  scattered across a magic comparison. */
export const PORTRAIT_RATIO: Ratio = "9:16";
