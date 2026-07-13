/**
 * The pipeline. Iterates (product × ratio × locale), calls the image + copy
 * providers, hands bytes to the store, streams progress events, and rolls up
 * a run-level manifest + stats.
 *
 * WHY `generateAsset` is exported (and separate from `runCampaign`): it is the
 * atomic, re-runnable unit. The web app's per-tile "Regenerate" button
 * (Phase 5) will call `generateAsset` for exactly one tile and swap that
 * result — the pipeline is defined once here; `runCampaign` is just a loop.
 *
 * PHASE 0 SCOPE:
 *   - No compositor: writes the raw provider bytes so the folder tree,
 *     progress events, manifest, and stats are all proven end-to-end BEFORE
 *     any pixel work (Phase 1) or Bedrock call (Phase 2).
 *   - Sequential execution: `ctx.concurrency` is accepted for signature
 *     stability but not honored yet — Phase 5 wires p-limit here without
 *     changing the surface.
 *   - Copy strings live in `manifest.json`, not as separate files: they are
 *     strings the compositor will burn onto the image in Phase 1.
 *
 * DEFENSIBILITY: every branch, every default, every knob has a comment
 * explaining what it does and why. No hidden constants; no magic ordering.
 */
import type { CampaignBrief, AssetJob } from "../schema/campaign.schema";
import { assetKey } from "../schema/campaign.schema";
import type { BrandGuidelines } from "../schema/brand-guidelines.schema";
import type { Locale } from "../config/region-locale-map";
import type { ImageProvider, ImageTier, Ratio } from "../providers/image-provider";
import type { CopyProvider } from "../providers/copy-provider";
import type { AssetStore } from "../storage/asset-store";
import { computeStats, type AssetResult } from "../stats/metrics";
import { loadRenderPack, type RenderPack } from "./render-pack";
import { compositeMessage } from "./compositor";

// ── public types ─────────────────────────────────────────────────────────────

export type ProgressStatus = "started" | "completed" | "reused" | "failed";

export interface ProgressEvent {
  product: string;
  ratio: Ratio;
  locale: Locale;
  assetType: "image" | "copy";
  status: ProgressStatus;
  error?: string;
  latencyMs?: number;
}

export interface RunHooks {
  onProgress?: (e: ProgressEvent) => void;
}

export interface RunContext {
  image: ImageProvider;
  copy: CopyProvider;
  store: AssetStore;
  brand: BrandGuidelines;
  tier?: ImageTier;
  /** Baseline for the "time saved vs. manual" metric. Documented assumption. */
  manualMinutesPerVariant: number;
  /** p-limit ceiling honored from Phase 5; accepted here for signature stability. */
  concurrency: number;
  /** Fixed seed → reproducible demo. Fake provider echoes it; Phase 2 uses it. */
  seed?: number;
}

/** One (product, ratio, locale) result — one row in the manifest. */
export interface TileOutcome {
  campaignId: string;
  product: string;
  ratio: Ratio;
  locale: Locale;
  status: "completed" | "failed";
  location?: string;
  headline?: string;
  cta?: string;
  imageModel?: string;
  copyModel?: string;
  error?: string;
  /** Per-leg metric rows (image + copy). Fed to computeStats at the run level. */
  results: AssetResult[];
}

export interface CampaignRunResult {
  campaignId: string;
  outcomes: TileOutcome[];
  stats: ReturnType<typeof computeStats>;
  manifestPath: string;
  statsPath: string;
}

// ── atomic unit ──────────────────────────────────────────────────────────────

/**
 * Produce one (product, ratio, locale) tile. Safe to call in isolation —
 * that's the whole point (Phase 5 "Regenerate this tile" reuses this exact
 * function). A failure of either leg (copy or image) is captured on the
 * returned outcome; the pipeline never throws through this boundary because
 * one bad tile must not sink an otherwise-good run.
 */
