/**
 * Sharp text compositor. Burns the localized campaign message (and optional CTA)
 * onto a generated hero image, per aspect ratio.
 *
 * WHY SVG-as-overlay: Sharp has no native text drawing; the standard, supported
 * approach is to render an SVG <text> layer and composite() it over the base.
 * SVG stays vector-crisp at any output size, and we control font/color/position
 * exactly — which is the whole point of doing text in code, not in the model.
 *
 * PRODUCTION GOTCHAS (learned, not guessed — see README/design-notes):
 *  1. SVG density: sharp(svgBuffer) rasterizes at 72 DPI by default → blurry when
 *     scaled. Not our failure mode here because we build the SVG at the exact
 *     output dimensions (no upscaling), but NEVER build a small SVG and scale up.
 *  2. Fonts: SVG text renders with fonts available to the RENDER environment
 *     (libvips/fontconfig), NOT browser fonts. A font named in CSS that isn't
 *     installed silently falls back. We bundle the brand fonts and reference them
 *     by installed family name; document this so a fresh clone renders identically.
 *  3. <text> compositing is CPU-heavier than plain rects (a known Sharp cost).
 *     Fine at our volume; relevant if scaled — noted as a limitation.
 *  4. Overlay must be <= base dimensions or composite() throws. We size the SVG
 *     to the full canvas, so this holds by construction.
 *  5. Cap Sharp threads (sharp.concurrency) when we also parallelize jobs with
 *     p-limit, to avoid thread contention. Set once at startup.
 *  6. Next.js: mark 'sharp' in serverExternalPackages so bundling doesn't break it.
 */
import sharp from "sharp";
import { RATIO_DIMS, PORTRAIT_RATIO, type Ratio } from "../config/aspect-ratios";

interface OverlayOpts {
  headline: string;
  cta?: string;
  ratio: Ratio;
  brand: {
    primary: string;
    secondary: string;
    headlineFont: string;
    bodyFont: string;
  };
  /** where the copy sits; 'auto' picks by ratio (top for tall, bottom otherwise) */
  placement?: "top" | "bottom" | "center" | "auto";
}

/** escape user/model text before it goes into SVG markup (prevents broken XML/injection) */
const esc = (s: string) =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&apos;");

function buildSvg({ headline, cta, ratio, brand, placement = "auto" }: OverlayOpts) {
  const { w, h } = RATIO_DIMS[ratio];
  const pad = Math.round(w * 0.06); // 6% safe-zone padding
  const headSize = Math.round(w * (ratio === PORTRAIT_RATIO ? 0.075 : 0.06));
  const ctaSize = Math.round(headSize * 0.5);

  const zone =
    placement === "auto" ?
      ratio === PORTRAIT_RATIO ?
        "top"
      : "bottom"
    : placement;
  const headY =
    zone === "top" ? pad + headSize
    : zone === "center" ? h / 2
    : h - pad - (cta ? ctaSize + 20 : 0); // bottom
  const ctaY = headY + headSize * 0.9;

  // Subtle scrim behind text for legibility over busy imagery (defensible touch).
  const scrimH = headSize + (cta ? ctaSize + 20 : 0) + pad;
  const scrimY =
    zone === "top" ? 0
    : zone === "center" ? h / 2 - scrimH / 2
    : h - scrimH;

  return Buffer.from(`
<svg width="${w}" height="${h}" xmlns="http://www.w3.org/2000/svg">
  <defs>
    <linearGradient id="scrim" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0%" stop-color="#000000" stop-opacity="0"/>
      <stop offset="100%" stop-color="#000000" stop-opacity="0.45"/>
    </linearGradient>
  </defs>
  <rect x="0" y="${scrimY}" width="${w}" height="${scrimH}"
        fill="url(#scrim)" ${zone === "top" ? 'transform="scale(1,-1) translate(0,' + (-2 * scrimY - scrimH) + ')"' : ""}/>
  <text x="${pad}" y="${headY}" font-family="${esc(brand.headlineFont)}, sans-serif"
        font-size="${headSize}" font-weight="bold" fill="${brand.primary}">${esc(headline)}</text>
  ${
    cta ?
      `<text x="${pad}" y="${ctaY}" font-family="${esc(brand.bodyFont)}, sans-serif"
        font-size="${ctaSize}" fill="${brand.secondary}">${esc(cta)}</text>`
    : ""
  }
</svg>`);
}

/** Composite copy onto a base hero buffer already sized to `ratio`. */
export async function compositeMessage(
  baseImage: Buffer,
  opts: OverlayOpts,
  format: "png" | "jpeg" = "png",
): Promise<Buffer> {
  const { w, h } = RATIO_DIMS[opts.ratio];
  const base = await sharp(baseImage)
    .resize(w, h, { fit: "cover", position: "attention" }) // smart-crop toward salient region
    .toBuffer();
  const svg = buildSvg(opts);
  return sharp(base)
    .composite([{ input: svg, top: 0, left: 0 }]) // full-canvas overlay, no offset math
    .toFormat(format)
    .toBuffer();
}
