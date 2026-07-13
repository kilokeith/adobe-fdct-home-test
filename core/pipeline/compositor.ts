/**
 * Sharp text + logo compositor. Turns a pre-cropped ratio-sized image + copy
 * strings into a finished, on-brand social post.
 *
 * INPUT CONTRACT: `baseImage` MUST already be at `RATIO_DIMS[ratio]` pixel
 * dimensions. Cropping-with-salience is `crop.ts`'s job, not this file's —
 * the compositor throws with an explicit "expected NxM, got PxQ" if the
 * contract is violated. This clean seam means the crop strategy (attention,
 * entropy, or something smarter later) can evolve without touching text
 * placement math.
 *
 * WHY SVG-as-overlay: Sharp has no native text drawing; the standard,
 * supported approach is to render an SVG `<text>` layer and `.composite()`
 * it over the base. SVG stays vector-crisp at any output size, and we
 * control font / color / position exactly — which is the whole point of
 * doing text in code, not in the image model.
 *
 * WHY INLINED @font-face: SVG text renders with fonts available to the
 * RENDER ENVIRONMENT (libvips → librsvg → fontconfig), NOT with browser
 * fonts. A font family named in the SVG that isn't installed silently falls
 * back to a system default. To make Adobe Clean work on a fresh clone, in
 * Lambda, in CI — everywhere — we embed the woff2 bytes as base64 inside a
 * `<defs><style>@font-face{...}</style></defs>` block. librsvg resolves the
 * family name from the inlined font; zero fontconfig setup required. The
 * font bytes come from `render-pack.ts`, which pre-encodes them once per run.
 *
 * PRODUCTION GOTCHAS (learned, not guessed):
 *  1. SVG density: sharp(svgBuffer) rasterizes at 72 DPI by default → blurry
 *     when scaled. Safe here because we build SVGs at the exact target
 *     dimensions (no upscale). NEVER build a small SVG and let sharp scale.
 *  2. Overlay must be <= base dimensions or composite() throws. Sized to
 *     the full canvas here, so it holds by construction.
 *  3. Cap Sharp threads (`sharp.concurrency`) once at startup when jobs are
 *     also parallelized with p-limit (Phase 5) — avoids thread contention.
 *  4. Next.js: `serverExternalPackages: ["sharp"]` in next.config.ts — the
 *     native binding can't be bundled.
 *
 * ALL OUTPUT-SHAPING NUMBERS live in the `LAYOUT` constant below. Nothing
 * else in this file uses a bare literal that changes what the pixels look
 * like — a reviewer can point at that one block to answer "what if we make
 * headlines bigger" or "what if the scrim's too dark".
 */
import sharp from "sharp";
import { RATIO_DIMS, PORTRAIT_RATIO, type Ratio } from "../config/aspect-ratios";
import type { RenderPack } from "./render-pack";

/** Every number that shapes output. Named + commented, so nothing here
 *  is a magic constant. */
export const LAYOUT = {
  /** Safe-zone padding as fraction of canvas width. 6% keeps text and logo
   *  clear of platform edge crops (Stories chrome, feed thumbnails). */
  safeZonePctW: 0.06,
  /** Headline font size as fraction of canvas width. Portrait is bumped
   *  because narrow canvases have less horizontal room. */
  headlineFractionW: {
    portrait: 0.075,
    other: 0.06,
  },
  /** CTA font size as fraction of headline size — visually secondary. */
  ctaFractionHeadline: 0.5,
  /** Vertical gap between headline baseline and CTA baseline, in pixels.
   *  Fixed (not a fraction) because font sizes already scale with canvas. */
  ctaGapPx: 20,
  /** Logo size as fraction of the SHORTER canvas edge. 14% is large enough
   *  to be brand-recognizable at typical feed sizes, small enough to leave
   *  room for hero imagery. */
  logoFractionMin: 0.14,
  /** Scrim opacity at the text edge. 0.45 = clearly legible on busy imagery
   *  without crushing the hero. */
  scrimEdgeOpacity: 0.45,
} as const;

type Zone = "top" | "bottom" | "center";

/** Text goes at TOP for portrait (Stories/Reels reserve the bottom band for
 *  platform chrome), BOTTOM for square/landscape (feed-native reading order). */
function autoZone(ratio: Ratio): Zone {
  return ratio === PORTRAIT_RATIO ? "top" : "bottom";
}

/** Logo is placed diagonally opposite the text zone, right-aligned in both
 *  cases. Guarantees text + logo never collide regardless of ratio. */
function logoCornerFor(textZone: Zone): "top-right" | "bottom-right" {
  return textZone === "top" ? "bottom-right" : "top-right";
}

export interface OverlayOpts {
  headline: string;
  cta?: string;
  ratio: Ratio;
  pack: RenderPack;
  /** Where the copy sits; 'auto' picks by ratio per `autoZone`. */
  placement?: "top" | "bottom" | "center" | "auto";
}

/** Escape user/model text before it enters SVG markup. An unescaped `&` or
 *  `<` in a headline would produce broken XML → librsvg rejects the whole
 *  overlay → silent no-text render. Not defensive — corrective. */
const esc = (s: string) =>
  s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");

