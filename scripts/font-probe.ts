/**
 * Font-resolution probe.
 *
 * PURPOSE: before Phase 1 builds anything around SVG @font-face + base64,
 * prove that librsvg (Sharp's SVG rasterizer) actually resolves an inlined
 * woff2 font. If this renders visible "TEST 123" in Adobe Clean Bold, the
 * whole compositor plan is safe. If it doesn't, we fall back to fontconfig
 * registration BEFORE writing production code around a broken approach.
 *
 * Run: pnpm tsx scripts/font-probe.ts
 * Inspect: out/_probe/font-probe.png
 */
import { readFile, mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import sharp from "sharp";
import { ADOBE_CLEAN_FAMILY, ADOBE_CLEAN_FILES } from "../core/config/fonts";

const OUT = "out/_probe";
const W = 800;
const H = 300;

async function main() {
  const boldWoff2 = await readFile(ADOBE_CLEAN_FILES.bold);
  const b64 = boldWoff2.toString("base64");

  // Two lines: one in Adobe Clean Bold via @font-face, one in generic
  // sans-serif as a control. If only the sans-serif line renders, the
  // @font-face path is broken.
  const svg = Buffer.from(`
<svg width="${W}" height="${H}" xmlns="http://www.w3.org/2000/svg">
  <defs>
    <style type="text/css">
      @font-face {
        font-family: '${ADOBE_CLEAN_FAMILY}';
        font-weight: 700;
        font-style: normal;
        src: url(data:font/woff2;base64,${b64}) format('woff2');
      }
    </style>
  </defs>
  <rect x="0" y="0" width="${W}" height="${H}" fill="#0F172A"/>
  <text x="40" y="110" font-family="'${ADOBE_CLEAN_FAMILY}', sans-serif"
        font-weight="700" font-size="64" fill="#FFFFFF">
    Adobe Clean Bold — TEST 123
  </text>
  <text x="40" y="200" font-family="sans-serif"
        font-size="32" fill="#94A3B8">
    control: generic sans-serif
  </text>
</svg>`);

  const png = await sharp({
    create: { width: W, height: H, channels: 4, background: "#0F172A" },
  })
    .composite([{ input: svg, top: 0, left: 0 }])
    .png()
    .toBuffer();

  await mkdir(OUT, { recursive: true });
  const outPath = join(OUT, "font-probe.png");
  await writeFile(outPath, png);
  console.log(`✔ wrote ${outPath}`);
  console.log(
    "  open it: the top line MUST look like Adobe Clean (heavier, slightly narrower letterforms\n" +
      "  than generic sans-serif). If it looks identical to the control, @font-face is falling\n" +
      "  back and we need fontconfig registration instead.",
  );
}

main().catch((err) => {
  console.error("✖ probe failed:", err);
  process.exit(1);
});
