/**
 * The pipeline. THREE STAGES per product, from the Phase 3+ copy refactor
 * onward, run as a PER-PRODUCT PIPELINE (not a global barrier across all
 * products — see `runCampaign`'s own doc comment for why):
 *
 *   A) HERO STAGE — generate ONE wide 16:9 hero per PRODUCT (see
 *      `aspect-ratios.ts::HERO_SOURCE_RATIO`). Expensive; cached
 *      in-process. Reuse-first via `tryReuseHero`. Hero QA (palette
 *      drift) runs once here, not per tile.
 *
 *   B) COPY STAGE — generate ONE headline+CTA per (product × LOCALE).
 *      Copy is CONTENT (product × audience × language); ratio only
 *      affects how it's placed, so we call Claude once per (product,
 *      locale) and reuse those strings across all three ratios. Kills
 *      3× redundant spend + the brand-consistency risk of getting
 *      three subtly different English headlines for the same product.
 *      Prohibited-word QA runs here.
 *
 *   C) TILE STAGE — for each (product × ratio × locale): crop the
 *      cached hero to the target ratio via a deterministic focal-point
 *      crop (see `crop.ts`), fetch the cached copy for (product,
 *      locale), composite, persist. NO API CALLS in this stage — pure
 *      pixel work.
 *
 * COST MATH (sample brief: 2 products × 3 ratios × 3 locales):
 *   - Old (copy per tile): 2 image + 18 copy = 20 API calls.
 *   - New (copy per (product,locale)): 2 image + 6 copy = 8 API calls.
 *   3× copy-spend reduction + brand-consistency guarantee.
 *
 * ATOMIC RE-RUN UNITS (Phase 5 Regenerate button):
 *   - `generateHero(product)` → re-run hero, cascade all 9 tiles.
 *   - `generateCopy(product, locale)` → re-run copy for one (product,
 *     locale) pair, cascade the 3 tiles that share that copy.
 *   - `generateTile(product, ratio, locale, hero, copy)` → re-composite
 *     only (rarely used; composition is deterministic).
 *
 * SOFT-ERROR DISCIPLINE: a failed hero fails every tile for that
 * product with a clear "hero: <reason>" — no wasted copy calls. A
 * failed copy for one (product, locale) fails only the 3 tiles that
 * share it; the other 6 tiles for that product ship unaffected. One
 * bad tile never sinks an otherwise-good run.
 *
 * PARALLEL EXECUTION: p-limit wraps every hero/copy/tile call in the run —
 * one shared limit — so the total concurrent Bedrock calls never exceeds
 * `ctx.concurrency` regardless of how many products × locales are in the
 * brief. Tile calls share the same limit even though they're pixel work,
 * not Bedrock work, to bound concurrent Sharp operations too. Different
 * PRODUCTS pipeline concurrently against each other (see `runCampaign`);
 * within one product, hero → copy → tile still runs in that dependency
 * order since each stage needs the previous stage's output.
 *
 * DEFENSIBILITY: every branch, every default, every knob has a comment
 * explaining what it does and why. No hidden constants; no magic ordering.
 */
import pLimit from "p-limit";
import type {
  CampaignBrief,
  HeroJob,
  CopyJob,
  TileJob,
  Locale,
} from "../schema/campaign.schema";
import { assetKey } from "../schema/campaign.schema";
import type { BrandGuidelines } from "../schema/brand-guidelines.schema";
import type { ImageProvider, ImageTier, Ratio } from "../providers/image-provider";
import type { CopyProvider } from "../providers/copy-provider";
import type { AssetStore } from "../storage/asset-store";
import { slug } from "../storage/fs-store";
import { computeStats, type AssetResult } from "../stats/metrics";
import { loadRenderPack, type RenderPack } from "./render-pack";
import { compositeMessage } from "./compositor";
import { cropToRatio } from "./crop";
import { buildHeroPrompt, HERO_NEGATIVE_PROMPT } from "./hero-prompt";
import { HERO_SOURCE_RATIO } from "../config/aspect-ratios";
import { checkHeroPalette, type HeroPaletteFlag } from "../qa/hero-palette-check";
import { checkProhibitedWords, type ProhibitedWordFlag } from "../qa/prohibited-word-check";
import { tryReuseHero } from "./hero-reuse";

