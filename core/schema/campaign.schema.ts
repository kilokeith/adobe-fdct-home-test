/**
 * The ONE brief contract. Both input paths (JSON/YAML upload AND the web form)
 * validate against this. If it doesn't pass this schema, it doesn't enter the
 * pipeline. Keeping a single schema is why the form can't drift from the upload.
 */
import { z } from "zod";
import { SUPPORTED_LOCALES } from "../config/region-locale-map";
import { ASPECT_RATIOS, type Ratio } from "../config/aspect-ratios";

export const ProductSchema = z.object({
  name: z.string().min(1),
  description: z.string().min(1), // feeds the image prompt
  // Optional filename of an uploaded input asset to reuse (Phase 3).
  // `nullish()` = accept both `undefined` (key omitted) and `null` (key present,
  // value null) — JSON commonly uses the latter to say "no value" explicitly.
  assetHint: z.string().nullish(),
});

export const CampaignBriefSchema = z.object({
  campaignName: z.string().min(1),
  products: z.array(ProductSchema).min(2), // assignment: at least TWO products
  targetRegion: z.string().min(1),
  targetAudience: z.string().min(1),
  campaignMessage: z.string().min(1), // the line composited onto every post
  locales: z.array(z.enum(SUPPORTED_LOCALES)).min(1).default(["en"]),
  aspectRatios: z
    .array(z.enum(ASPECT_RATIOS))
    .min(1)
    .default([...ASPECT_RATIOS]),
});
export type CampaignBrief = z.infer<typeof CampaignBriefSchema>;

/**
 * Atomic units of work — the addressable, re-runnable primitives.
 *
 * THREE KINDS OF JOB, DIFFERENT KEY SHAPES:
 *
 *   - HERO is per-PRODUCT: one wide 16:9 model image, shared across every
 *     ratio and locale for that product. Regenerating a hero invalidates
 *     all 9 downstream tiles for that product.
 *
 *   - COPY is per-(product × LOCALE) — NOT per ratio. The strings
 *     ("headline", "cta") are CONTENT (product × audience × language);
 *     the aspect ratio only affects how they're PLACED on the canvas,
 *     not what they say. So one Claude call per (product, locale)
 *     produces text that lands on all three ratios for that pair.
 *     Regenerating a copy job cascades to 3 tiles (one per ratio).
 *
 *   - TILE is per-(product × ratio × LOCALE): the finished, addressable
 *     composited PNG. NOT a paid API call — inputs are a cached hero
 *     and a cached copy; the composite step is deterministic. Storage
 *     lives at this key. Regenerating a tile alone re-runs only the
 *     composite (rare use case; typically the user regenerates content).
 *
 * WHY the discriminated union (not three flat interfaces): callers that
 * receive an `AssetJob` (metric rows, storage keys) can `switch` on `kind`
 * and get full type narrowing — no `if ("ratio" in job)` gymnastics, no
 * accidental use of `ratio` on a HeroJob or CopyJob.
 */
export type AssetType = "hero" | "copy" | "tile";
export type Locale = (typeof SUPPORTED_LOCALES)[number];

export interface HeroJob {
  kind: "hero";
  campaignId: string;
  product: string; // Product.name — the hero is per-product.
}

export interface CopyJob {
  kind: "copy";
  campaignId: string;
  product: string;
  locale: Locale; // NO ratio — copy is content, not layout.
}

export interface TileJob {
  kind: "tile";
  campaignId: string;
  product: string;
  ratio: Ratio;
  locale: Locale;
}

export type AssetJob = HeroJob | CopyJob | TileJob;

/** Storage/metric key. Each kind has a distinct shape so no fake segment
 *  sneaks into a key where it doesn't apply. */
export const assetKey = (j: AssetJob): string => {
  switch (j.kind) {
    case "hero":
      return `${j.campaignId}/${j.product}/hero`;
    case "copy":
      return `${j.campaignId}/${j.product}/${j.locale}/copy`;
    case "tile":
      return `${j.campaignId}/${j.product}/${j.ratio}/${j.locale}/tile`;
  }
};
