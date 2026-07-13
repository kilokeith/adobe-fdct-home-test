/**
 * Next.js-side font loader for Adobe Clean.
 *
 * NEXT/FONT/LOCAL CONSTRAINT: this API is a build-time transform that runs a
 * static analysis pass over its argument. Every value it consumes — `path`,
 * `variable`, `weight`, `style` — MUST be a literal in source. Passing a
 * variable (even a `const` imported from another module) errors with
 * "Font loader values must be explicitly written literals."
 *
 * That means we can't `variable: FONT_CSS_VARIABLES.sans` here. What we do
 * instead: keep the literal strings in this file to satisfy Next, and add a
 * compile-time equality check against the shared constants below — so if
 * `core/config/fonts.ts` ever changes those names, THIS file fails to compile
 * until it's updated. Drift is caught at build time, zero runtime cost.
 *
 * Same story applies to the .woff2 `path` strings — they duplicate the
 * root-relative paths in `core/config/fonts.ts` (which the compositor reads).
 * Both duplications are documented in that file's header.
 */
import localFont from "next/font/local";
import { FONT_CSS_VARIABLES } from "../../core/config/fonts";

export const adobeCleanSans = localFont({
  src: [
    {
      path: "../../public/fonts/AdobeClean-Regular.woff2",
      weight: "400", // font-weight: normal
      style: "normal",
    },
    {
      path: "../../public/fonts/AdobeClean-Light.woff2",
      weight: "300",
      style: "normal",
    },
    {
      path: "../../public/fonts/AdobeClean-Bold.woff2",
      weight: "700", // font-weight: bold
      style: "normal",
    },
  ],
  variable: "--font-sans", // ← must equal FONT_CSS_VARIABLES.sans; enforced below
  display: "swap",
});

export const adobeCleanCond = localFont({
  src: [
    {
      path: "../../public/fonts/AdobeClean-Cond.woff2",
      weight: "400",
      style: "normal",
    },
  ],
  variable: "--font-condensed", // ← must equal FONT_CSS_VARIABLES.condensed; enforced below
  display: "swap",
});

// ── Compile-time drift check ────────────────────────────────────────────────
// FONT_CSS_VARIABLES is `as const`, so its values are string LITERAL types
// (e.g. `"--font-sans"`, not `string`). Assigning them to a variable whose
// type is the literal above fails to typecheck if either side is changed
// without the other. Zero runtime cost — TS discards these lines.
const _sansVarMatchesShared: "--font-sans" = FONT_CSS_VARIABLES.sans;
const _condVarMatchesShared: "--font-condensed" = FONT_CSS_VARIABLES.condensed;
void _sansVarMatchesShared;
void _condVarMatchesShared;
