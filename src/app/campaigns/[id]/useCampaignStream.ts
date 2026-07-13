"use client";
import { useEffect, useState } from "react";

export interface AssetEvent {
  product: string;
  ratio: string;
  locale: string;
  assetType: "image" | "copy";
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
    const key = (e: AssetEvent) => `${e.product}/${e.ratio}/${e.locale}/${e.assetType}`;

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
