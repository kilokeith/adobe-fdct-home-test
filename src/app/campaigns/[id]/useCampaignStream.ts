"use client";
import { useEffect, useState } from "react";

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
}

export function useCampaignStream(campaignId: string, enabled: boolean) {
  const [events, setEvents] = useState<Record<string, AssetEvent>>({});
  const [stats, setStats] = useState<any>(null);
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
      setStats(JSON.parse((m as MessageEvent).data));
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
  }, [campaignId]);

  return { events, stats, error };
}
