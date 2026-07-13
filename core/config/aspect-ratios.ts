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
 *  scattered across a magic comparison. Applies to TEXT PLACEMENT only —
 *  the hero image is generated at `HERO_SOURCE_RATIO` regardless. */
export const PORTRAIT_RATIO: Ratio = "9:16";

/**
 * Ratio the image provider is asked to generate at, exactly once per
 * product. All three deliverable ratios are derived from this source via
 * `core/pipeline/crop.ts`.
 *
 * WHY 16:9 — the only geometry that lets a single source hero survive to
 * all three ratios without slicing the subject:
 *
 *   - Wide source (16:9) with a FULL-HEIGHT product placed left-of-center:
 *     every target crop is a HORIZONTAL cut. Vertical extent is never
 *     trimmed, so a full-height product survives every ratio.
 *   - Tall source (9:16) crops well to 9:16 but has to slice horizontal
 *     bands for 1:1 and 16:9 — a tall product gets its top/bottom clipped.
 *     Tried in the prior iteration; user observed the clipping.
 *   - Square source (1:1) with a small centered subject also survives,
 *     but shrinks the product in every ratio and both non-square crops
 *     require ~2× upscaling. Tried in the prior iteration too.
 *
 * The pipeline pairs this source ratio with a KNOWN horizontal focal
 * point for the subject (see `crop.ts::PRODUCT_FOCAL_FRACTION_X`) — the
 * prompt and the crop code agree on where the subject lives, so the crop
 * is deterministic rather than saliency-guessed.
 *
 * UPSCALE PROFILE (SD3.5 Large returns ~1344×768 for 16:9):
 *   - 16:9 out (1920×1080): ~1.4× upscale from a same-aspect resize.
 *   - 1:1  out (1080×1080): ~1.4× upscale from a 768×768 extract.
 *   - 9:16 out (1080×1920): ~2.5× upscale from a 432×768 extract.
 * Worst case (9:16) is comparable to the prior schemes; the others are
 * strictly better. Subject preservation matters more than pixel budget
 * for an ad hero — noted in README.
 */
export const HERO_SOURCE_RATIO: Ratio = "16:9";
