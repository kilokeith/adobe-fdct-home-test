"use client";
/**
 * Campaign results view.
 *
 * Opens an SSE connection to /api/campaigns/[id]/events on mount and
 * renders a live-updating grid of tiles as each asset completes.
 *
 * Grid layout: product → locale row → three ratio tiles side-by-side.
 * Regenerate buttons:
 *   - "Regenerate hero" per product: re-runs hero, cascades ALL ratios × ALL
 *     locales for that product (as required by the architecture invariant).
 *   - "Regenerate copy" per (product, locale): re-runs copy, cascades ALL
 *     ratios for that pair.
 * Both are blocking calls that update local event state on response.
 */
import { useEffect, useState } from "react";
import { loadCampaignBrief } from "@/lib/brief-storage";
import type { CampaignBrief } from "../../../../core/schema/campaign.schema";
import { useCampaignStream, type AssetEvent } from "./useCampaignStream";

// ── Label maps ───────────────────────────────────────────────────────────────

const LOCALE_LABELS: Record<string, string> = {
  en: "English",
  es: "Spanish",
  ja: "Japanese",
  fr: "French",
};

const RATIO_LABELS: Record<string, string> = {
  "1:1": "1:1",
  "9:16": "9:16",
  "16:9": "16:9",
};

// ── Tile key helpers (mirror useCampaignStream's key shape) ──────────────────

function heroKey(product: string) {
  return `${product}/hero`;
}
function copyKey(product: string, locale: string) {
  return `${product}/${locale}/copy`;
}
function tileKey(product: string, ratio: string, locale: string) {
  return `${product}/${ratio}/${locale}/tile`;
}

// ── Sub-components ───────────────────────────────────────────────────────────

function StatusDot({ status }: { status: AssetEvent["status"] | undefined }) {
  if (!status || status === "queued")
    return <span className="w-2 h-2 rounded-full bg-zinc-300 inline-block" />;
  if (status === "running")
    return <span className="w-2 h-2 rounded-full bg-amber-400 inline-block animate-pulse" />;
  if (status === "done")
    return <span className="w-2 h-2 rounded-full bg-emerald-500 inline-block" />;
  return <span className="w-2 h-2 rounded-full bg-red-500 inline-block" />;
}

function TileCard({
  event,
  ratio,
}: {
  event: AssetEvent | undefined;
  ratio: string;
}) {
  const status = event?.status;
  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex items-center gap-1.5">
        <StatusDot status={status} />
        <span className="text-xs text-zinc-500">{RATIO_LABELS[ratio] ?? ratio}</span>
      </div>
      <div className="border border-zinc-200 rounded-md overflow-hidden bg-zinc-50 aspect-video flex items-center justify-center relative">
        {event?.url ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={event.url}
            alt={`${ratio} tile`}
            className="w-full h-full object-contain"
          />
        ) : status === "running" ? (
          <span className="text-xs text-zinc-400 animate-pulse">Generating…</span>
        ) : status === "error" ? (
          <span className="text-xs text-red-500 px-2 text-center">{event?.error ?? "Failed"}</span>
        ) : (
          <span className="text-xs text-zinc-300">Queued</span>
        )}
      </div>
    </div>
  );
}

// ── Main component ────────────────────────────────────────────────────────────