/** Sentinel used in `HeroOutcome.model` when the hero was pulled from an
 *  input asset instead of the image provider. Distinct from "fake" or a
 *  real Stability model ID so the manifest reader can tell at a glance. */
const REUSED_HERO_MODEL = "reused-input-asset";

// ── public types ─────────────────────────────────────────────────────────────

/** `warned` = job succeeded but QA flagged something. Not a failure; a
 *  signal for review. */
export type ProgressStatus = "started" | "completed" | "reused" | "failed" | "warned";

export interface ProgressEvent {
  product: string;
  /** Present on `copy` (per product+locale) and `tile` events; absent on `hero`. */
  locale?: Locale;
  /** Present only on `tile` events. Absent on `hero` (per product) and
   *  `copy` (per product+locale — no ratio). */
  ratio?: Ratio;
  assetType: "hero" | "copy" | "tile";
  status: ProgressStatus;
  error?: string;
  latencyMs?: number;
  /**
   * Brand-compliance result for tile events (absent on hero and copy events,
   * which don't produce a composited output). `true` = passed the hero
   * palette check; `false` = flagged for drift; `undefined` = tile failed
   * before QA could run (upstream hero/copy error).
   *
   * WHY only the palette check here: the compositor GUARANTEES logo, scrim,
   * and text placement — checking our own deterministic output would be
   * theater. The palette check is meaningful because we check the model's
   * uncontrolled output (the raw hero image) where drift actually occurs.
   */
  qaPass?: boolean;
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
  /** p-limit ceiling — honored across all three pipeline phases. */
  concurrency: number;
  /**
   * Seed passed to the image provider on hero generation. `undefined` here
   * still resolves to a FIXED seed downstream (`stability-image.ts` sends
   * `seed: 0` when unset) — so runs are deterministic/reproducible by
   * default, not just when this is explicitly set. Fake provider echoes it.
   * `generateHero`'s `seedOverride` param exists specifically to break this
   * determinism for one call (Regenerate) without changing the run-wide
   * default.
   */
  seed?: number;
  /**
   * When the web API starts a run it passes the UUID it already allocated
   * (the job ID from job-store). The CLI omits this and gets an auto-generated
   * timestamp-based ID. Both guarantee uniqueness; the UUID is more stable
   * across server restarts since the job-store keyed on it.
   */
  campaignId?: string;
}

/** One hero result — one row per product. In-memory `heroBytes` is not
 *  serialized to the manifest (that's what the intermediates on disk are for). */
export interface HeroOutcome {
  campaignId: string;
  product: string;
  status: "completed" | "failed";
  /** True when the hero came from an input asset (via `tryReuseHero`)
   *  instead of the image provider. `costUsd` and `latencyMs` are ~0
   *  for reused heroes, but the outcome still occupies one row in the
   *  manifest per product so reviewers can see reuse rate at a glance. */
  reused?: boolean;
  location?: string; // where the raw hero was persisted for diagnostics
  model?: string; // real model ID, "fake", or REUSED_HERO_MODEL sentinel
  latencyMs?: number;
  costUsd?: number;
  seed?: number;
  qaFlag?: HeroPaletteFlag;
  error?: string;
  /** Metric row for this hero call (fed to run-level `computeStats`). */
  result?: AssetResult;
}

/** In-memory hero bundle shared across every tile of one product.
 *  Exported so the web app's job-store can cache it for Regenerate. */
export interface HeroBundle {
  outcome: HeroOutcome;
  heroBytes?: Buffer; // present iff outcome.status === "completed"
}

/**
 * One copy result — one row per (product, locale). Shared across all
 * three ratio tiles for that pair.
 *
 * WHY separate from `TileOutcome`: copy is a distinct atomic unit under
 * the Phase 3+ model. Keeping its provenance (model, tokens spent,
 * latency, QA) in its own row means the manifest can answer "which
 * copy call generated the text on this tile?" without duplicating
 * fields across 3 tile rows.
 */
