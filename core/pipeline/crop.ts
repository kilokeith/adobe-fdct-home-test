/**
 * Deterministic focal-point crop from the master 16:9 hero to any target ratio.
 *
 * GEOMETRY (why this works):
 *   Source is 16:9 with the product composed at FULL HEIGHT, positioned
 *   left-of-center at a KNOWN horizontal fraction (`PRODUCT_FOCAL_FRACTION_X`)
 *   with a bounded horizontal width. All three target ratios (1:1, 9:16,
 *   16:9) end up narrower than or equal to the source aspect, so the
 *   common case is a HORIZONTAL crop (full source height retained, cut a
 *   narrower vertical band).
 *
 *   The one wrinkle we handle: Stability's SD3.5 Large actually returns a
 *   1344×768 image for `aspect_ratio: "16:9"` — that's aspect 1.750, NOT
 *   the nominal 1.778 we ask for. When our 16:9 TARGET (1920×1080, aspect
 *   1.778) is slightly WIDER than the source, we need a VERTICAL crop
 *   instead (trim a few pixels off top+bottom). Both branches are
 *   implemented; the correct one is picked from the actual source/target
 *   aspect comparison.
 *
 * PROMPT-CROP COUPLING (this is the load-bearing invariant):
 *   The prompt in `hero-prompt.ts` promises the model will place the
 *   product's horizontal center near `PRODUCT_FOCAL_FRACTION_X` and its
 *   vertical center near `PRODUCT_FOCAL_FRACTION_Y`, and keep the
 *   product's horizontal extent within `MAX_PRODUCT_WIDTH_FRACTION`. This
 *   module ANCHORS crops on that promise rather than using Sharp's
 *   `attention` gravity. If the model violates the promise (subject way
 *   off-center, subject too wide), crops WILL clip — that's a prompt
 *   regression, not a crop bug.
 *
 * WHY `.extract()` FIRST, then `.resize()`: two-step gives us explicit
 * control over the source rectangle before Sharp handles any scaling. A
 * single `.resize({ fit: "cover", position: {...} })` would compute the
 * same rectangle internally but hide it — harder to reason about, harder
 * to debug when crops surprise.
 */
import sharp from "sharp";
import { RATIO_DIMS, type Ratio } from "../config/aspect-ratios";

/**
 * Horizontal center of the product in the source hero, as a fraction of
 * source width. 0.0 = left edge, 1.0 = right edge. 0.20 = 20% from left.
 *
 * This value is what the prompt promises AND what the 1:1 crop assumes.
 * The 9:16 crop deliberately does NOT anchor here (see
 * `CROP_FOCAL_X_FOR_RATIO` below). Change here → change `hero-prompt.ts`
 * composition rule about horizontal placement.
 */
export const PRODUCT_FOCAL_FRACTION_X = 0.2;

/**
 * Per-ratio horizontal focal fraction for the crop window.
 *
 * WHY per-ratio (rather than one focal point):
 *   - `1:1` (feed square): the product-focused framing works — square
 *     with the product on the left and copy/background space on the
 *     right reads as a natural product ad.
 *   - `9:16` (Stories / Reels / TikTok): a portrait crop anchored on the
 *     left of a wide source produces an off-balance vertical composition.
 *     Centering the crop horizontally gives a balanced portrait band from
 *     the middle of the scene. TRADEOFF: the product (placed at ~20% x in
 *     the source) may sit near the LEFT EDGE of the 9:16 crop or fall
 *     outside it entirely, depending on the crop window. That's an
 *     intentional design choice — portrait tiles trade product prominence
 *     for compositional balance. Revisit by moving `PRODUCT_FOCAL_FRACTION_X`
 *     closer to 0.35 if the product must appear in every ratio.
 *   - `16:9` (landscape): with our source-vs-target aspect delta, this
 *     ratio takes the VERTICAL crop branch, so the horizontal focal is
 *     moot. Value kept aligned with the product focal for consistency
 *     if a future source ratio makes horizontal crop possible here.
 */
