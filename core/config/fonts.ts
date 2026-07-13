/**
 * Adobe Clean font — ONE source of truth for BOTH the web app (which loads
 * the .woff2 files via `next/font/local` in `src/app/fonts.tsx`) AND the
 * compositor (Sharp text overlay via SVG, where libvips/fontconfig resolves
 * fonts by their installed family name).
 *
 * WHY not just import `next/font` into /core: `next/font` is a build-time
 * transform that returns a Next-side className/CSS-variable object bound to
 * the client bundle. Importing from `next/*` inside /core would break the
 * rule that /core is framework-free. Instead we co-locate the raw facts —
 * family name, on-disk paths, CSS variable names — and both hosts read them
 * from here.
 *
 * The Next-side duplication footnote: `src/app/fonts.tsx` spells out its
 * `.woff2` paths AND its `variable:` names as literal strings because
 * `next/font/local` is a build-time transform that statically analyzes every
 * argument — passing a variable errors with "Font loader values must be
 * explicitly written literals." That file adds a compile-time equality check
 * against the constants below, so any drift breaks typecheck immediately.
 */

/** CSS / PostScript family name. This is the string libvips passes to
 *  fontconfig; a missing family silently falls back, so the render
 *  environment must have this family installed. */
export const ADOBE_CLEAN_FAMILY = "Adobe Clean";

/** Second family for the Condensed cut. Condensed is a separate family in
 *  fontconfig, not a `font-stretch` variant of the base — treat as its own
 *  family. */
export const ADOBE_CLEAN_CONDENSED_FAMILY = "Adobe Clean Cond";

/**
 * On-disk paths RELATIVE TO THE REPO ROOT for the weight variants we ship.
 * Consumed by the compositor to (a) register fonts with fontconfig at process
 * start, or (b) inline the woff2 bytes as base64 in the SVG for portable
 * rendering. `src/app/fonts.tsx` uses the same files via caller-relative
 * paths — see the header comment above.
 */
export const ADOBE_CLEAN_FILES = {
  light: "public/fonts/AdobeClean-Light.woff2",
  regular: "public/fonts/AdobeClean-Regular.woff2",
  bold: "public/fonts/AdobeClean-Bold.woff2",
  condensed: "public/fonts/AdobeClean-Cond.woff2",
} as const;

/** CSS custom-property names the web layout exposes on `<html>`. Both the
 *  layout that writes them and any component that reads them go through
 *  these constants — the string `"--font-sans"` never appears in two places. */
export const FONT_CSS_VARIABLES = {
  sans: "--font-sans",
  condensed: "--font-condensed",
} as const;