export interface CopyOutcome {
  campaignId: string;
  product: string;
  locale: Locale;
  status: "completed" | "failed";
  headline?: string;
  cta?: string;
  model?: string;
  latencyMs?: number;
  costUsd?: number;
  qaFlag?: ProhibitedWordFlag;
  error?: string;
  /** Metric row for this copy call. */
  result?: AssetResult;
}

/** In-memory bundle for one (product, locale) copy result. Consumed by
 *  every ratio tile for the same pair.
 *  Exported so the web app's job-store can cache it for Regenerate. */
export interface CopyBundle {
  outcome: CopyOutcome;
}

/** Advisory QA signals surfaced on each tile. Both are inherited — the
 *  hero palette flag from the shared hero, the prohibited-word flag from
 *  the shared copy. */
export interface QaFlags {
  heroPalette?: HeroPaletteFlag;
  prohibitedWords?: ProhibitedWordFlag;
}

/**
 * One (product, ratio, locale) tile — one row in the manifest per finished
 * PNG. Composite step only; no API calls.
 *
 * DENORMALIZATION NOTE: `headline` and `cta` are copied from the shared
 * `CopyOutcome` for reviewer convenience — reading the manifest, you can
 * see what text landed on each tile without joining against `copies[]`.
 * `heroModel` and `copyModel` denormalize the shared upstream models for
 * the same reason.
 */
export interface TileOutcome {
  campaignId: string;
  product: string;
  ratio: Ratio;
  locale: Locale;
  status: "completed" | "failed";
  location?: string;
  headline?: string; // denormalized from CopyOutcome for the same (product, locale)
  cta?: string; // denormalized from CopyOutcome for the same (product, locale)
  heroModel?: string;
  copyModel?: string;
  error?: string;
  qaFlags?: QaFlags;
}

export interface CampaignRunResult {
  campaignId: string;
  heroes: HeroOutcome[];
  copies: CopyOutcome[];
  outcomes: TileOutcome[];
  stats: ReturnType<typeof computeStats>;
  manifestPath: string;
  statsPath: string;
  /** Cached for Regenerate: hero bytes + outcome per product. */
  heroBundles: Map<string, HeroBundle>;
  /** Cached for Regenerate: copy strings + outcome per (product::locale). */
  copyBundles: Map<string, CopyBundle>;
}

// ── hero-phase primitive ─────────────────────────────────────────────────────

/**
 * Generate the master 16:9 hero for one product. Also runs palette QA and
 * persists the raw hero + all three pre-composite crops to the store's
 * intermediate area so a reviewer can see exactly what the model produced
 * before any text landed on top.
 *
 * ALWAYS `HERO_SOURCE_RATIO` (16:9). The crop module derives 1:1 and 9:16
 * downstream. Composition rules in `hero-prompt.ts` promise the model
 * will place the product at a known focal point so the deterministic
 * crop can grab it cleanly.
 *
 * REUSE PATH: before invoking the image provider, we ask the store if
 * there's an input asset for this product (`tryReuseHero`). A hit skips
 * Bedrock entirely, saves the input into the same `_hero/`
 * intermediates + runs the same palette QA. A miss falls through to
 * generation. Reused heroes carry `reused: true` and
 * `model: REUSED_HERO_MODEL` in the manifest.
 *
 * SEED: `ctx.seed` is deterministic by default (see `RunContext.seed`), so
 * calling this twice for the same product with the same `ctx` normally
 * reproduces the same hero. `seedOverride` — used by the web app's hero
 * Regenerate endpoint — replaces `ctx.seed` for THIS call only, so a
 * Regenerate click actually produces a different image instead of silently
 * returning the same one. The initial run (no override) stays reproducible.
 */