export async function generateAsset(
  tile: {
    campaignId: string;
    product: CampaignBrief["products"][number];
    ratio: Ratio;
    locale: Locale;
  },
  brief: CampaignBrief,
  ctx: RunContext,
  pack: RenderPack,
  hooks?: RunHooks,
): Promise<TileOutcome> {
  const { campaignId, product, ratio, locale } = tile;
  const emit = (
    assetType: "image" | "copy",
    status: ProgressStatus,
    extra: Partial<ProgressEvent> = {},
  ) => hooks?.onProgress?.({ product: product.name, ratio, locale, assetType, status, ...extra });

  const results: AssetResult[] = [];
  const imageJob: AssetJob = { campaignId, product: product.name, ratio, locale, assetType: "image" };
  const copyJob: AssetJob = { campaignId, product: product.name, ratio, locale, assetType: "copy" };

  // Tracked so a failure gets labeled with the correct leg in the progress
  // stream instead of a generic "image" event.
  let phase: "copy" | "image" = "copy";

  try {
    // Copy first: cheaper + faster, and the compositor (Phase 1) needs the
    // strings before it can overlay them. Doing copy first also means an image
    // failure doesn't waste a copy call on a tile the user must re-run anyway.
    emit("copy", "started");
    const copy = await ctx.copy.generate({
      productName: product.name,
      productDescription: product.description,
      campaignMessage: brief.campaignMessage,
      targetRegion: brief.targetRegion,
      targetAudience: brief.targetAudience,
      locale,
      brandVoice: ctx.brand.voice,
      prohibitedWords: ctx.brand.prohibitedWords,
    });
    results.push({
      key: assetKey(copyJob),
      assetType: "copy",
      latencyMs: copy.latencyMs,
      costUsd: copy.costUsd,
    });
    emit("copy", "completed", { latencyMs: copy.latencyMs });

    phase = "image";
    emit("image", "started");
    const image = await ctx.image.generate({
      // Phase 2 will replace this with a proper prompt builder that mixes
      // product description + brand voice + region cues.
      prompt: product.description,
      ratio,
      tier: ctx.tier,
      seed: ctx.seed,
    });
    results.push({
      key: assetKey(imageJob),
      assetType: "image",
      latencyMs: image.latencyMs,
      costUsd: image.costUsd,
    });

    // Composite the localized headline + CTA + logo onto the hero image.
    // The RenderPack was built and validated at run start, so a missing
    // logo or font would have failed the run before we got here.
    const composited = await compositeMessage(image.image, {
      headline: copy.headline,
      cta: copy.cta,
      ratio,
      pack,
    });
    const written = await ctx.store.writeAsset(imageJob, composited);
    emit("image", "completed", { latencyMs: image.latencyMs });

    return {
      campaignId,
      product: product.name,
      ratio,
      locale,
      status: "completed",
      location: written.location,
      headline: copy.headline,
      cta: copy.cta,
      imageModel: image.model,
      copyModel: copy.model,
      results,
    };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    emit(phase, "failed", { error: message });
    return {
      campaignId,
      product: product.name,
      ratio,
      locale,
      status: "failed",
      error: message,
      results,
    };
  }
}

// ── run-level orchestrator ───────────────────────────────────────────────────

/**
 * Run the full brief end-to-end. Emits progress events as it goes and writes
 * `manifest.json` + `stats.json` alongside the per-asset images.
 *
 * Sequential in Phase 0 (see file header). Deterministic iteration order
 * (products × ratios × locales as declared in the brief) so demo output is
 * stable and diffable across runs.
 */
export async function runCampaign(
  brief: CampaignBrief,
  ctx: RunContext,
  hooks?: RunHooks,
): Promise<CampaignRunResult> {
  const campaignId = `run-${Date.now()}`;
  const outcomes: TileOutcome[] = [];

  // COMPLIANCE-BY-CONSTRUCTION GATE. Build the render pack (logo bytes,
  // font bytes, palette) once, up front. If the brand doc points at a
  // missing logo or an unreadable font, the whole run fails HERE with a
  // specific error — before a single tile can render. No code path below
  // can produce a "post" without the brand mark, so we don't need a
  // post-composite compliance scanner for controlled assets. See
  // core/pipeline/render-pack.ts for the rationale.
  const pack = await loadRenderPack(ctx.brand);

  // Accept but do not use in Phase 0. Phase 5 replaces the triple-nested loop
  // below with p-limit(ctx.concurrency) over the Cartesian product.
  void ctx.concurrency;

  for (const product of brief.products) {
    for (const ratio of brief.aspectRatios) {
      for (const locale of brief.locales) {
        const outcome = await generateAsset(
          { campaignId, product, ratio, locale },
          brief,
          ctx,
          pack,
          hooks,
        );
        outcomes.push(outcome);
      }
    }
  }

  // Flatten per-leg metric rows across every tile for the run-level stats.
  const allResults = outcomes.flatMap((o) => o.results);
  const stats = computeStats(allResults, { manualMinutesPerVariant: ctx.manualMinutesPerVariant });

  const manifest = {
    campaignId,
    campaignName: brief.campaignName,
    createdAt: new Date().toISOString(),
    brief,
    outcomes,
  };
  const { location: manifestPath } = await ctx.store.writeRunFile(
    "manifest.json",
    JSON.stringify(manifest, null, 2),
  );
  const { location: statsPath } = await ctx.store.writeRunFile(
    "stats.json",
    JSON.stringify(stats, null, 2),
  );

  return { campaignId, outcomes, stats, manifestPath, statsPath };
}