export const CROP_FOCAL_X_FOR_RATIO: Record<Ratio, number> = {
  "1:1": PRODUCT_FOCAL_FRACTION_X, // 0.20 — product-anchored
  "9:16": 0.5, // horizontal center of source
  "16:9": PRODUCT_FOCAL_FRACTION_X, // moot for the vertical-crop branch
};

/**
 * Vertical center of the product in the source hero. The prompt asks for
 * a vertically centered product with a small top/bottom margin, so 0.5
 * is the correct focal point. Used only by the vertical-crop branch,
 * which fires when the target aspect exceeds the source aspect (typically
 * a few pixels of trim for Stability's 1.75 → nominal 1.778 delta).
 */
export const PRODUCT_FOCAL_FRACTION_Y = 0.5;

/**
 * Maximum horizontal extent of the product, as a fraction of source width.
 *
 * Constraint: the tightest crop we produce (9:16 from 16:9) has a source-
 * space window that is (target_aspect × source_height) wide, or roughly
 * 31.6% of the 16:9 source's width. The product must fit within that
 * window with a little margin. 0.28 gives us ~3% clearance to either side
 * even in the worst-case slice.
 */
export const MAX_PRODUCT_WIDTH_FRACTION = 0.28;

/** Treat aspects within this delta as exactly equal — skip the extract
 *  step and just resize. Kept very tight (0.001) so any real mismatch —
 *  even a fractional-percent one like Stability's 1.75 vs. our 1.778 —
 *  routes through the appropriate crop branch. */
const ASPECT_EPSILON = 0.001;

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

/**
 * Crop the master hero to the canonical dimensions of `ratio`.
 * Returns a PNG-encoded Buffer sized exactly to `RATIO_DIMS[ratio]`.
 */
export async function cropToRatio(hero: Buffer, ratio: Ratio): Promise<Buffer> {
  const { w: targetW, h: targetH } = RATIO_DIMS[ratio];
  const meta = await sharp(hero).metadata();
  const sourceW = meta.width!;
  const sourceH = meta.height!;

  const targetAspect = targetW / targetH;
  const sourceAspect = sourceW / sourceH;

  // Aspects match exactly (identity ratios like 1:1 → 1:1): no crop,
  // just normalize dimensions.
  if (Math.abs(sourceAspect - targetAspect) < ASPECT_EPSILON) {
    return sharp(hero).resize(targetW, targetH).png().toBuffer();
  }

  if (targetAspect < sourceAspect) {
    // Target NARROWER than source → cut a vertical band. Full source
    // height retained; horizontal window sized to hit target aspect,
    // anchored on the ratio-specific focal x (product-anchored for 1:1,
    // center-anchored for 9:16 — see `CROP_FOCAL_X_FOR_RATIO`).
    const cropH = sourceH;
    const cropW = Math.round(sourceH * targetAspect);
    const focalX = sourceW * CROP_FOCAL_X_FOR_RATIO[ratio];
    const left = Math.round(clamp(focalX - cropW / 2, 0, sourceW - cropW));

    return sharp(hero)
      .extract({ left, top: 0, width: cropW, height: cropH })
      .resize(targetW, targetH)
      .png()
      .toBuffer();
  }

  // Target WIDER than source → cut a horizontal band. Full source width
  // retained; vertical window sized to hit target aspect, centered on the
  // product's known vertical center. This is the branch that fires when
  // Stability returns 1344×768 (1.750) for a target of 1920×1080 (1.778).
  const cropW = sourceW;
  const cropH = Math.round(sourceW / targetAspect);
  const focalY = sourceH * PRODUCT_FOCAL_FRACTION_Y;
  const top = Math.round(clamp(focalY - cropH / 2, 0, sourceH - cropH));

  return sharp(hero)
    .extract({ left: 0, top, width: cropW, height: cropH })
    .resize(targetW, targetH)
    .png()
    .toBuffer();
}