export async function generateHero(
  product: CampaignBrief["products"][number],
  brief: CampaignBrief,
  ctx: RunContext,
  campaignId: string,
  hooks?: RunHooks,
  seedOverride?: number,
): Promise<HeroBundle> {
  const heroJob: HeroJob = { kind: "hero", campaignId, product: product.name };
  const productSlug = slug(product.name);
  const emit = (status: ProgressStatus, extra: Partial<ProgressEvent> = {}) =>
    hooks?.onProgress?.({ product: product.name, assetType: "hero", status, ...extra });

  // ── REUSE FIRST ─────────────────────────────────────────────────────
  emit("started");
  const reusedBytes = await tryReuseHero(product, ctx.store);
  if (reusedBytes) {
    const heroWrite = await ctx.store.writeIntermediate(
      `_hero/${productSlug}/hero.png`,
      reusedBytes,
    );
    for (const ratio of brief.aspectRatios) {
      const cropped = await cropToRatio(reusedBytes, ratio);
      await ctx.store.writeIntermediate(
        `_hero/${productSlug}/${ratio.replace(":", "x")}.png`,
        cropped,
      );
    }
    const qaFlag = await checkHeroPalette(reusedBytes, ctx.brand);
    emit("reused", {
      latencyMs: 0,
      error: qaFlag.onBrand
        ? undefined
        : `reused hero palette drift: dominant rgb(${qaFlag.dominant.r},${qaFlag.dominant.g},${qaFlag.dominant.b}) ` +
          `${qaFlag.closestDistance} > tolerance ${qaFlag.threshold}`,
    });
    return {
      heroBytes: reusedBytes,
      outcome: {
        campaignId,
        product: product.name,
        status: "completed",
        reused: true,
        location: heroWrite.location,
        model: REUSED_HERO_MODEL,
        latencyMs: 0,
        costUsd: 0,
        qaFlag,
        result: {
          key: assetKey(heroJob),
          assetType: "hero",
          latencyMs: 0,
          costUsd: 0,
        },
      },
    };
  }

  // ── GENERATE ─────────────────────────────────────────────────────────
  try {
    const image = await ctx.image.generate({
      prompt: buildHeroPrompt(product),
      negativePrompt: HERO_NEGATIVE_PROMPT,
      ratio: HERO_SOURCE_RATIO,
      tier: ctx.tier,
      seed: seedOverride ?? ctx.seed,
    });

    const heroWrite = await ctx.store.writeIntermediate(
      `_hero/${productSlug}/hero.png`,
      image.image,
    );
    for (const ratio of brief.aspectRatios) {
      const cropped = await cropToRatio(image.image, ratio);
      await ctx.store.writeIntermediate(
        `_hero/${productSlug}/${ratio.replace(":", "x")}.png`,
        cropped,
      );
    }

    const qaFlag = await checkHeroPalette(image.image, ctx.brand);
    const status: ProgressStatus = qaFlag.onBrand ? "completed" : "warned";
    emit(status, {
      latencyMs: image.latencyMs,
      error: qaFlag.onBrand
        ? undefined
        : `hero palette drift: dominant rgb(${qaFlag.dominant.r},${qaFlag.dominant.g},${qaFlag.dominant.b}) ` +
          `${qaFlag.closestDistance} > tolerance ${qaFlag.threshold}`,
    });

    return {
      heroBytes: image.image,
      outcome: {
        campaignId,
        product: product.name,
        status: "completed",
        location: heroWrite.location,
        model: image.model,
        latencyMs: image.latencyMs,
        costUsd: image.costUsd,
        seed: image.seed,
        qaFlag,
        result: {
          key: assetKey(heroJob),
          assetType: "hero",
          latencyMs: image.latencyMs,
          costUsd: image.costUsd,
        },
      },
    };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    emit("failed", { error: message });
    return {
      outcome: {
        campaignId,
        product: product.name,
        status: "failed",
        error: message,
      },
    };
  }
}

// ── copy-phase primitive ─────────────────────────────────────────────────────

/**
 * Generate localized copy for one (product, locale). Runs prohibited-word
 * QA on the result. Safe to call in isolation — Phase 5 "Regenerate this
 * copy" reuses this exact function, then cascades to the 3 ratio tiles.
 *
 * WHY the ratio is NOT an input: copy is CONTENT (product × audience ×
 * language). Ratio affects how the strings are placed by the compositor,
 * not what they say. One call here, three tiles downstream.
 */
