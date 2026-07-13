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

/** The atomic unit of work — one addressable, re-runnable asset. */
export type AssetType = "image" | "copy";
export interface AssetJob {
  campaignId: string;
  product: string; // Product.name
  ratio: Ratio;
  locale: (typeof SUPPORTED_LOCALES)[number];
  assetType: AssetType;
}
export const assetKey = (j: AssetJob) => `${j.campaignId}/${j.product}/${j.ratio}/${j.locale}/${j.assetType}`;
