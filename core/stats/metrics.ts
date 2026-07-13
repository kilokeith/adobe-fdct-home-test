/**
 * Dashboard metrics computed from ACTUAL run data — no fabricated analytics.
 * The one assumption (manualMinutesPerVariant) is a documented config value,
 * NOT a magic constant, so the ROI claim is defensible and adjustable live.
 */
export interface AssetResult {
  key: string;
  assetType: "image" | "copy";
  latencyMs: number;
  costUsd: number; // actual per-call cost (from provider pricing × this call)
  compliancePass?: boolean; // images only
}

export interface StatsConfig {
  manualMinutesPerVariant: number; // ASSUMPTION — state in README + UI. Default 30.
}

const p = (arr: number[], q: number) => {
  if (!arr.length) return 0;
  const s = [...arr].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.floor(q * (s.length - 1)))];
};

export function computeStats(results: AssetResult[], cfg: StatsConfig) {
  const images = results.filter((r) => r.assetType === "image");
  const variantsProduced = images.length; // one composited post per image variant
  const totalCost = results.reduce((s, r) => s + r.costUsd, 0);
  const wallClockMs = results.reduce((s, r) => s + r.latencyMs, 0); // sum; use max if fully parallel
  const latencies = images.map((r) => r.latencyMs);
  const passes = images.filter((r) => r.compliancePass === true).length;

  const manualMinutes = variantsProduced * cfg.manualMinutesPerVariant;
  const pipelineMinutes = wallClockMs / 60000;

  return {
    variantsProduced,
    costPerVariantUsd: variantsProduced ? +(totalCost / variantsProduced).toFixed(4) : 0,
    totalCostUsd: +totalCost.toFixed(4),
    timeSavedMinutes: +(manualMinutes - pipelineMinutes).toFixed(1),
    timeReductionPct: manualMinutes ? +(((manualMinutes - pipelineMinutes) / manualMinutes) * 100).toFixed(1) : 0,
    brandCompliancePassRate: images.length ? +((passes / images.length) * 100).toFixed(1) : 0,
    latencyP50Ms: p(latencies, 0.5),
    latencyP95Ms: p(latencies, 0.95),
  };
}
