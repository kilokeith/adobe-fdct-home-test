/**
 * Dashboard metrics computed from ACTUAL run data — no fabricated analytics.
 * The one assumption (`manualMinutesPerVariant`) is a documented config
 * value, NOT a magic constant, so the ROI claim is defensible and
 * adjustable live.
 *
 * VARIANT vs. HERO: after the Phase 2 architecture change, one HERO
 * generation serves many VARIANTS (one composited post per ratio × locale).
 * The pipeline computes `variantsProduced` + `variantsPassed` from
 * TILE outcomes and passes them in — this function no longer infers those
 * counts from image-row counts (which used to be 1:1 with variants; they
 * aren't anymore).
 *
 * LATENCY PERCENTILES measure HERO calls, because heroes are the
 * expensive/slow operation. Copy calls are sub-second and don't move p50/p95
 * meaningfully; they're still summed into `totalCostUsd` and total wall-clock.
 */
export interface AssetResult {
  key: string;
  /** Which paid API call this row records. Was "image | copy" pre-Phase 2. */
  assetType: "hero" | "copy";
  latencyMs: number;
  costUsd: number; // actual per-call cost (from provider pricing × this call)
}

export interface StatsConfig {
  /** Baseline for the time-saved metric. Stated assumption; adjustable live. */
  manualMinutesPerVariant: number;
  /** How many finished tiles (composited posts) the run produced. Counted at
   *  the pipeline layer where tile outcomes are visible; passed in so this
   *  function stays a pure math step over already-derived inputs. */
  variantsProduced: number;
  /** How many finished tiles passed brand QA. Currently gated on the hero
   *  palette check (one flag per product, propagated to each of that
   *  product's tiles). `variantsPassed <= variantsProduced`. */
  variantsPassed: number;
  /** How many hero rows came from reused input assets (rather than the
   *  image provider). Split into `heroImagesGenerated` vs.
   *  `heroImagesReused` in the output so the reuse rate is visible. */
  heroesReused: number;
}

const p = (arr: number[], q: number) => {
  if (!arr.length) return 0;
  const s = [...arr].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.floor(q * (s.length - 1)))];
};

export function computeStats(results: AssetResult[], cfg: StatsConfig) {
  const heroes = results.filter((r) => r.assetType === "hero");
  const totalCost = results.reduce((s, r) => s + r.costUsd, 0);
  // Wall-clock sum across all paid calls. Phase 5 parallelization will make
  // wall-clock closer to max-per-tile than sum-of-all; the "sum" form here
  // matches sequential execution.
  const wallClockMs = results.reduce((s, r) => s + r.latencyMs, 0);
  // Latency percentiles from HERO calls only — the expensive operation and
  // the one a user notices. Copy is sub-second and drowns the signal.
  const heroLatencies = heroes.map((r) => r.latencyMs);

  const manualMinutes = cfg.variantsProduced * cfg.manualMinutesPerVariant;
  const pipelineMinutes = wallClockMs / 60000;

  return {
    variantsProduced: cfg.variantsProduced,
    /** Heroes ACTUALLY generated via the image provider (paid API calls). */
    heroImagesGenerated: heroes.length - cfg.heroesReused,
    /** Heroes pulled from input assets — a Bedrock call saved per row. */
    heroImagesReused: cfg.heroesReused,
    costPerVariantUsd:
      cfg.variantsProduced ? +(totalCost / cfg.variantsProduced).toFixed(4) : 0,
    totalCostUsd: +totalCost.toFixed(4),
    timeSavedMinutes: +(manualMinutes - pipelineMinutes).toFixed(1),
    timeReductionPct: manualMinutes
      ? +(((manualMinutes - pipelineMinutes) / manualMinutes) * 100).toFixed(1)
      : 0,
    brandCompliancePassRate:
      cfg.variantsProduced ? +((cfg.variantsPassed / cfg.variantsProduced) * 100).toFixed(1) : 0,
    heroLatencyP50Ms: p(heroLatencies, 0.5),
    heroLatencyP95Ms: p(heroLatencies, 0.95),
    /**
     * Actual AI wall-clock in minutes (sum of all paid API call latencies).
     * Exported so the client can recompute time-saved live when the user
     * adjusts the manual-baseline slider — no extra server round-trip needed.
     * Formula: timeSaved = variantsProduced × newManual − pipelineMinutes.
     */
    pipelineMinutes: +pipelineMinutes.toFixed(2),
    /** Total paid API calls this run (heroes + copies). Shown on dashboard. */
    apiCalls: results.length,
  };
}