export function CampaignView({ id }: { id: string }) {
  const [brief, setBrief] = useState<CampaignBrief | null>(null);
  const { events: streamEvents, stats, error: streamError } = useCampaignStream(id, true);
  const [localOverrides, setLocalOverrides] = useState<Record<string, AssetEvent>>({});
  const [regenState, setRegenState] = useState<Record<string, "loading" | "error">>({});
  const [saved, setSaved] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);

  // Merge stream events with local overrides (regenerated tiles win).
  const events: Record<string, AssetEvent> = { ...streamEvents, ...localOverrides };

  useEffect(() => {
    setBrief(loadCampaignBrief(id));
  }, [id]);

  // ── Derived run status ───────────────────────────────────────────────────
  const isRunning = !stats && !streamError;
  const tileCount = brief
    ? brief.products.length * brief.aspectRatios.length * brief.locales.length
    : 0;
  const doneCount = Object.values(events).filter(
    (e) => e.assetType === "tile" && e.status === "done",
  ).length;
  const errorCount = Object.values(events).filter(
    (e) => e.assetType === "tile" && e.status === "error",
  ).length;

  // ── Regenerate handler ───────────────────────────────────────────────────
  const regenerate = async (
    kind: "hero" | "copy",
    product: string,
    locale?: string,
  ) => {
    const key = kind === "hero" ? `regen-hero-${product}` : `regen-copy-${product}-${locale}`;
    setRegenState((prev) => ({ ...prev, [key]: "loading" }));

    try {
      const res = await fetch(`/api/campaigns/${id}/regenerate`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ kind, product, locale }),
      });
      const data = await res.json() as { tiles?: Array<{ product: string; ratio: string; locale: string; status: "done" | "error"; url?: string; error?: string }> };
      if (!res.ok || !data.tiles) {
        setRegenState((prev) => ({ ...prev, [key]: "error" }));
        return;
      }
      // Apply regenerated tiles to local override state.
      const overrides: Record<string, AssetEvent> = {};
      for (const tile of data.tiles) {
        overrides[tileKey(tile.product, tile.ratio, tile.locale)] = {
          product: tile.product,
          ratio: tile.ratio,
          locale: tile.locale,
          assetType: "tile",
          status: tile.status,
          url: tile.url,
          error: tile.error,
        };
      }
      setLocalOverrides((prev) => ({ ...prev, ...overrides }));
      setRegenState((prev) => {
        const next = { ...prev };
        delete next[key];
        return next;
      });
    } catch {
      setRegenState((prev) => ({ ...prev, [key]: "error" }));
    }
  };

  // ── Save handler ─────────────────────────────────────────────────────────
  const handleSave = async () => {
    const res = await fetch(`/api/campaigns/${id}/save`, { method: "POST" });
    if (res.ok) {
      setSaved(true);
    } else {
      const data = await res.json().catch(() => ({})) as { error?: string };
      setSaveError(data.error ?? "Save failed");
    }
  };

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

  return (
    <div className="flex flex-col gap-8">
      {/* ── Header ─────────────────────────────────────────────────────── */}
      <div className="flex items-start justify-between gap-4 flex-wrap">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-zinc-900">
            {brief.campaignName}
          </h1>
          <p className="mt-1 text-sm text-zinc-500">
            {brief.products.length} products ·{" "}
            {brief.locales.map((l) => LOCALE_LABELS[l] ?? l).join(", ")} ·{" "}
            {brief.aspectRatios.join(", ")} · {tileCount} tiles
          </p>
        </div>
        {isRunning ? (
          <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-medium bg-amber-50 text-amber-700 border border-amber-200">
            <span className="w-1.5 h-1.5 rounded-full bg-amber-400 animate-pulse" />
            Running — {doneCount}/{tileCount} tiles
          </span>
        ) : stats ? (
          <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-medium bg-emerald-50 text-emerald-700 border border-emerald-200">
            <span className="w-1.5 h-1.5 rounded-full bg-emerald-500" />
            Done — {tileCount - errorCount}/{tileCount} tiles
          </span>
        ) : streamError ? (
          <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-medium bg-red-50 text-red-700 border border-red-200">
            <span className="w-1.5 h-1.5 rounded-full bg-red-500" />
            Error
          </span>
        ) : null}
      </div>

      {streamError && (
        <div className="bg-red-50 border border-red-200 rounded-md px-4 py-3 text-sm text-red-700">
          Stream error: {streamError}
        </div>
      )}

      {/* ── Hero status row ─────────────────────────────────────────────── */}
      <div className="flex flex-wrap gap-4">
        {brief.products.map((p) => {
          const hEvent = events[heroKey(p.name)];
          return (
            <div key={p.name} className="flex items-center gap-2">
              <StatusDot status={hEvent?.status} />
              <span className="text-xs text-zinc-500">Hero: {p.name}</span>
            </div>
          );
        })}
      </div>

      {/* ── Results grid ────────────────────────────────────────────────── */}
      <div className="flex flex-col gap-10">
        {brief.products.map((product) => {
          const heroRegenKey = `regen-hero-${product.name}`;
          const heroRegenLoading = regenState[heroRegenKey] === "loading";

          return (
            <section key={product.name} className="flex flex-col gap-4">
              {/* Product header + hero regen */}
              <div className="flex items-center justify-between gap-4">
                <div>
                  <h2 className="text-sm font-semibold text-zinc-800">{product.name}</h2>
                  <p className="text-xs text-zinc-400 line-clamp-1">{product.description}</p>
                </div>
                {stats && (
                  <button
                    onClick={() => regenerate("hero", product.name)}
                    disabled={heroRegenLoading}
                    className="px-3 py-1 text-xs border border-zinc-300 rounded hover:bg-zinc-50 transition-colors disabled:opacity-50"
                  >
                    {heroRegenLoading ? "Regenerating…" : "↺ Regenerate hero"}
                  </button>
                )}
              </div>

              {/* Per-locale rows */}
              {brief.locales.map((locale) => {
                const copyEvent = events[copyKey(product.name, locale)];
                const copyRegenKey = `regen-copy-${product.name}-${locale}`;
                const copyRegenLoading = regenState[copyRegenKey] === "loading";

                return (
                  <div key={locale} className="border border-zinc-100 rounded-lg p-4 flex flex-col gap-3">
                    {/* Locale header + copy status + copy regen */}
                    <div className="flex items-center justify-between">
                      <div className="flex items-center gap-2">
                        <StatusDot status={copyEvent?.status} />
                        <span className="text-xs font-medium text-zinc-600">
                          {LOCALE_LABELS[locale] ?? locale}
                        </span>
                        {copyEvent?.status === "done" && (
                          <span className="text-xs text-zinc-400">copy ready</span>
                        )}
                      </div>
                      {stats && (
                        <button
                          onClick={() => regenerate("copy", product.name, locale)}
                          disabled={copyRegenLoading}
                          className="px-3 py-1 text-xs border border-zinc-300 rounded hover:bg-zinc-50 transition-colors disabled:opacity-50"
                        >
                          {copyRegenLoading ? "Regenerating…" : "↺ Regenerate copy"}
                        </button>
                      )}
                    </div>

                    {/* Three ratio tiles */}
                    <div className="grid grid-cols-3 gap-3">
                      {brief.aspectRatios.map((ratio) => (
                        <TileCard
                          key={ratio}
                          ratio={ratio}
                          event={events[tileKey(product.name, ratio, locale)]}
                        />
                      ))}
                    </div>
                  </div>
                );
              })}
            </section>
          );
        })}
      </div>

      {/* ── Stats ───────────────────────────────────────────────────────── */}
      {stats && (
        <section className="border border-zinc-200 rounded-lg p-4">
          <h2 className="text-xs font-semibold uppercase tracking-wide text-zinc-400 mb-3">
            Run stats
          </h2>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
            {[
              { label: "Variants produced", value: stats.variantsProduced },
              { label: "Time saved (min)", value: stats.timeSavedMinutes?.toFixed(1) ?? "—" },
              { label: "Total cost (USD)", value: stats.totalCostUsd != null ? `$${stats.totalCostUsd.toFixed(4)}` : "—" },
              { label: "API calls", value: stats.apiCalls ?? "—" },
            ].map(({ label, value }) => (
              <div key={label} className="flex flex-col gap-0.5">
                <span className="text-xs text-zinc-400">{label}</span>
                <span className="text-sm font-semibold text-zinc-800">{value}</span>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* ── Actions ─────────────────────────────────────────────────────── */}
      <div className="flex gap-3 flex-wrap">
        <a
          href="/campaigns/new"
          className="px-4 py-2 text-sm border border-zinc-300 rounded-md hover:bg-zinc-50 transition-colors"
        >
          ← New campaign
        </a>
        {stats && !saved && (
          <button
            onClick={handleSave}
            className="px-4 py-2 text-sm bg-brand-red text-white font-medium rounded-md hover:opacity-90 transition-opacity"
          >
            Save campaign
          </button>
        )}
        {saved && (
          <span className="px-4 py-2 text-sm text-emerald-700 border border-emerald-200 rounded-md bg-emerald-50">
            Saved ✓
          </span>
        )}
        {saveError && (
          <span className="text-sm text-red-600">{saveError}</span>
        )}
      </div>

      {/* ── Brief JSON (collapsed) ───────────────────────────────────────── */}
      <details className="border border-zinc-200 rounded-md overflow-hidden">
        <summary className="cursor-pointer px-4 py-2.5 text-sm font-medium text-zinc-600 bg-zinc-50 select-none hover:bg-zinc-100 transition-colors">
          Full brief JSON
        </summary>
        <pre className="p-4 text-xs text-zinc-700 overflow-auto max-h-64 bg-white leading-relaxed">
          {JSON.stringify(brief, null, 2)}
        </pre>
      </details>
    </div>
  );
}
