/**
 * Brand guidelines contract — the SAME document feeds three consumers so they
 * cannot drift:
 *   - the copy provider (voice + prohibitedWords → prompt input)
 *   - the compositor (colors → SVG text overlay; font is NOT brand-configurable,
 *     see the comment above `logo` below)
 *   - the compliance check (colors + tolerance + logo placement)
 *
 * Validating brand guidelines through this ONE schema is why a change to the
 * brand doc surfaces as a schema error at load time — not as silently-wrong
 * output on some ratio × locale nobody eyeballed.
 *
 * TRADEOFF: the schema is a superset of any single consumer's needs. That's
 * intentional: a brand document is one thing in the real world, so it's one
 * thing here. Each consumer picks the subset it needs from a validated whole.
 */
import { z } from "zod";

const HexColor = z
  .string()
  .regex(/^#[0-9a-fA-F]{6}$/, "expected a 6-digit hex color like #1E90FF");

export const BrandGuidelinesSchema = z.object({
  colors: z.object({
    primary: HexColor,
    secondary: HexColor,
    accent: HexColor,
    // Fill color for compositor-rendered headline + CTA text. Distinct from
    // `primary` because the compositor ALWAYS renders text over a dark
    // legibility scrim — using `primary` (often the brand's signature blue,
    // which is close to the hero image tone) would produce low-contrast /
    // invisible text. Configurable so a change here immediately changes
    // output; not hard-coded to white.
    overlayText: HexColor,
    // weighted-RGB distance units; see core/compliance/brand-check.ts.
    // 0 = exact match required; ~40 = generous room for gradients/anti-aliasing.
    tolerance: z.number().int().min(0).max(255),
  }),
  // NO `fonts` field here. Text rendering ALWAYS uses Adobe Clean
  // (`core/config/fonts.ts::ADOBE_CLEAN_FAMILY`), inlined as woff2 bytes by
  // `render-pack.ts` — the compositor never reads a brand-supplied family.
  // A brand-configurable font was considered and deliberately dropped:
  // doing it for real means registering an arbitrary font with the render
  // environment (libvips/fontconfig) per brand, which is a real deployment
  // risk. A schema field nobody read was worse than no field.
  logo: z.object({
    path: z.string().min(1), // filesystem path to the logo asset
    minWidthPx: z.number().int().positive(),
    // "safe zone" = margin from image edge, in percent of the shorter side.
    // Bounded to 50% because more than that would leave no canvas.
    safeZonePct: z.number().min(0).max(50),
  }),
  voice: z.object({
    tone: z.string().min(1),
    avoid: z.array(z.string()).default([]),
  }),
  prohibitedWords: z.array(z.string()).default([]),
});

export type BrandGuidelines = z.infer<typeof BrandGuidelinesSchema>;