export async function generateCopy(
  product: CampaignBrief["products"][number],
  locale: Locale,
  brief: CampaignBrief,
  ctx: RunContext,
  campaignId: string,
  hooks?: RunHooks,
): Promise<CopyBundle> {
  const copyJob: CopyJob = { kind: "copy", campaignId, product: product.name, locale };
  const emit = (status: ProgressStatus, extra: Partial<ProgressEvent> = {}) =>
    hooks?.onProgress?.({
      product: product.name,
      locale,
      assetType: "copy",
      status,
      ...extra,
    });

  try {
    emit("started");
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

    // QA on generated copy — the prompt tells Claude not to use these
    // words, but slips happen. Advisory: surface a flag; never fail.
    const qaFlag = checkProhibitedWords(
      { headline: copy.headline, cta: copy.cta },
      ctx.brand.prohibitedWords,
    );

    const status: ProgressStatus = qaFlag.found ? "warned" : "completed";
    emit(status, {
      latencyMs: copy.latencyMs,
      error: qaFlag.found
        ? `prohibited words in copy: ${qaFlag.matches.join(", ")}`
        : undefined,
    });

    return {
      outcome: {
        campaignId,
        product: product.name,
        locale,
        status: "completed",
        headline: copy.headline,
        cta: copy.cta,
        model: copy.model,
        latencyMs: copy.latencyMs,
        costUsd: copy.costUsd,
        qaFlag,
        result: {
          key: assetKey(copyJob),
          assetType: "copy",
          latencyMs: copy.latencyMs,
          costUsd: copy.costUsd,
        },
      },
    };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    emit("failed", { error: message });
    return {
      outcome: {
        campaignId,
        product: product.name,
        locale,
        status: "failed",
        error: message,
      },
    };
  }
}

// ── tile-phase primitive ─────────────────────────────────────────────────────

/**
 * Produce one (product, ratio, locale) tile from an already-generated
 * hero and copy. No API calls — just crop + composite + persist. Safe to
 * call in isolation: Phase 5 "Regenerate this tile" reuses this exact
 * function passing the cached hero + copy.
 *
 * A hero or copy failure cascades to every affected tile with a clear
 * `hero: <reason>` / `copy: <reason>` message.
 */
