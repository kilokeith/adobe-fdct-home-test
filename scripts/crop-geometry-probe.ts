/**
 * Synthetic crop-geometry validator.
 *
 * PURPOSE: prove `cropToRatio()` preserves the subject across all three
 * target ratios BEFORE spending real Bedrock money.
 *
 * IMPORTANT: this probe MUST use Stability's ACTUAL model output dimensions
 * as the synthetic source (1344×768 for 16:9), NOT the nominal `RATIO_DIMS`.
 * Earlier versions used 1920×1080, which had aspect exactly matching the
 * nominal 16:9 target — so the probe hit the "same aspect, no crop needed"
 * fast path and never exercised the real crop branches. A real Bedrock run
 * then failed because 1344/768 = 1.750 ≠ 1920/1080 = 1.778. Lesson: match
 * the probe input to the production input.
 *
 * The synthetic scene: a red rounded rectangle drawn at the exact position
 * + width the prompt asks the model to place the product, against a
 * horizontal gradient background. If the red rectangle appears fully
 * intact in every output, the crop math is sound. Any clipping is
 * immediately visible.
 *
 * Run:      pnpm probe:crop-geometry
 * Inspect:  out/_probe/crop-geometry-{hero,1x1,9x16,16x9}.png
 */
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import sharp from "sharp";
import {
  cropToRatio,
  PRODUCT_FOCAL_FRACTION_X,
  MAX_PRODUCT_WIDTH_FRACTION,
} from "../core/pipeline/crop";
import { ASPECT_RATIOS, RATIO_DIMS } from "../core/config/aspect-ratios";

const OUT = "out/_probe";

/**
 * The dimensions Stability's SD3.5 Large actually returns for
 * `aspect_ratio: "16:9"`. Aspect 1.750, not our nominal 1.778. These are
 * the load-bearing numbers — any bug in crop.ts's vertical branch will
 * surface on the 16:9 output because it demands the "target wider than
 * source" branch.
 */
const STABILITY_16_9_SOURCE = { w: 1344, h: 768 };

// The synthetic "product". Full-height red rounded rectangle at the
// prompt's promised horizontal position + width. If this survives every
// crop, the geometry is correct.
const PRODUCT_WIDTH = Math.round(STABILITY_16_9_SOURCE.w * MAX_PRODUCT_WIDTH_FRACTION);
const PRODUCT_HEIGHT = Math.round(STABILITY_16_9_SOURCE.h * 0.9); // "approximately 90% of the height"
const PRODUCT_X = Math.round(
  STABILITY_16_9_SOURCE.w * PRODUCT_FOCAL_FRACTION_X - PRODUCT_WIDTH / 2,
);
const PRODUCT_Y = Math.round((STABILITY_16_9_SOURCE.h - PRODUCT_HEIGHT) / 2);

async function buildSyntheticHero(): Promise<Buffer> {
  // Backdrop with a horizontal gradient so it's obvious which portion of
  // the source each crop drew from — you can eyeball the color band in
  // every output and know where in the source it came from.
  const svg = Buffer.from(`
<svg width="${STABILITY_16_9_SOURCE.w}" height="${STABILITY_16_9_SOURCE.h}" xmlns="http://www.w3.org/2000/svg">
  <defs>
    <linearGradient id="bg" x1="0" y1="0" x2="1" y2="0">
      <stop offset="0%" stop-color="#0F172A"/>
      <stop offset="20%" stop-color="#1E3A8A"/>
      <stop offset="50%" stop-color="#155E75"/>
      <stop offset="100%" stop-color="#064E3B"/>
    </linearGradient>
  </defs>
  <!-- Background gradient -->
  <rect x="0" y="0" width="${STABILITY_16_9_SOURCE.w}" height="${STABILITY_16_9_SOURCE.h}" fill="url(#bg)"/>
  <!-- "Product": full-height red rounded rectangle at the promised position -->
  <rect x="${PRODUCT_X}" y="${PRODUCT_Y}"
        width="${PRODUCT_WIDTH}" height="${PRODUCT_HEIGHT}"
        rx="24" ry="24" fill="#EF4444"/>
  <!-- Small marker at the exact focal point so the target is unambiguous -->
  <circle cx="${STABILITY_16_9_SOURCE.w * PRODUCT_FOCAL_FRACTION_X}" cy="${STABILITY_16_9_SOURCE.h / 2}" r="6" fill="#FBBF24"/>
</svg>`);

  return sharp({
    create: {
      width: STABILITY_16_9_SOURCE.w,
      height: STABILITY_16_9_SOURCE.h,
      channels: 4,
      background: "#000000",
    },
  })
    .composite([{ input: svg, top: 0, left: 0 }])
    .png()
    .toBuffer();
}

async function main() {
  const srcAspect = STABILITY_16_9_SOURCE.w / STABILITY_16_9_SOURCE.h;
  console.log(
    `Synthetic source ${STABILITY_16_9_SOURCE.w}×${STABILITY_16_9_SOURCE.h} (aspect ${srcAspect.toFixed(3)}) — matches Stability SD3.5 Large 16:9 output.\n` +
      `  Product: ${PRODUCT_WIDTH}×${PRODUCT_HEIGHT} at (${PRODUCT_X}, ${PRODUCT_Y}).\n` +
      `  Focal x = ${(PRODUCT_FOCAL_FRACTION_X * 100).toFixed(0)}% of source width\n` +
      `  Max product width = ${(MAX_PRODUCT_WIDTH_FRACTION * 100).toFixed(0)}% of source width\n`,
  );

  const hero = await buildSyntheticHero();
  await mkdir(OUT, { recursive: true });
  const heroPath = join(OUT, "crop-geometry-hero.png");
  await writeFile(heroPath, hero);
  console.log(`✔ synthetic hero → ${heroPath}`);

  for (const ratio of ASPECT_RATIOS) {
    const cropped = await cropToRatio(hero, ratio);
    const outPath = join(OUT, `crop-geometry-${ratio.replace(":", "x")}.png`);
    await writeFile(outPath, cropped);
    const dims = RATIO_DIMS[ratio];
    const targetAspect = dims.w / dims.h;
    const branch =
      Math.abs(srcAspect - targetAspect) < 0.001 ? "identity resize"
      : targetAspect < srcAspect ? "horizontal crop"
      : "vertical crop";
    console.log(
      `✔ ${ratio.padEnd(5)} crop → ${outPath}  (${dims.w}×${dims.h}, ${branch})`,
    );
  }

  console.log(
    "\nInspection checklist (per-ratio expectations):\n" +
      "  1:1  → red rectangle FULLY VISIBLE with rounded corners intact.\n" +
      "         Crop is product-anchored (focal x = PRODUCT_FOCAL_FRACTION_X).\n" +
      "  16:9 → red rectangle FULLY VISIBLE. Identity or vertical-trim crop\n" +
      "         (a few pixels off top/bottom for the 1.75→1.778 delta).\n" +
      "  9:16 → red rectangle likely PARTIALLY VISIBLE or ABSENT — this is\n" +
      "         BY DESIGN. Portrait crop is horizontally centered on the\n" +
      "         source; the synthetic product sits at ~20% x, so the\n" +
      "         center crop grabs the middle band and the product falls\n" +
      "         near the left edge or outside. Confirms the per-ratio\n" +
      "         focal policy in CROP_FOCAL_X_FOR_RATIO is honored.\n" +
      "  Overall — different gradient colors around the rectangle in each\n" +
      "  crop confirm the crop grabbed different source regions.",
  );
}

main().catch((err) => {
  console.error("✖ probe failed:", err instanceof Error ? err.message : err);
  process.exit(1);
});
