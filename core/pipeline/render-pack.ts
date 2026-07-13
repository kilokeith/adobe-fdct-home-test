/**
 * Preflight loader — the compliance-by-construction gate.
 *
 * WHAT: turns a validated `BrandGuidelines` document (which is just strings
 * and paths) into a `RenderPack` — the actual bytes the compositor needs:
 * logo Buffer, font Buffers per weight, palette hex codes. Built ONCE per run
 * at the boundary; every tile shares the same pack.
 *
 * WHY built here, not per-tile:
 *  1. Compliance-by-construction — the compositor cannot be invoked without
 *     a fully-loaded pack, so no code path can produce a "post" that's
 *     missing the logo or brand fonts. Post-composite pixel checks belong
 *     only on UNCONTROLLED inputs (model hero, model copy). Assets we OWN
 *     get verified once, at load, by trying to open them.
 *  2. Fail fast, fail clearly — a missing logo path becomes one error on
 *     run start, not eighteen partial-failure error events mid-loop.
 *  3. Perf — reading and base64-ing font files ~140KB × 2 weights costs
 *     ~1ms once, vs. every tile. Small, but the ordering matters more than
 *     the speed.
 *
 * WHAT WE DON'T VERIFY here: image validity (e.g. corrupt PNG). If the logo
 * file opens but is nonsense bytes, Sharp will fail at composite time and
 * surface a per-tile error via `generateAsset`'s existing catch. Byte-level
 * validation would be theater; opening the file is a real compliance check.
 */
import { readFile } from "node:fs/promises";
import type { BrandGuidelines } from "../schema/brand-guidelines.schema";
import { ADOBE_CLEAN_FILES, ADOBE_CLEAN_FAMILY } from "../config/fonts";

/** Which font weights the compositor renders. Kept small — adding weights
 *  bloats every SVG. Regular carries CTA text, Bold carries headlines. */
export const REQUIRED_FONT_WEIGHTS = ["regular", "bold"] as const;
export type FontWeight = (typeof REQUIRED_FONT_WEIGHTS)[number];

/** The loaded, ready-to-render brand pack. Passed to the compositor. */
export interface RenderPack {
  logo: Buffer;
  /** Font family name to reference in SVG. From the shared fonts config. */
  fontFamily: string;
  /** Base64 payloads (not raw Buffers) — the compositor inlines them into
   *  SVG `@font-face` `src` URLs, so pre-encoding saves per-tile work. */
  fontsBase64: Record<FontWeight, string>;
  palette: BrandGuidelines["colors"];
  logoLayout: BrandGuidelines["logo"];
}

/** Weight → filesystem path. Keeping the mapping here (not in fonts.ts) so
 *  fonts.ts stays a pure constants file with no notion of "which weight the
 *  compositor uses" — that's a pipeline concern. */
const WEIGHT_PATHS: Record<FontWeight, string> = {
  regular: ADOBE_CLEAN_FILES.regular,
  bold: ADOBE_CLEAN_FILES.bold,
};

/** Wrap `readFile` failures with a message that names the specific brand
 *  input that failed — so a fresh clone missing the logo file sees "logo
 *  file not readable at ./examples/assets/logo.png", not a raw ENOENT. */
async function loadOrThrow(path: string, kind: string): Promise<Buffer> {
  try {
    return await readFile(path);
  } catch (err) {
    const detail = err instanceof Error ? err.message : String(err);
    throw new Error(`${kind} not readable at ${path}: ${detail}`);
  }
}

/**
 * Load and validate every asset the compositor requires. Throws on the first
 * missing input with a specific, actionable error. Callers should let this
 * throw fail the run — a run without the brand pack must not proceed.
 */
export async function loadRenderPack(brand: BrandGuidelines): Promise<RenderPack> {
  const logo = await loadOrThrow(brand.logo.path, "logo file");

  const fontsBase64 = {} as Record<FontWeight, string>;
  for (const weight of REQUIRED_FONT_WEIGHTS) {
    const buf = await loadOrThrow(WEIGHT_PATHS[weight], `${weight}-weight font`);
    fontsBase64[weight] = buf.toString("base64");
  }

  return {
    logo,
    fontFamily: ADOBE_CLEAN_FAMILY,
    fontsBase64,
    palette: brand.colors,
    logoLayout: brand.logo,
  };
}