export async function generateTile(
  tile: {
    campaignId: string;
    product: CampaignBrief["products"][number];
    ratio: Ratio;
    locale: Locale;
  },
  ctx: RunContext,
  pack: RenderPack,
  heroBundle: HeroBundle,
  copyBundle: CopyBundle,
  hooks?: RunHooks,
): Promise<TileOutcome> {
  const { campaignId, product, ratio, locale } = tile;
  const emit = (status: ProgressStatus, extra: Partial<ProgressEvent> = {}) =>
    hooks?.onProgress?.({
      product: product.name,
      ratio,
      locale,
      assetType: "tile",
      status,
      ...extra,
    });

  const tileJob: TileJob = { kind: "tile", campaignId, product: product.name, ratio, locale };

  emit("started");

  // Cascade upstream failure — no wasted composite work.
  if (heroBundle.outcome.status !== "completed" || !heroBundle.heroBytes) {
    const message = `hero: ${heroBundle.outcome.error ?? "not available"}`;
    emit("failed", { error: message });
    return {
      campaignId,
      product: product.name,
      ratio,
      locale,
      status: "failed",
      error: message,
    };
  }
  if (
    copyBundle.outcome.status !== "completed" ||
    !copyBundle.outcome.headline ||
    !copyBundle.outcome.cta
  ) {
    const message = `copy: ${copyBundle.outcome.error ?? "not available"}`;
    emit("failed", { error: message });
    return {
      campaignId,
      product: product.name,
      ratio,
      locale,
      status: "failed",
      error: message,
    };
  }

  // QA flags on the tile are INHERITED from the shared upstream units —
  // the same hero + same copy underneath, so the same assessments apply.
  const qaFlags: QaFlags = {
    heroPalette: heroBundle.outcome.qaFlag,
    prohibitedWords: copyBundle.outcome.qaFlag,
  };

  try {
    // Crop the shared hero to the target ratio, then composite the shared
    // copy strings. The compositor's per-ratio LAYOUT (top vs. bottom
    // text, font sizing, safe zones) stays ratio-specific — only the
    // STRINGS are shared across ratios, not the composition.
    const cropped = await cropToRatio(heroBundle.heroBytes, ratio);
    const composited = await compositeMessage(cropped, {
      headline: copyBundle.outcome.headline,
      cta: copyBundle.outcome.cta,
      ratio,
      pack,
    });
    const written = await ctx.store.writeAsset(tileJob, composited);
    // qaPass reflects the hero palette check — the only uncontrolled input.
    // The compositor's logo/scrim/text is guaranteed-by-construction so we
    // don't re-check our own deterministic output here.
    const qaPass =
      !qaFlags.heroPalette || qaFlags.heroPalette.onBrand
        ? !qaFlags.prohibitedWords?.found
        : false;
    emit(qaPass ? "completed" : "warned", { qaPass });

    return {
      campaignId,
      product: product.name,
      ratio,
      locale,
      status: "completed",
      location: written.location,
      // Denormalized from CopyOutcome — reviewer convenience.
      headline: copyBundle.outcome.headline,
      cta: copyBundle.outcome.cta,
      heroModel: heroBundle.outcome.model,
      copyModel: copyBundle.outcome.model,
      qaFlags:
        (qaFlags.heroPalette && !qaFlags.heroPalette.onBrand) ||
        qaFlags.prohibitedWords?.found
          ? qaFlags
          : undefined,
    };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    emit("failed", { error: message });
    return {
      campaignId,
      product: product.name,
      ratio,
      locale,
      status: "failed",
      error: message,
    };
  }
}

// ── run-level orchestrator ───────────────────────────────────────────────────

/**
 * Run the full brief end-to-end. Pipelines PER PRODUCT (hero → that
 * product's copies → that product's tiles), with different products'
 * pipelines running concurrently against each other under one shared
 * concurrency limit. Emits progress events as it goes, writes
 * `manifest.json` + `stats.json` alongside the per-tile PNGs.
 *
 * WHY per-product pipelining (not three global barrier-synced phases):
 * an earlier version ran ALL heroes via one `Promise.all`, THEN all
 * copies via another, THEN all tiles via a third — three synchronized
 * "waves". Real (and even fake) provider latency is similar across
 * same-phase calls, so within a wave every item tended to flip from
 * "running" to "done" within the same short window, and the WHOLE next
 * wave was blocked on the slowest item of the previous one even though
 * per-product work has no cross-product dependency. Pipelining per
 * product removes that artificial barrier: product A's copy calls can
 * start the instant product A's hero finishes, without waiting on
 * product B's hero. onProgress events now land staggered across the
 * run's real wall-clock shape instead of bursting in three synchronized
 * batches — this is the same event, just no longer gated on unrelated work.
 *
 * Final result arrays/maps are reassembled in brief-declared order below
 * (Array.map/flatMap preserve index order regardless of which promise
 * settles first), so manifest ordering is unaffected by this — only the
 * WALL-CLOCK SHAPE of the run changes, not its output.
 */
