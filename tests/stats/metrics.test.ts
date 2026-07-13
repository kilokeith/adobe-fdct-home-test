import { describe, it, expect } from "vitest";
import { computeStats, type AssetResult } from "../../core/stats/metrics";

const hero = (latencyMs: number, costUsd: number): AssetResult => ({
  key: `hero-${latencyMs}`,
  assetType: "hero",
  latencyMs,
  costUsd,
});
const copy = (latencyMs: number, costUsd: number): AssetResult => ({
  key: `copy-${latencyMs}`,
  assetType: "copy",
  latencyMs,
  costUsd,
});

describe("computeStats", () => {
  it("sums cost and wall-clock across all results, and counts apiCalls", () => {
    const results = [hero(1000, 0.065), copy(200, 0.001), copy(300, 0.001)];
    const stats = computeStats(results, {
      manualMinutesPerVariant: 30,
      variantsProduced: 3,
      variantsPassed: 3,
      heroesReused: 0,
    });
    expect(stats.totalCostUsd).toBeCloseTo(0.067, 4);
    expect(stats.apiCalls).toBe(3);
    // pipelineMinutes = (1000+200+300)ms / 60000, rounded to 2 decimals by computeStats.
    expect(stats.pipelineMinutes).toBe(+(1500 / 60000).toFixed(2));
  });

  it("computes cost-per-variant only from finished variants, not API call count", () => {
    // One hero feeds many variants (tiles) — cost is amortized per variant,
    // not per paid call.
    const results = [hero(1000, 0.1)];
    const stats = computeStats(results, {
      manualMinutesPerVariant: 30,
      variantsProduced: 9, // 3 ratios x 3 locales from this one hero
      variantsPassed: 9,
      heroesReused: 0,
    });
    expect(stats.costPerVariantUsd).toBeCloseTo(0.1 / 9, 4);
  });

  it("guards divide-by-zero when no variants were produced", () => {
    const stats = computeStats([], {
      manualMinutesPerVariant: 30,
      variantsProduced: 0,
      variantsPassed: 0,
      heroesReused: 0,
    });
    expect(stats.costPerVariantUsd).toBe(0);
    expect(stats.brandCompliancePassRate).toBe(0);
    expect(stats.timeReductionPct).toBe(0);
  });

  it("computes p50/p95 latency from HERO calls only, ignoring copy latency", () => {
    // 10 hero latencies 100..1000ms in steps of 100; copy latencies are
    // huge outliers that must NOT influence the percentiles.
    const heroLatencies = Array.from({ length: 10 }, (_, i) => (i + 1) * 100);
    const results: AssetResult[] = [
      ...heroLatencies.map((ms) => hero(ms, 0.01)),
      copy(999999, 0.001),
    ];
    const stats = computeStats(results, {
      manualMinutesPerVariant: 30,
      variantsProduced: 10,
      variantsPassed: 10,
      heroesReused: 0,
    });
    // p(arr, q) = sorted[floor(q * (n-1))]; n=10 -> floor(0.5*9)=4 -> index 4 -> 500
    expect(stats.heroLatencyP50Ms).toBe(500);
    // floor(0.95*9)=8 -> index 8 -> 900
    expect(stats.heroLatencyP95Ms).toBe(900);
  });

  it("returns 0 latency percentiles when there are no hero results", () => {
    const stats = computeStats([copy(500, 0.001)], {
      manualMinutesPerVariant: 30,
      variantsProduced: 1,
      variantsPassed: 1,
      heroesReused: 0,
    });
    expect(stats.heroLatencyP50Ms).toBe(0);
    expect(stats.heroLatencyP95Ms).toBe(0);
  });

  it("computes time-saved and time-reduction against the manual baseline", () => {
    // 2 variants x 30 manual minutes = 60 manual minutes baseline.
    // Pipeline wall-clock: 2000ms hero -> 2000/60000 = 0.0333 minutes.
    const stats = computeStats([hero(2000, 0.065)], {
      manualMinutesPerVariant: 30,
      variantsProduced: 2,
      variantsPassed: 2,
      heroesReused: 0,
    });
    const manualMinutes = 60;
    const pipelineMinutes = 2000 / 60000;
    expect(stats.timeSavedMinutes).toBeCloseTo(manualMinutes - pipelineMinutes, 1);
    expect(stats.timeReductionPct).toBeCloseTo(
      ((manualMinutes - pipelineMinutes) / manualMinutes) * 100,
      1,
    );
  });

  it("splits hero rows into generated vs reused, and computes brand-compliance pass rate", () => {
    const stats = computeStats([hero(1000, 0.065), hero(0, 0)], {
      manualMinutesPerVariant: 30,
      variantsProduced: 10,
      variantsPassed: 8,
      heroesReused: 1,
    });
    expect(stats.heroImagesGenerated).toBe(1); // 2 hero rows total - 1 reused
    expect(stats.heroImagesReused).toBe(1);
    expect(stats.brandCompliancePassRate).toBeCloseTo(80, 1);
  });
});
