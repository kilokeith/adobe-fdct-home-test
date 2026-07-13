/**
 * Palette-drift check on the RAW model hero image, BEFORE compositing.
 *
 * WHY here (and not in the compositor): the hero image is the ONE artifact
 * we don't control — the model can drift off-brand no matter how tight the
 * prompt is. Everything post-composite (logo, scrim, text) is deterministic
 * and guaranteed by Phase 1's `render-pack` gate, so scanning THAT would be
 * theater. This is where pixel QA earns its keep.
 *
 * DESIGN STANCE: advisory, not veto. A hero that drifts off-brand is a
 * signal for the reviewer, not a reason to fail the run. The check
 * measures Sharp's `stats().dominant` (the most-frequent color region) and
 * compares against every brand palette color with the SAME weighted-RGB
 * distance function used elsewhere. Distance ≤ tolerance = on-brand-family;
 * anything past = flagged for review.
 *
 * COLOR SPACE CAVEAT: weighted-RGB approximates perceptual distance
 * cheaply — good enough to catch "generated a green hero for a red brand"
 * class errors, imprecise for subtle palette variations. A production
 * upgrade would use ΔE/CIELAB (documented, not solved here).
 */
import sharp from "sharp";
import type { BrandGuidelines } from "../schema/brand-guidelines.schema";

export interface HeroPaletteFlag {
  /** Dominant RGB triple Sharp reported for the hero. */
  dominant: { r: number; g: number; b: number };
  /** Closest brand color's distance from the dominant, in weighted-RGB units. */
  closestDistance: number;
  /** Tolerance the check compared against (from `brand.colors.tolerance`). */
  threshold: number;
  /** Whether the dominant is inside the brand-color family (`false` = flagged). */
  onBrand: boolean;
}

const hexToRgb = (hex: string) => {
  const h = hex.replace("#", "");
  return {
    r: parseInt(h.slice(0, 2), 16),
    g: parseInt(h.slice(2, 4), 16),
    b: parseInt(h.slice(4, 6), 16),
  };
};

/** Perceptually-weighted RGB distance (0 = identical). Cheap ΔE approximation.
 *  Kept in-file rather than shared with brand-check.ts to avoid coupling QA
 *  (advisory) to compliance (once was a hard-check pathway). If the formula
 *  changes here, the pass criteria change here — no spooky action at distance. */
function colorDistance(
  a: { r: number; g: number; b: number },
  b: { r: number; g: number; b: number },
): number {
  const rMean = (a.r + b.r) / 2;
  const dr = a.r - b.r;
  const dg = a.g - b.g;
  const db = a.b - b.b;
  return Math.sqrt(
    (2 + rMean / 256) * dr * dr + 4 * dg * dg + (2 + (255 - rMean) / 256) * db * db,
  );
}

/**
 * Extract dominant color and check against brand palette. Never throws —
 * QA on uncontrolled inputs is advisory; a check failure is not a run failure.
 */
export async function checkHeroPalette(
  heroBytes: Buffer,
  brand: BrandGuidelines,
): Promise<HeroPaletteFlag> {
  const stats = await sharp(heroBytes).stats();
  const dominant = stats.dominant; // { r, g, b } — Sharp's k-means result
  const brandColors = [
    brand.colors.primary,
    brand.colors.secondary,
    brand.colors.accent,
  ].map(hexToRgb);

  const closestDistance = Math.min(
    ...brandColors.map((c) => colorDistance(dominant, c)),
  );
  const threshold = brand.colors.tolerance;

  return {
    dominant,
    closestDistance: +closestDistance.toFixed(1),
    threshold,
    onBrand: closestDistance <= threshold,
  };
}
