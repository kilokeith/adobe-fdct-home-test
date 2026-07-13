/**
 * checkHeroPalette wraps a pure color-distance function around Sharp's
 * `stats().dominant`. For a solid-color PNG, Sharp's dominant color is
 * exactly that color (no anti-aliasing to blur it), which makes the
 * function's math independently checkable: these tests reimplement the
 * documented weighted-RGB distance formula (from the file's own header
 * comment) and assert `closestDistance` matches it, rather than only
 * asserting the pass/fail boolean.
 */
import { describe, it, expect } from "vitest";
import sharp from "sharp";
import { checkHeroPalette } from "../../core/qa/hero-palette-check";
import type { BrandGuidelines } from "../../core/schema/brand-guidelines.schema";

const brand: BrandGuidelines = {
  colors: {
    primary: "#FF0000",
    secondary: "#00FF00",
    accent: "#0000FF",
    overlayText: "#FFFFFF",
    tolerance: 40,
  },
  logo: { path: "unused", minWidthPx: 1, safeZonePct: 4 },
  voice: { tone: "unused", avoid: [] },
  prohibitedWords: [],
};

async function solidImage(r: number, g: number, b: number): Promise<Buffer> {
  return sharp({ create: { width: 64, height: 64, channels: 3, background: { r, g, b } } })
    .png()
    .toBuffer();
}

/** Same weighted-RGB approximation documented in hero-palette-check.ts,
 *  reimplemented independently here so the test isn't just re-asserting
 *  whatever the source happens to compute. */
function expectedDistance(
  a: { r: number; g: number; b: number },
  b: { r: number; g: number; b: number },
) {
  const rMean = (a.r + b.r) / 2;
  const dr = a.r - b.r;
  const dg = a.g - b.g;
  const db = a.b - b.b;
  return Math.sqrt(
    (2 + rMean / 256) * dr * dr + 4 * dg * dg + (2 + (255 - rMean) / 256) * db * db,
  );
}

describe("checkHeroPalette", () => {
  it("flags a hero filled with a brand color as on-brand, with distance computed off Sharp's actual dominant", async () => {
    // NOTE: Sharp's stats().dominant is bucket/histogram-based, not a literal
    // per-pixel readback — even a perfectly solid #FF0000 PNG can report a
    // dominant slightly off pure red. So this asserts the RELATIONSHIP (the
    // reported distance matches the documented formula applied to whatever
    // dominant Sharp actually returns) rather than assuming an exact readback.
    const hero = await solidImage(255, 0, 0); // filled with brand.colors.primary
    const flag = await checkHeroPalette(hero, brand);
    const expected = Math.min(
      expectedDistance(flag.dominant, { r: 255, g: 0, b: 0 }),
      expectedDistance(flag.dominant, { r: 0, g: 255, b: 0 }),
      expectedDistance(flag.dominant, { r: 0, g: 0, b: 255 }),
    );
    expect(flag.closestDistance).toBeCloseTo(expected, 1);
    // A near-solid-red fill should stay comfortably inside a tolerance of 40.
    expect(flag.onBrand).toBe(true);
  });

  it("computes closestDistance using the documented weighted-RGB formula", async () => {
    // A color that's near, but not identical to, secondary (#00FF00).
    const hero = await solidImage(40, 200, 40);
    const flag = await checkHeroPalette(hero, brand);
    const expected = Math.min(
      expectedDistance(flag.dominant, { r: 255, g: 0, b: 0 }),
      expectedDistance(flag.dominant, { r: 0, g: 255, b: 0 }),
      expectedDistance(flag.dominant, { r: 0, g: 0, b: 255 }),
    );
    expect(flag.closestDistance).toBeCloseTo(expected, 1);
  });

  it("flags a hero far from every brand color as off-brand", async () => {
    // Mid-gray sits far (in this weighted metric) from saturated red/green/blue.
    const hero = await solidImage(128, 128, 128);
    const flag = await checkHeroPalette(hero, brand);
    expect(flag.closestDistance).toBeGreaterThan(brand.colors.tolerance);
    expect(flag.onBrand).toBe(false);
  });

  it("uses brand.colors.tolerance as the pass/fail threshold", async () => {
    const strict: BrandGuidelines = {
      ...brand,
      colors: { ...brand.colors, tolerance: 0 },
    };
    // Not an exact match, so any nonzero distance must fail a zero tolerance.
    const hero = await solidImage(250, 5, 5);
    const flag = await checkHeroPalette(hero, strict);
    expect(flag.threshold).toBe(0);
    expect(flag.onBrand).toBe(flag.closestDistance <= 0);
  });
});
