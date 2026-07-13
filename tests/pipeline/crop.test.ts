/**
 * cropToRatio is deterministic pixel math (no model, no I/O beyond the
 * buffer it's given) — these tests treat it as a black box and verify the
 * documented CONTRACT by placing colored markers at known source
 * coordinates and checking where they land in the cropped+resized output.
 * That pins the actual focal-point behavior (and the fact that 1:1 and
 * 9:16 use DIFFERENT focal policies per `CROP_FOCAL_X_FOR_RATIO`), not
 * just "it returns the right pixel dimensions".
 */
import { describe, it, expect } from "vitest";
import sharp from "sharp";
import {
  cropToRatio,
  PRODUCT_FOCAL_FRACTION_X,
  PRODUCT_FOCAL_FRACTION_Y,
} from "../../core/pipeline/crop";
import { RATIO_DIMS, ASPECT_RATIOS } from "../../core/config/aspect-ratios";

type Rgb = { r: number; g: number; b: number };
const BLACK: Rgb = { r: 0, g: 0, b: 0 };
const RED: Rgb = { r: 255, g: 0, b: 0 };

/** Solid background with an opaque colored square centered at (cx, cy). */
async function markerImage(
  width: number,
  height: number,
  bg: Rgb,
  marker: Rgb,
  cx: number,
  cy: number,
  size: number,
): Promise<Buffer> {
  const base = sharp({ create: { width, height, channels: 3, background: bg } });
  const markerBuf = await sharp({
    create: { width: size, height: size, channels: 3, background: marker },
  })
    .png()
    .toBuffer();
  return base
    .composite([{ input: markerBuf, left: Math.round(cx - size / 2), top: Math.round(cy - size / 2) }])
    .png()
    .toBuffer();
}

/** Average color over a small box, so a resize's bilinear blur at the exact
 *  marker edge can't make the assertion flaky — sampling a solid interior
 *  region is robust while still pinning the marker's location. */
async function avgColor(buf: Buffer, cx: number, cy: number, box = 12): Promise<Rgb> {
  const half = box / 2;
  const { data, info } = await sharp(buf)
    .extract({ left: Math.round(cx - half), top: Math.round(cy - half), width: box, height: box })
    .raw()
    .toBuffer({ resolveWithObject: true });
  let r = 0,
    g = 0,
    b = 0;
  const pixels = info.width * info.height;
  for (let i = 0; i < pixels; i++) {
    r += data[i * info.channels];
    g += data[i * info.channels + 1];
    b += data[i * info.channels + 2];
  }
  return { r: r / pixels, g: g / pixels, b: b / pixels };
}

const closeTo = (a: Rgb, b: Rgb, tol = 20) =>
  Math.abs(a.r - b.r) <= tol && Math.abs(a.g - b.g) <= tol && Math.abs(a.b - b.b) <= tol;

describe("cropToRatio", () => {
  it("always returns the canonical dimensions for the target ratio", async () => {
    // A 16:9 source exercises the vertical-band branch for 1:1 and 9:16.
    const source = await sharp({
      create: { width: 1920, height: 1080, channels: 3, background: BLACK },
    })
      .png()
      .toBuffer();
    for (const ratio of ASPECT_RATIOS) {
      const out = await cropToRatio(source, ratio);
      const meta = await sharp(out).metadata();
      expect([meta.width, meta.height]).toEqual([RATIO_DIMS[ratio].w, RATIO_DIMS[ratio].h]);
    }
  });

  it("identity path: resizes without shifting content when source aspect already matches target", async () => {
    // 1080x1080 source already matches the 1:1 target aspect exactly.
    const source = await markerImage(1080, 1080, BLACK, RED, 100, 100, 40);
    const out = await cropToRatio(source, "1:1");
    expect(closeTo(await avgColor(out, 100, 100), RED)).toBe(true);
    expect(closeTo(await avgColor(out, 900, 900), BLACK)).toBe(true);
  });

  it("1:1 crop is product-anchored at PRODUCT_FOCAL_FRACTION_X", async () => {
    // A wide (3000x1080) source keeps the unclamped crop window: cropW for
    // 1:1 is round(sourceH * targetAspect) = 1080 = targetW here (no extra
    // resize scaling), and left = focalX - cropW/2 = 600 - 540 = 60, which
    // is within [0, sourceW-cropW] — i.e. NOT hitting the edge clamp (see
    // the separate clamp test below for that case). A marker at the exact
    // product focal point must therefore land at the crop's horizontal
    // center — that's what "product-anchored" means.
    const focalX = Math.round(3000 * PRODUCT_FOCAL_FRACTION_X);
    const source = await markerImage(3000, 1080, BLACK, RED, focalX, 540, 200);
    const out = await cropToRatio(source, "1:1");
    expect(closeTo(await avgColor(out, 540, 540), RED)).toBe(true);
  });

  it("9:16 crop centers on the source instead of the product focal point", async () => {
    const focalX = Math.round(1920 * PRODUCT_FOCAL_FRACTION_X); // same product position as above
    const source = await markerImage(1920, 1080, BLACK, RED, focalX, 540, 200);
    const out = await cropToRatio(source, "9:16");
    // Documented tradeoff (crop.ts::CROP_FOCAL_X_FOR_RATIO): the 9:16 crop
    // is horizontally centered on the SOURCE, not the product. A marker at
    // the product's 20%-from-left focal point falls entirely outside the
    // resulting portrait window, so the center of the output must NOT be red.
    expect(closeTo(await avgColor(out, 540, 960), RED)).toBe(false);
  });

  it("9:16 crop puts a source-centered marker at the output's horizontal center", async () => {
    const source = await markerImage(1920, 1080, BLACK, RED, 960, 540, 200);
    const out = await cropToRatio(source, "9:16");
    expect(closeTo(await avgColor(out, 540, 960), RED)).toBe(true);
  });

  it("clamps the crop window to the source's left edge instead of going negative", async () => {
    // Same geometry as the 1:1 test above: the unclamped window would start
    // at x = -156, which must clamp to 0. A marker touching the source's
    // left edge should therefore survive, unshifted, at the output's left edge.
    const source = await markerImage(1920, 1080, BLACK, RED, 25, 540, 50);
    const out = await cropToRatio(source, "1:1");
    expect(closeTo(await avgColor(out, 25, 540), RED)).toBe(true);
  });

  it("16:9 (target wider than source) crops vertically, centered on PRODUCT_FOCAL_FRACTION_Y", async () => {
    // Stability's actual SD3.5 Large 16:9 output: 1344x768 (aspect 1.750),
    // narrower than our nominal 16:9 target (1920x1080, aspect 1.778) —
    // this is the branch that fires for real Bedrock responses.
    const focalY = Math.round(768 * PRODUCT_FOCAL_FRACTION_Y);
    const source = await markerImage(1344, 768, BLACK, RED, 672, focalY, 200);
    const out = await cropToRatio(source, "16:9");
    // Full source WIDTH is retained in this branch, so a horizontally
    // source-centered marker maps to the output's horizontal center too.
    expect(closeTo(await avgColor(out, 960, 540), RED)).toBe(true);
  });
});
