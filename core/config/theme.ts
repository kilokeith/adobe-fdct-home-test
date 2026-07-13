/**
 * Web-app chrome theme tokens — the SHIP-brand palette (Adobe), NOT the
 * per-campaign brand-guidelines palette that flows through the compositor.
 *
 * Keep these two separate: campaign colors come from `brand-guidelines.json`
 * and drive the OUTPUT (composited posts); ship-brand tokens drive the app
 * UI shell. A copywriter changing the campaign palette must not accidentally
 * repaint the toolbar.
 *
 * WHY here (in /core), given only the web layer consumes it today: the
 * project rule is that shared constants live in one place. This file is the
 * one place ship-brand tokens get named; globals.css duplicates the hex
 * (CSS can't `import` TS), and both sides carry a comment cross-referencing
 * the other so drift is a review-time catch, not a mystery bug.
 */

/**
 * Adobe brand red.
 *
 * Provenance (Adobe corporate brand):
 *   HEX     #FA0C00
 *   RGB     250, 12, 0
 *   CMYK    0, 95.6, 100, 2
 *   Pantone PMS 172 C
 *
 * The hex form is authoritative for on-screen use; CMYK/Pantone are for
 * print reference. When you see this in review, the number to defend is
 * `#FA0C00` — the others are documentation, not runtime values.
 */
export const ADOBE_BRAND_RED = "#FA0C00" as const;
