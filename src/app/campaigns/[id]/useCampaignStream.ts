"use client";
import { useEffect, useState } from "react";
import type { HeroPaletteFlag } from "../../../../core/qa/hero-palette-check";
import type { ProhibitedWordFlag } from "../../../../core/qa/prohibited-word-check";

export interface AssetEvent {
  product: string;
  // Present on `tile` events. Absent on `hero` (per product) and `copy`
  // (per product+locale — no ratio). Matches ProgressEvent in
  // core/pipeline/run-campaign.ts.
  ratio?: string;
  // Present on `copy` and `tile` events; absent on `hero`.
  locale?: string;
  assetType: "hero" | "copy" | "tile";
  status: "queued" | "running" | "done" | "error";
  url?: string;
  error?: string;
  /**
   * Brand-compliance result for tile events only.
   * `true` = hero palette on-brand AND no prohibited words in copy.
   * `false` = at least one check flagged.
   * `undefined` = tile failed before QA could run (upstream error).
   *
   * WHY only for tiles: tiles are the DELIVERED OUTPUT. Heroes and copies
   * are intermediate assets; their individual QA flags flow into `runResult`
   * for the compliance breakdown panel.
   */
  qaPass?: boolean;
}

/** Per-hero palette result for the compliance breakdown panel. */
export interface HeroQa {
  product: string;
  qaFlag?: HeroPaletteFlag;
}

/** Per-(product,locale) copy result for the compliance breakdown panel. */
export interface CopyQa {
  product: string;
  locale: string;
  headline?: string;
  cta?: string;
  qaFlag?: ProhibitedWordFlag;
}

/** The enriched payload sent in the `done` SSE event. */
export interface RunResult {
  stats: {
    variantsProduced: number;
    costPerVariantUsd: number;
    totalCostUsd: number;
    timeSavedMinutes: number;
    timeReductionPct: number;
    brandCompliancePassRate: number;
    heroLatencyP50Ms: number;
    heroLatencyP95Ms: number;
    pipelineMinutes: number;
    apiCalls: number;
    heroImagesGenerated: number;
    heroImagesReused: number;
  };
  heroes: HeroQa[];
  copies: CopyQa[];
}

export function useCampaignStream(campaignId: string, enabled: boolean) {
  const [events, setEvents] = useState<Record<string, AssetEvent>>({});
  const [runResult, setRunResult] = useState<RunResult | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!enabled) return;
    const es = new EventSource(`/api/campaigns/${campaignId}/events`);
    // Event key shape per assetType — matches assetKey() in schema.
    const key = (e: AssetEvent) => {
      if (e.assetType === "hero") return `${e.product}/hero`;
      if (e.assetType === "copy") return `${e.product}/${e.locale}/copy`;
      return `${e.product}/${e.ratio}/${e.locale}/tile`;
    };

    es.addEventListener("asset", (m) => {
      const e: AssetEvent = JSON.parse((m as MessageEvent).data);
      setEvents((prev) => {
        const next = { ...prev, [key(e)]: e };
        // persist working state to localStorage so a refresh keeps results
        localStorage.setItem(`campaign:${campaignId}`, JSON.stringify(next));
        return next;
      });
    });
    es.addEventListener("done", (m) => {
      const payload: RunResult = JSON.parse((m as MessageEvent).data);
      setRunResult(payload);
      localStorage.setItem(`campaign:${campaignId}:result`, JSON.stringify(payload));
      es.close();
    });
    es.addEventListener("error", (m) => {
      const d = (m as MessageEvent).data;
      if (d) setError(JSON.parse(d).message);
      es.close();
    });
    return () => es.close();
  }, [campaignId, enabled]);

  // on mount, hydrate from localStorage (working-state persistence)
  useEffect(() => {
    const cached = localStorage.getItem(`campaign:${campaignId}`);
    if (cached) setEvents(JSON.parse(cached));
    const cachedResult = localStorage.getItem(`campaign:${campaignId}:result`);
    if (cachedResult) setRunResult(JSON.parse(cachedResult));
  }, [campaignId]);

  return { events, runResult, error };
}
