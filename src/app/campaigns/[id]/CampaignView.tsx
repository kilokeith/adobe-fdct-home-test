"use client";
/**
 * Reads the campaign brief from localStorage and renders a summary.
 * This is the Phase 4 stub — Phase 5 wires in the SSE stream and results grid.
 */
import { useEffect, useState } from "react";
import { loadCampaignBrief } from "@/lib/brief-storage";
import type { CampaignBrief } from "../../../../core/schema/campaign.schema";

const LOCALE_LABELS: Record<string, string> = {
  en: "English",
  es: "Spanish",
  ja: "Japanese",
  fr: "French",
};

export function CampaignView({ id }: { id: string }) {
  const [brief, setBrief] = useState<CampaignBrief | null>(null);

  useEffect(() => {
    setBrief(loadCampaignBrief(id));
  }, [id]);

  if (!brief) {
    return (
      <div className="text-center py-24 text-zinc-400">
        <p className="text-lg">Campaign brief not found.</p>
        <a href="/campaigns/new" className="mt-4 inline-block text-sm text-brand-red hover:underline">
          Create a new campaign
        </a>
      </div>
    );
  }

  const variantCount =
    brief.products.length * brief.aspectRatios.length * brief.locales.length;

  return (
    <div className="flex flex-col gap-8">
      {/* Header */}
      <div className="flex items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-zinc-900">
            {brief.campaignName}
          </h1>
          <p className="mt-1 text-sm text-zinc-500">
            {brief.products.length} products · {brief.locales.map((l) => LOCALE_LABELS[l] ?? l).join(", ")} ·{" "}
            {brief.aspectRatios.join(", ")} · {variantCount} variants
          </p>
        </div>
        <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-medium bg-amber-50 text-amber-700 border border-amber-200">
          <span className="w-1.5 h-1.5 rounded-full bg-amber-400" />
          Pending
        </span>
      </div>

      {/* Phase 5 placeholder */}
      <div className="border border-dashed border-zinc-300 rounded-xl p-8 text-center bg-zinc-50">
        <p className="text-sm font-medium text-zinc-600">Generation coming in Phase 5</p>
        <p className="mt-1 text-xs text-zinc-400">
          Phase 5 will POST to /api/campaigns, stream progress via SSE, and render the
          results grid with per-asset regenerate buttons.
        </p>
      </div>

      {/* Products summary */}
      <section>
        <h2 className="text-xs font-semibold uppercase tracking-wide text-zinc-400 mb-3">
          Products
        </h2>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          {brief.products.map((p, i) => (
            <div key={i} className="border border-zinc-200 rounded-lg p-3">
              <p className="text-sm font-medium text-zinc-800">{p.name}</p>
              <p className="mt-0.5 text-xs text-zinc-500 line-clamp-2">{p.description}</p>
              {p.assetHint && (
                <p className="mt-1 text-xs text-zinc-400">Reuse: {p.assetHint}</p>
              )}
            </div>
          ))}
        </div>
      </section>

      {/* Brief JSON */}
      <details className="border border-zinc-200 rounded-md overflow-hidden">
        <summary className="cursor-pointer px-4 py-2.5 text-sm font-medium text-zinc-600 bg-zinc-50 select-none hover:bg-zinc-100 transition-colors">
          Full brief JSON
        </summary>
        <pre className="p-4 text-xs text-zinc-700 overflow-auto max-h-64 bg-white leading-relaxed">
          {JSON.stringify(brief, null, 2)}
        </pre>
      </details>

      {/* Actions */}
      <div className="flex gap-3">
        <a
          href="/campaigns/new"
          className="px-4 py-2 text-sm border border-zinc-300 rounded-md hover:bg-zinc-50 transition-colors"
        >
          ← New campaign
        </a>
      </div>
    </div>
  );
}
