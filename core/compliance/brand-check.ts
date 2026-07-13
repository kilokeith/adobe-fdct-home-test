/**
 * Brand compliance checks via Sharp pixel statistics — no ML, fully explainable.
 *
 * DESIGN STANCE: these checks report what pixel analysis can HONESTLY verify,
 * each with a stated confidence. We do not claim to "detect" an arbitrary logo
 * (unreliable without a trained detector). Instead we PLACE a known logo
 * deterministically and VERIFY its presence in the region we placed it — a
 * reliable closed check that also matches how real brand systems work.
 *
 * COLOR SPACE NOTE: color distance in raw RGB is perceptually uneven. We use a
 * weighted-RGB approximation (cheap, defensible) and note ΔE/CIELAB as the
 * production upgrade. Threshold values are NAMED and configurable, not magic.
 */
import sharp from "sharp";

export interface BrandGuidelines {
  colors: { primary: string; secondary: string; accent: string; tolerance: number };
  logo: { path: string; minWidthPx: number; safeZonePct: number };
}

export interface ComplianceResult {
  pass: boolean;
  checks: {
    brandColorCoverage: { pass: boolean; coveragePct: number; threshold: number; confidence: "high" };
    logoPresence: { pass: boolean; matchScore: number; threshold: number; confidence: "scoped"; note: string };
  };
}

// ── helpers ──────────────────────────────────────────────────────────────────
const hexToRgb = (hex: string) => {
  const h = hex.replace("#", "");
  return { r: parseInt(h.slice(0, 2), 16), g: parseInt(h.slice(2, 4), 16), b: parseInt(h.slice(4, 6), 16) };
};

/** Perceptually-weighted RGB distance (0 = identical). Cheap ΔE approximation. */
const colorDistance = (a: { r: number; g: number; b: number }, b: { r: number; g: number; b: number }) => {
  const rMean = (a.r + b.r) / 2;
  const dr = a.r - b.r,
    dg = a.g - b.g,
    db = a.b - b.b;
  // weights from the classic "low-cost approximation" — heavier on red/blue by luminance
  return Math.sqrt((2 + rMean / 256) * dr * dr + 4 * dg * dg + (2 + (255 - rMean) / 256) * db * db);
};

// ── check 1: brand-color coverage (HIGH confidence) ──────────────────────────
async function checkColorCoverage(
  img: Buffer,
  brand: BrandGuidelines,
  thresholdPct = 5,
): Promise<ComplianceResult["checks"]["brandColorCoverage"]> {
  // Downsample before pixel-walking — 200px wide is plenty for a coverage ratio
  // and keeps this O(fast). GOTCHA: ensureAlpha so channel count is deterministic (4).
  const { data, info } = await sharp(img)
    .resize(200, null, { fit: "inside" })
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });

  const targets = [brand.colors.primary, brand.colors.secondary, brand.colors.accent].map(hexToRgb);
  const tol = brand.colors.tolerance; // e.g. 40 in weighted-distance units
  const totalPx = info.width * info.height;
  let brandPx = 0;

  for (let i = 0; i < data.length; i += info.channels) {
    // channels === 4 (RGBA)
    if (data[i + 3] < 200) continue; // skip transparent
    const px = { r: data[i], g: data[i + 1], b: data[i + 2] };
    if (targets.some((t) => colorDistance(px, t) <= tol)) brandPx++;
  }

  const coveragePct = +((brandPx / totalPx) * 100).toFixed(2);
  return { pass: coveragePct >= thresholdPct, coveragePct, threshold: thresholdPct, confidence: "high" };
}

// ── check 2: logo presence (SCOPED confidence) ───────────────────────────────
async function checkLogoPresence(
  finalImg: Buffer,
  brand: BrandGuidelines,
  thresholdScore = 0.85,
): Promise<ComplianceResult["checks"]["logoPresence"]> {
  const meta = await sharp(finalImg).metadata();
  const W = meta.width!,
    H = meta.height!;
  const safe = Math.round(Math.min(W, H) * (brand.logo.safeZonePct / 100));
  const box = Math.round(brand.logo.minWidthPx); // logo occupies ~this square, bottom-right

  // Region where the pipeline PLACED the logo (bottom-right safe zone).
  const region = { left: W - safe - box, top: H - safe - box, width: box, height: box };

  // Compare mean color signature of that region vs. the logo's own signature.
  // A real match => the placed-logo region statistically resembles the logo file.
  const [regionStats, logoStats] = await Promise.all([
    sharp(finalImg).extract(region).stats(),
    sharp(brand.logo.path).resize(box, box, { fit: "inside" }).stats(),
  ]);

  // Signature = per-channel means; score = 1 - normalized mean abs diff.
  const rCh = regionStats.channels,
    lCh = logoStats.channels;
  const n = Math.min(rCh.length, lCh.length, 3);
  let diff = 0;
  for (let c = 0; c < n; c++) diff += Math.abs(rCh[c].mean - lCh[c].mean) / 255;
  const matchScore = +(1 - diff / n).toFixed(3);

  return {
    pass: matchScore >= thresholdScore,
    matchScore,
    threshold: thresholdScore,
    confidence: "scoped",
    note: "Verifies a KNOWN logo at its PLACED position; not arbitrary-logo detection.",
  };
}

// ── orchestrator ─────────────────────────────────────────────────────────────
export async function checkBrandCompliance(finalImg: Buffer, brand: BrandGuidelines): Promise<ComplianceResult> {
  const [brandColorCoverage, logoPresence] = await Promise.all([
    checkColorCoverage(finalImg, brand),
    checkLogoPresence(finalImg, brand),
  ]);
  return {
    pass: brandColorCoverage.pass && logoPresence.pass,
    checks: { brandColorCoverage, logoPresence },
  };
}
