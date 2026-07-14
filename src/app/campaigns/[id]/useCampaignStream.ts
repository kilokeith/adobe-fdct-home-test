"use client";
import { useEffect, useRef, useState } from "react";
import type { CampaignBrief } from "../../../../core/schema/campaign.schema";
import type { BrandGuidelines } from "../../../../core/schema/brand-guidelines.schema";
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

/** Shape returned by GET /api/campaigns/[id]/manifest */
interface ManifestResponse {
  brief: CampaignBrief;
  /** Absent for campaigns saved before guidelines snapshots shipped, or a
   *  run that finished but was never explicitly Saved (guidelines.json only
   *  gets written on Save — see that route). */
  brand?: BrandGuidelines;
  outcomes: Array<{
    product: string;
    ratio: string;
    locale: string;
    status: "completed" | "failed";
    url?: string;
    headline?: string;
    cta?: string;
    error?: string;
    qaFlags?: {
      heroPalette?: HeroPaletteFlag;
      prohibitedWords?: ProhibitedWordFlag;
    };
  }>;
  heroes: HeroQa[];
  copies: CopyQa[];
  stats: RunResult["stats"] | null;
}

export function useCampaignStream(campaignId: string, enabled: boolean) {
  const [events, setEvents] = useState<Record<string, AssetEvent>>({});
  const [runResult, setRunResult] = useState<RunResult | null>(null);
  const [brief, setBrief] = useState<CampaignBrief | null>(null);
  const [brand, setBrand] = useState<BrandGuidelines | null>(null);
  const [error, setError] = useState<string | null>(null);
  // Guard against running the S3 manifest fetch more than once per mount.
  const s3Tried = useRef(false);

  // ── Hydrate from localStorage (and fall back to S3 manifest) ─────────────
  useEffect(() => {
    s3Tried.current = false; // reset on campaignId change

    // 1. Try localStorage (same-browser, same-session path).
    const cachedEvents = localStorage.getItem(`campaign:${campaignId}`);
    const cachedResult = localStorage.getItem(`campaign:${campaignId}:result`);
    if (cachedEvents) setEvents(JSON.parse(cachedEvents));
    if (cachedResult) setRunResult(JSON.parse(cachedResult));

    // 2. If localStorage is empty, try the S3 manifest API. This handles
    //    different devices, incognito, cleared storage, or server restarts.
    if (!cachedEvents && !cachedResult && !s3Tried.current) {
      s3Tried.current = true;
      fetch(`/api/campaigns/${campaignId}/manifest`)
        .then((r) => (r.ok ? (r.json() as Promise<ManifestResponse>) : null))
        .then((data) => {
          if (!data) return;

          setBrief(data.brief);
          if (data.brand) setBrand(data.brand);

          // Build events map from the manifest outcomes.
          const evts: Record<string, AssetEvent> = {};
          for (const o of data.outcomes ?? []) {
            const qaPass =
              !o.qaFlags ||
              ((o.qaFlags.heroPalette?.onBrand !== false) &&
                !o.qaFlags.prohibitedWords?.found);
            evts[`${o.product}/${o.ratio}/${o.locale}/tile`] = {
              product: o.product,
              ratio: o.ratio,
              locale: o.locale,
              assetType: "tile",
              status: o.status === "completed" ? "done" : "error",
              url: o.url,
              error: o.error,
              qaPass: o.status === "completed" ? qaPass : undefined,
            };
          }
          // Add hero events (for the hero status row).
          for (const h of data.heroes ?? []) {
            evts[`${h.product}/hero`] = {
              product: h.product,
              assetType: "hero",
              status: "done",
              error:
                h.qaFlag && !h.qaFlag.onBrand
                  ? `hero palette drift: dominant rgb(${h.qaFlag.dominant.r},${h.qaFlag.dominant.g},${h.qaFlag.dominant.b}) ` +
                    `${h.qaFlag.closestDistance} > tolerance ${h.qaFlag.threshold}`
                  : undefined,
            };
          }
          // Add copy events (for the per-locale copy status).
          for (const c of data.copies ?? []) {
            evts[`${c.product}/${c.locale}/copy`] = {
              product: c.product,
              locale: c.locale,
              assetType: "copy",
              status: "done",
            };
          }
          setEvents(evts);

          if (data.stats) {
            setRunResult({
              stats: data.stats,
              heroes: data.heroes ?? [],
              copies: data.copies ?? [],
            });
          }
        })
        .catch(() => {
          // S3 may not be configured (FS dev mode) or campaign doesn't exist —
          // silently ignore; the SSE path will handle live runs.
        });
    }
  }, [campaignId]);

  // ── SSE stream for live / in-progress runs ────────────────────────────────
  useEffect(() => {
    // Don't open SSE if the caller disabled it or if we already have a
    // completed result (from localStorage or S3 manifest).
    if (!enabled || runResult) return;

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
  }, [campaignId, enabled, runResult]);

  return { events, runResult, brief, brand, error };
}