export async function runCampaign(
  brief: CampaignBrief,
  ctx: RunContext,
  hooks?: RunHooks,
): Promise<CampaignRunResult> {
  // Web API passes a pre-allocated UUID; CLI omits it and gets a timestamp ID.
  const campaignId = ctx.campaignId ?? `run-${Date.now()}`;

  // COMPLIANCE-BY-CONSTRUCTION GATE. Build the render pack (logo bytes,
  // font bytes, palette) once up front. Missing logo or unreadable font
  // fails the whole run HERE with a specific error, before any Bedrock call.
  const pack = await loadRenderPack(ctx.brand);

  // Single shared limit across every hero/copy/tile call in the run —
  // prevents the total number of concurrent Bedrock-inflight (or, for
  // tiles, Sharp-inflight) calls from exceeding ctx.concurrency regardless
  // of how many products × locales × ratios are in the brief, or how many
  // per-product pipelines happen to be racing each other at once.
  const limit = pLimit(ctx.concurrency);

  // Key format `<productName>::<locale>` — `::` isn't a valid substring
  // of a product name or locale token, so no collision.
  const pairKey = (product: string, locale: Locale) => `${product}::${locale}`;

  // ── Per-product pipeline, all products racing concurrently ───────────
  const perProduct = await Promise.all(
    brief.products.map(async (product) => {
      const heroBundle = await limit(() =>
        generateHero(product, brief, ctx, campaignId, hooks),
      );

      // This product's locale copies start as soon as ITS hero is ready —
      // not gated on any other product's hero.
      const copyBundles = await Promise.all(
        brief.locales.map((locale) =>
          limit(() => generateCopy(product, locale, brief, ctx, campaignId, hooks)),
        ),
      );

      // This product's tiles (no API calls — pure crop + composite) start
      // as soon as ITS copies are ready.
      const tileOutcomes = await Promise.all(
        brief.locales.flatMap((locale, li) =>
          brief.aspectRatios.map((ratio) =>
            limit(() =>
              generateTile(
                { campaignId, product, ratio, locale },
                ctx,
                pack,
                heroBundle,
                copyBundles[li],
                hooks,
              ),
            ),
          ),
        ),
      );

      return { product, heroBundle, copyBundles, tileOutcomes };
    }),
  );

  // ── Reassemble flat, brief-ordered results + lookup maps ─────────────
  const heroBundlesByProduct = new Map<string, HeroBundle>();
  const heroOutcomes: HeroOutcome[] = [];
  const copyBundlesByProductLocale = new Map<string, CopyBundle>();
  const copyOutcomes: CopyOutcome[] = [];
  const outcomes: TileOutcome[] = [];

  for (const { product, heroBundle, copyBundles, tileOutcomes } of perProduct) {
    heroBundlesByProduct.set(product.name, heroBundle);
    heroOutcomes.push(heroBundle.outcome);

    brief.locales.forEach((locale, li) => {
      copyBundlesByProductLocale.set(pairKey(product.name, locale), copyBundles[li]);
      copyOutcomes.push(copyBundles[li].outcome);
    });

    outcomes.push(...tileOutcomes);
  }

  // Metric rows: hero rows (one per successful product hero) + copy
  // rows (one per successful (product, locale) copy). Tile rows aren't
  // paid work; they don't contribute cost or latency.
  const heroMetrics = heroOutcomes
    .map((h) => h.result)
    .filter((r): r is AssetResult => !!r);
  const copyMetrics = copyOutcomes
    .map((c) => c.result)
    .filter((r): r is AssetResult => !!r);
  const allResults = [...heroMetrics, ...copyMetrics];

  const variantsProduced = outcomes.filter((o) => o.status === "completed").length;
  const variantsPassed = outcomes.filter(
    (o) =>
      o.status === "completed" &&
      (!o.qaFlags?.heroPalette || o.qaFlags.heroPalette.onBrand),
  ).length;
  const heroesReused = heroOutcomes.filter((h) => h.reused === true).length;

  const stats = computeStats(allResults, {
    manualMinutesPerVariant: ctx.manualMinutesPerVariant,
    variantsProduced,
    variantsPassed,
    heroesReused,
  });

  const manifest = {
    campaignId,
    campaignName: brief.campaignName,
    createdAt: new Date().toISOString(),
    brief,
    heroes: heroOutcomes,
    copies: copyOutcomes,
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

  return {
    campaignId,
    heroes: heroOutcomes,
    copies: copyOutcomes,
    outcomes,
    stats,
    manifestPath,
    statsPath,
    heroBundles: heroBundlesByProduct,
    copyBundles: copyBundlesByProductLocale,
  };
}