function buildSvg(opts: OverlayOpts): Buffer {
  const { headline, cta, ratio, pack, placement = "auto" } = opts;
  const { w, h } = RATIO_DIMS[ratio];
  const pad = Math.round(w * LAYOUT.safeZonePctW);
  const isPortrait = ratio === PORTRAIT_RATIO;
  const headSize = Math.round(
    w * (isPortrait ? LAYOUT.headlineFractionW.portrait : LAYOUT.headlineFractionW.other),
  );
  const ctaSize = Math.round(headSize * LAYOUT.ctaFractionHeadline);
  const gap = LAYOUT.ctaGapPx;

  const zone: Zone = placement === "auto" ? autoZone(ratio) : placement;
  const headY =
    zone === "top" ? pad + headSize
    : zone === "center" ? h / 2
    : h - pad - (cta ? ctaSize + gap : 0);
  const ctaY = headY + headSize * 0.9;

  // Scrim: dark band under the text edge only. Gradient goes to fully
  // transparent on the inward side so the hero image dominates.
  const scrimH = headSize + (cta ? ctaSize + gap : 0) + pad;
  const scrimY =
    zone === "top" ? 0
    : zone === "center" ? h / 2 - scrimH / 2
    : h - scrimH;
  const gradSpec =
    zone === "top" ?
      `<linearGradient id="scrim" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0%" stop-color="#000000" stop-opacity="${LAYOUT.scrimEdgeOpacity}"/>
        <stop offset="100%" stop-color="#000000" stop-opacity="0"/>
      </linearGradient>`
    : `<linearGradient id="scrim" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0%" stop-color="#000000" stop-opacity="0"/>
        <stop offset="100%" stop-color="#000000" stop-opacity="${LAYOUT.scrimEdgeOpacity}"/>
      </linearGradient>`;

  const textFill = pack.palette.overlayText;

  // Inline the woff2 fonts. See file header for why. Regular + Bold only —
  // Bold for headline, Regular for CTA. Font-weight differentiates the two
  // text elements visually, so headline and CTA can share the guaranteed-
  // legible `overlayText` fill without looking identical.
  const fontFace = `
    @font-face {
      font-family: '${pack.fontFamily}';
      font-weight: 400; font-style: normal;
      src: url(data:font/woff2;base64,${pack.fontsBase64.regular}) format('woff2');
    }
    @font-face {
      font-family: '${pack.fontFamily}';
      font-weight: 700; font-style: normal;
      src: url(data:font/woff2;base64,${pack.fontsBase64.bold}) format('woff2');
    }`;

  return Buffer.from(`
<svg width="${w}" height="${h}" xmlns="http://www.w3.org/2000/svg">
  <defs>
    <style type="text/css">${fontFace}</style>
    ${gradSpec}
  </defs>
  <rect x="0" y="${scrimY}" width="${w}" height="${scrimH}" fill="url(#scrim)"/>
  <text x="${pad}" y="${headY}"
        font-family="'${pack.fontFamily}', sans-serif"
        font-weight="700" font-size="${headSize}"
        fill="${textFill}">${esc(headline)}</text>
  ${
    cta ?
      `<text x="${pad}" y="${ctaY}"
        font-family="'${pack.fontFamily}', sans-serif"
        font-weight="400" font-size="${ctaSize}"
        fill="${textFill}">${esc(cta)}</text>`
    : ""
  }
</svg>`);
}

/**
 * Composite the campaign message + brand logo onto a pre-cropped hero.
 *
 * PRECONDITION: `baseImage` must already be at `RATIO_DIMS[opts.ratio]`
 * dimensions. The pipeline calls `crop.ts::cropToRatio` first; the
 * dimension check here catches any caller that skips that step. Requires
 * a fully-loaded `RenderPack` — the compiler and the type system (not a
 * runtime `if`) enforce that no code path can call this without the brand
 * pack in hand. That's the compliance-by-construction guarantee.
 */
export async function compositeMessage(
  baseImage: Buffer,
  opts: OverlayOpts,
  format: "png" | "jpeg" = "png",
): Promise<Buffer> {
  const { w, h } = RATIO_DIMS[opts.ratio];
  const { pack } = opts;

  // Contract check — reject wrong-sized input loudly rather than silently
  // squishing. Precise error message so a broken caller is immediately
  // diagnosable instead of producing off-aspect artifacts.
  const meta = await sharp(baseImage).metadata();
  if (meta.width !== w || meta.height !== h) {
    throw new Error(
      `compositor: expected ${w}×${h} for ratio ${opts.ratio}, got ${meta.width}×${meta.height}. ` +
        `Call crop.ts::cropToRatio() before compositing.`,
    );
  }

  // Deterministic logo placement.
  const short = Math.min(w, h);
  const logoW = Math.round(short * LAYOUT.logoFractionMin);
  const logoBuf = await sharp(pack.logo).resize(logoW, logoW, { fit: "inside" }).png().toBuffer();
  const safe = Math.round(short * (pack.logoLayout.safeZonePct / 100));

  const zone: Zone =
    opts.placement === "auto" || opts.placement === undefined
      ? autoZone(opts.ratio)
      : opts.placement;
  const corner = logoCornerFor(zone);
  const logoLeft = w - safe - logoW;
  const logoTop = corner === "top-right" ? safe : h - safe - logoW;

  const svg = buildSvg(opts);
  return sharp(baseImage)
    .composite([
      { input: svg, top: 0, left: 0 },
      { input: logoBuf, top: logoTop, left: logoLeft },
    ])
    .toFormat(format)
    .toBuffer();
}
