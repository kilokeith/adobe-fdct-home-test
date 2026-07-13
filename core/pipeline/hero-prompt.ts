/**
 * Hero prompt builder.
 *
 * WHY a dedicated module: the model gets ONE string to determine the visual;
 * getting that one string right is the difference between "usable across
 * three ratios" and "usable in one ratio, garbage in two". Building the
 * prompt in one place — with each composition rule named and commented —
 * means tuning framing behavior is one file edit, not a hunt through the
 * pipeline for concatenated string fragments.
 *
 * WHAT WE ASK FOR: the product description supplied by the brief describes
 * WHAT to render (the scene, product, mood, lighting). The rules appended
 * here describe HOW to frame it — the constraints that make one 16:9
 * source hero survive crops to 1:1 and 9:16 without slicing the subject.
 *
 * PROMPT ↔ CROP COUPLING (load-bearing invariant):
 *   The crop code (`crop.ts`) assumes the model places the product's
 *   horizontal center near `PRODUCT_FOCAL_FRACTION_X` (0.20 of source
 *   width) and keeps the product's horizontal extent within
 *   `MAX_PRODUCT_WIDTH_FRACTION` (0.28 of source width). This module
 *   translates those numeric assumptions into prompt language. If you
 *   change one, change the other. The rules below are worded so the
 *   two ends of that promise stay verifiable by eye.
 *
 * FRAMING STRATEGY: with a WIDE source, every target ratio is derived by
 * cutting a HORIZONTAL band. Vertical extent is never trimmed. So the
 * product can be as tall as we want it — the survival axis is horizontal
 * position + horizontal width, not vertical size. That inverts the prior
 * "small subject, lots of margin" thinking: now the product is FULL
 * HEIGHT and TIGHTLY BOUNDED HORIZONTALLY.
 *
 * WHAT WE DELIBERATELY DON'T DO:
 *   - Feed brand.voice.tone into the image prompt. Voice is a COPY concept;
 *     it doesn't map cleanly to image direction.
 *   - Ask for a specific style keyword ("photorealistic", "cinematic").
 *     Those belong in the per-brief `description` where a human can tune
 *     them per product. This module is the frame, not the picture.
 */
import type { CampaignBrief } from "../schema/campaign.schema";

/**
 * Structured composition rules that pair with `crop.ts::cropToRatio` to
 * guarantee the subject survives all three target crops (1:1, 9:16, 16:9).
 * Ordered from most-load-bearing to least. Each is one atomic instruction.
 */
const CROP_FRIENDLY_COMPOSITION_RULES: readonly string[] = [
  // 1. Product VERTICAL EXTENT — full-height is the whole point of a wide
  //    source. Every crop preserves vertical extent, so a tall product
  //    survives every ratio. Small margin top/bottom keeps it from getting
  //    clipped by the frame edge.
  "The primary product/subject occupies the full vertical height of the frame — approximately 90% of the height, with a small margin (about 5%) above and below.",
  // 2. Product HORIZONTAL POSITION — the crop code assumes the product's
  //    horizontal center is near 20% from the left edge. Wording:
  //    "one-fifth" is exact and readable to the model. Cross-references
  //    `crop.ts::PRODUCT_FOCAL_FRACTION_X`.
  "The product's horizontal center is positioned about one-fifth of the way across from the left edge (around 20% from the left).",
  // 3. Product HORIZONTAL WIDTH — the tightest downstream crop (9:16 from
  //    16:9) can only include ~31% of the source's width. Bounding the
  //    product width to ~25% leaves margin. Cross-references
  //    `crop.ts::MAX_PRODUCT_WIDTH_FRACTION`.
  "The product's horizontal width is compact — no more than about one-quarter of the frame's total width.",
  // 4. RIGHT-SIDE emptiness — the natural consequence of the above rules,
  //    but stating it explicitly steers the model toward compositions
  //    that look intentional rather than accidentally lopsided.
  "The right side of the frame (from about the middle to the right edge) is clean, uncluttered background — this space will hold overlay copy in the finished ad.",
  // 5. Clean background — a busy background reads as clutter once the
  //    scrim + text overlay lands on top.
  "Clean, uncluttered background around the subject. Soft, blurred, or minimal backgrounds are preferred.",
  // 6. No burned-in text/logos — the compositor overlays the headline,
  //    CTA, and brand mark deterministically; model-rendered text would
  //    clash and localize badly.
  "Absolutely no text, no captions, no logos, no watermarks, no signage in the image itself.",
  // 7. Photographic realism — an ad hero, not a stylized illustration.
  //    If a brief wants illustration, the per-brief description overrides.
  "Photographic realism, natural lighting, product-hero composition suitable for a commercial ad.",
];

/**
 * Build the final hero prompt string. Structure: the brief-supplied scene
 * description leads (that's the CREATIVE direction), followed by the
 * composition RULES (that's the framing contract).
 */
export function buildHeroPrompt(
  product: CampaignBrief["products"][number],
): string {
  return [
    product.description.trim(),
    "",
    "Composition requirements (these are strict):",
    ...CROP_FRIENDLY_COMPOSITION_RULES.map((r) => `- ${r}`),
  ].join("\n");
}

/**
 * Complementary negative prompt — things we want to make LESS likely.
 * Keep it short: long negative prompts fight the positive prompt more
 * than they help.
 */
export const HERO_NEGATIVE_PROMPT =
  "text, letters, words, captions, subtitles, logos, watermarks, signage, cluttered background, product centered, product on the right, subject spanning the full width, subject cropped by top or bottom edge";
