/**
 * Shared server-side fetcher for saved campaigns — used by both `/` (recent
 * campaigns preview) and `/campaigns` (full list) so the two pages can't
 * drift on how they reach GET /api/campaigns.
 */
import type { CampaignSummary } from "@/app/api/campaigns/route";

export type { CampaignSummary };

export async function getSavedCampaigns(): Promise<CampaignSummary[]> {
  try {
    // Absolute URL required for server-side fetch in Next.js App Router.
    const base =
      process.env.NEXT_PUBLIC_APP_URL ??
      (process.env.VERCEL_URL
        ? `https://${process.env.VERCEL_URL}`
        : "http://localhost:3000");
    const res = await fetch(`${base}/api/campaigns`, {
      cache: "no-store", // always fresh — new/saved campaigns must appear immediately
    });
    if (!res.ok) return [];
    return (await res.json()) as CampaignSummary[];
  } catch {
    return [];
  }
}

export function formatCampaignDate(iso: string): string {
  return new Date(iso).toLocaleString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}
