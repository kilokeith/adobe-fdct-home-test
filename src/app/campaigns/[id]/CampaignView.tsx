"use client";
/**
 * Campaign results view — Phase 6.
 *
 * Three panels:
 *   1. Live tile grid — streams per-asset status via SSE, shows composited
 *      images as they complete, with a QA badge per tile.
 *   2. Insights dashboard — five real-data metric tiles once the run is done,
 *      plus a manual-baseline slider that recomputes time-saved live.
 *   3. Compliance breakdown — per-hero palette check results and per-copy
 *      prohibited-word scan results.
 *
 * COMPLIANCE DESIGN NOTE: we check the model's UNCONTROLLED output (the raw
 * hero image, via Sharp dominant-color analysis). We do NOT re-check our own
 * compositor output — logo presence, scrim, and text layout are
 * guaranteed-by-construction by the render-pack gate that fires before any
 * Bedrock call. Checking our own deterministic output would be theater.
 *
 * SLIDER NOTE: manualMinutesPerVariant is a STATED ASSUMPTION, not measured
 * data. The slider makes that visible and adjustable so the ROI claim is
 * defensible — "change this baseline and see what the math produces."
 */
import { useEffect, useState } from "react";
import Link from "next/link";
import { loadCampaignBrief } from "@/lib/brief-storage";
import { loadCampaignGuidelines, saveCampaignGuidelines } from "@/lib/guidelines-storage";
import { BrandGuidelinesForm } from "@/components/BrandGuidelinesForm";
import type { CampaignBrief } from "../../../../core/schema/campaign.schema";
import type { BrandGuidelines } from "../../../../core/schema/brand-guidelines.schema";
import { useCampaignStream, type AssetEvent, type RunResult } from "./useCampaignStream";

// ── Shared button styles ────────────────────────────────────────────────────
//
// Native <button>/<a> elements default to `cursor: default`, not a pointing
// hand — every interactive element here sets `cursor-pointer` explicitly.
// Secondary buttons use a solid, always-readable text color (not the
// `disabled:opacity-50` pattern, which halves contrast on a small 12px
// label) — the loading/disabled state is instead conveyed by the spinner
// + a still-legible `zinc-400` label, not by dimming otherwise-black text.
const BTN_SECONDARY =
  "inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-zinc-700 border border-zinc-300 rounded-md cursor-pointer hover:bg-zinc-100 hover:border-zinc-400 transition-colors disabled:cursor-not-allowed disabled:hover:bg-transparent disabled:hover:border-zinc-300";
// Same visual language as BTN_SECONDARY, sized for the bottom action bar
// (vs. the compact per-row Regenerate buttons that use BTN_SECONDARY directly).
const BTN_SECONDARY_LG =
  "inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-zinc-700 border border-zinc-300 rounded-md cursor-pointer hover:bg-zinc-100 hover:border-zinc-400 transition-colors";
const BTN_PRIMARY =
  "inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-white bg-brand-red rounded-md cursor-pointer hover:opacity-90 transition-opacity disabled:cursor-not-allowed disabled:opacity-60";

/** Small inline spinner for in-flight async actions (Regenerate, Download). */
function Spinner() {
  return (
    <svg className="animate-spin h-3 w-3" viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
      <path className="opacity-90" fill="currentColor" d="M4 12a8 8 0 018-8v4a4 4 0 00-4 4H4z" />
    </svg>
  );
}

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

// ── Event key helpers (mirror useCampaignStream) ─────────────────────────────

function tileKey(product: string, ratio: string, locale: string) {
  return `${product}/${ratio}/${locale}/tile`;
}
function copyKey(product: string, locale: string) {
  return `${product}/${locale}/copy`;
}
function heroKey(product: string) {
  return `${product}/hero`;
}

// ── QA badge ─────────────────────────────────────────────────────────────────

function QaBadge({ qaPass }: { qaPass: boolean | undefined }) {
  if (qaPass === undefined) return null;
  if (qaPass)
    return (
      <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-medium bg-emerald-50 text-emerald-700 border border-emerald-200">
        ✓ on-brand
      </span>
    );
  return (
    <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-medium bg-amber-50 text-amber-700 border border-amber-200">
      ⚑ flagged
    </span>
  );
}

// ── Status dot ───────────────────────────────────────────────────────────────

function StatusDot({ status }: { status: AssetEvent["status"] | undefined }) {
  if (!status || status === "queued") return <span className="w-2 h-2 rounded-full bg-zinc-300 inline-block" />;
  if (status === "running") return <span className="w-2 h-2 rounded-full bg-amber-400 inline-block animate-pulse" />;
  if (status === "done") return <span className="w-2 h-2 rounded-full bg-emerald-500 inline-block" />;
  return <span className="w-2 h-2 rounded-full bg-red-500 inline-block" />;
}

// ── Tile card ─────────────────────────────────────────────────────────────────

function TileCard({ event, ratio }: { event: AssetEvent | undefined; ratio: string }) {
  const status = event?.status;
  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex items-center justify-between gap-1">
        <div className="flex items-center gap-1.5">
          <StatusDot status={status} />
          <span className="text-xs text-zinc-500">{RATIO_LABELS[ratio] ?? ratio}</span>
        </div>
        {event && <QaBadge qaPass={event.qaPass} />}
      </div>
      <div className="border border-zinc-200 rounded-md overflow-hidden bg-zinc-50 aspect-video flex items-center justify-center">
        {event?.url ?
          // eslint-disable-next-line @next/next/no-img-element
          <img src={event.url} alt={`${ratio} tile`} className="w-full h-full object-contain" />
        : status === "running" ?
          <span className="text-xs text-zinc-400 animate-pulse">Generating…</span>
        : status === "error" ?
          <span className="text-xs text-red-500 px-2 text-center">{event?.error ?? "Failed"}</span>
        : <span className="text-xs text-zinc-300">Queued</span>}
      </div>
      {event?.error && status === "done" && <p className="text-[10px] text-amber-600 leading-tight">{event.error}</p>}
    </div>
  );
}

// ── Metric tile ───────────────────────────────────────────────────────────────

function MetricTile({
  label,
  value,
  sub,
  highlight,
}: {
  label: string;
  value: string;
  sub?: string;
  highlight?: boolean;
}) {
  return (
    <div
      className={`rounded-lg border p-4 flex flex-col gap-1 ${
        highlight ? "border-brand-red/30 bg-red-50" : "border-zinc-200 bg-white"
      }`}
    >
      <span className="text-xs text-zinc-400 uppercase tracking-wide">{label}</span>
      <span className={`text-2xl font-semibold ${highlight ? "text-brand-red" : "text-zinc-800"}`}>{value}</span>
      {sub && <span className="text-xs text-zinc-400">{sub}</span>}
    </div>
  );
}

// ── Live recompute from slider ────────────────────────────────────────────────

function recompute(runResult: RunResult, manualMin: number): { timeSaved: number; reductionPct: number } {
  const manual = runResult.stats.variantsProduced * manualMin;
  const saved = manual - runResult.stats.pipelineMinutes;
  const pct = manual > 0 ? (saved / manual) * 100 : 0;
  return { timeSaved: +saved.toFixed(1), reductionPct: +pct.toFixed(1) };
}

// ── Insights dashboard ────────────────────────────────────────────────────────

function InsightsDashboard({ runResult }: { runResult: RunResult }) {
  const defaultManual = Math.round(
    runResult.stats.variantsProduced > 0 ?
      (runResult.stats.timeSavedMinutes + runResult.stats.pipelineMinutes) / runResult.stats.variantsProduced
    : 30,
  );
  const [manualMin, setManualMin] = useState(defaultManual);
  const { timeSaved, reductionPct } = recompute(runResult, manualMin);
  const { stats } = runResult;

  return (
    <section className="flex flex-col gap-4">
      <div className="flex items-center justify-between gap-4 flex-wrap">
        <h2 className="text-xs font-semibold uppercase tracking-wide text-zinc-400">
          Insights — generation efficiency
        </h2>
        <p className="text-xs text-zinc-400 italic">Real run data only — no fabricated ad-performance metrics</p>
      </div>

      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3">
        <MetricTile
          label="Variants produced"
          value={String(stats.variantsProduced)}
          sub={`${stats.heroImagesGenerated} generated · ${stats.heroImagesReused} reused`}
        />
        <MetricTile
          label="Time saved"
          value={`${timeSaved} min`}
          sub={`${reductionPct}% vs. manual baseline`}
          highlight
        />
        <MetricTile
          label="Cost / variant"
          value={`$${stats.costPerVariantUsd.toFixed(4)}`}
          sub={`$${stats.totalCostUsd.toFixed(4)} total · ${stats.apiCalls} API calls`}
        />
        <MetricTile label="Brand compliance" value={`${stats.brandCompliancePassRate}%`} sub="hero palette + copy QA" />
        <MetricTile
          label="Hero latency"
          value={`${(stats.heroLatencyP50Ms / 1000).toFixed(1)}s p50`}
          sub={`${(stats.heroLatencyP95Ms / 1000).toFixed(1)}s p95`}
        />
      </div>

      {/* Manual-baseline slider */}
      <div className="border border-zinc-200 rounded-lg p-4 bg-white flex flex-col gap-3">
        <div className="flex items-start justify-between gap-4 flex-wrap">
          <div>
            <p className="text-sm font-medium text-zinc-700">
              Manual baseline: <span className="text-brand-red font-semibold">{manualMin} min/variant</span>
            </p>
            <p className="text-xs text-zinc-400 mt-0.5">
              Stated assumption — not measured. Adjust to see how the ROI math changes.
            </p>
          </div>
          <div className="text-right">
            <p className="text-sm font-semibold text-zinc-800">{timeSaved} min saved</p>
            <p className="text-xs text-zinc-400">{reductionPct}% reduction</p>
          </div>
        </div>
        <input
          type="range"
          min={5}
          max={120}
          step={5}
          value={manualMin}
          onChange={(e) => setManualMin(Number(e.target.value))}
          className="w-full accent-brand-red"
        />
        <div className="flex justify-between text-xs text-zinc-400">
          <span>5 min (fast team)</span>
          <span className="text-zinc-300">← drag to recompute →</span>
          <span>120 min (slow team)</span>
        </div>
        <p className="text-xs text-zinc-300">
          AI generation: {stats.pipelineMinutes.toFixed(2)} min wall-clock · formula: {stats.variantsProduced} variants
          × {manualMin} min − {stats.pipelineMinutes.toFixed(2)} min AI = {timeSaved} min
        </p>
      </div>
    </section>
  );
}

// ── Compliance breakdown ──────────────────────────────────────────────────────

function ComplianceBreakdown({ runResult }: { runResult: RunResult }) {
  const anyHeroFlag = runResult.heroes.some((h) => h.qaFlag && !h.qaFlag.onBrand);
  const anyCopyFlag = runResult.copies.some((c) => c.qaFlag?.found);

  return (
    <section className="flex flex-col gap-3">
      <h2 className="text-xs font-semibold uppercase tracking-wide text-zinc-400">Brand compliance breakdown</h2>
      <div className="text-xs text-zinc-400 leading-relaxed border-l-2 border-zinc-200 pl-3">
        We check the model&apos;s <em>uncontrolled</em> output — the raw hero image (palette drift) and the generated
        copy (prohibited words). Logo, scrim, and text layout are guaranteed-by-construction by the render-pack gate and
        are not re-checked here.
      </div>

      {/* Hero palette checks */}
      <div className="border border-zinc-200 rounded-lg overflow-hidden">
        <div className="px-4 py-2.5 bg-zinc-50 border-b border-zinc-200 flex items-center justify-between">
          <span className="text-xs font-semibold text-zinc-600">Hero palette (dominant color vs. brand)</span>
          {!anyHeroFlag && <span className="text-xs text-emerald-600 font-medium">All passed ✓</span>}
        </div>
        <div className="divide-y divide-zinc-100">
          {runResult.heroes.map((h) => {
            const flag = h.qaFlag;
            if (!flag) return null;
            const colorSwatch = flag ? `rgb(${flag.dominant.r},${flag.dominant.g},${flag.dominant.b})` : null;
            return (
              <div key={h.product} className="px-4 py-3 flex items-center gap-3 flex-wrap">
                <div className="flex items-center gap-2 min-w-0 flex-1">
                  {colorSwatch && (
                    <span
                      className="w-5 h-5 rounded border border-zinc-200 flex-shrink-0"
                      style={{ background: colorSwatch }}
                      title={`Dominant: ${colorSwatch}`}
                    />
                  )}
                  <span className="text-sm font-medium text-zinc-700 truncate">{h.product}</span>
                </div>
                {flag.onBrand ?
                  <span className="text-xs text-emerald-600 font-medium whitespace-nowrap">
                    ✓ on-brand (distance {flag.closestDistance} ≤ {flag.threshold})
                  </span>
                : <span className="text-xs text-amber-700 font-medium whitespace-nowrap">
                    ⚑ drift {flag.closestDistance} &gt; tolerance {flag.threshold}
                  </span>
                }
              </div>
            );
          })}
        </div>
      </div>

      {/* Copy prohibited-word checks */}
      <div className="border border-zinc-200 rounded-lg overflow-hidden">
        <div className="px-4 py-2.5 bg-zinc-50 border-b border-zinc-200 flex items-center justify-between">
          <span className="text-xs font-semibold text-zinc-600">Copy — prohibited words</span>
          {!anyCopyFlag && <span className="text-xs text-emerald-600 font-medium">All clear ✓</span>}
        </div>
        <div className="divide-y divide-zinc-100">
          {runResult.copies.map((c) => (
            <div key={`${c.product}/${c.locale}`} className="px-4 py-3 flex flex-col gap-1">
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <span className="text-sm font-medium text-zinc-700">
                  {c.product} — {LOCALE_LABELS[c.locale] ?? c.locale}
                </span>
                {c.qaFlag?.found ?
                  <span className="text-xs text-red-600 font-medium">✕ found: {c.qaFlag.matches.join(", ")}</span>
                : <span className="text-xs text-emerald-600 font-medium">✓ clear</span>}
              </div>
              {c.headline && (
                <p className="text-xs text-zinc-400 italic">
                  &quot;{c.headline}&quot; / &quot;{c.cta}&quot;
                </p>
              )}
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}

// ── Main component ────────────────────────────────────────────────────────────

export function CampaignView({ id }: { id: string }) {
  // localStorage brief (set when BriefForm navigates to this page).
  const [localBrief, setLocalBrief] = useState<CampaignBrief | null>(null);
  // localStorage guidelines snapshot — same working-state pattern as the
  // brief: cached the moment the campaign is created (see BriefForm), then
  // possibly re-cached here after an in-place edit (see handleGuidelinesSave).
  const [localGuidelines, setLocalGuidelines] = useState<BrandGuidelines | null>(null);
  // `brief`/`brand` from the S3 manifest load-back (used when localStorage is
  // empty — different device, cleared storage, server restart).
  const {
    events: streamEvents,
    runResult,
    brief: s3Brief,
    brand: s3Brand,
    error: streamError,
  } = useCampaignStream(id, true);
  const brief = localBrief ?? s3Brief;
  const brand = localGuidelines ?? s3Brand;
  const [localOverrides, setLocalOverrides] = useState<Record<string, AssetEvent>>({});
  const [regenState, setRegenState] = useState<Record<string, "loading" | "error">>({});
  const [saved, setSaved] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);

  const events: Record<string, AssetEvent> = { ...streamEvents, ...localOverrides };
  const stats = runResult?.stats ?? null;

  useEffect(() => {
    setLocalBrief(loadCampaignBrief(id));
    setLocalGuidelines(loadCampaignGuidelines(id));
  }, [id]);

  // ── Campaign guidelines edit ───────────────────────────────────────────────
  // PATCHes the in-memory job (so a subsequent Regenerate reflects the edit
  // — see that route's doc-comment) and re-caches locally. Never touches S3
  // directly; the campaign's Save action is what persists the CURRENT
  // snapshot (whatever this has last left it as) to S3.
  const handleGuidelinesSave = async (nextBrand: BrandGuidelines) => {
    const res = await fetch(`/api/campaigns/${id}/guidelines`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(nextBrand),
    });
    if (!res.ok) {
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      return { error: data.error ?? `Save failed (${res.status})` };
    }
    setLocalGuidelines(nextBrand);
    saveCampaignGuidelines(id, nextBrand);
  };

  const tileCount = brief ? brief.products.length * brief.aspectRatios.length * brief.locales.length : 0;
  const doneCount = Object.values(events).filter((e) => e.assetType === "tile" && e.status === "done").length;
  const errorCount = Object.values(events).filter((e) => e.assetType === "tile" && e.status === "error").length;
  const isRunning = !runResult && !streamError;

  // ── Regenerate ────────────────────────────────────────────────────────────
  const regenerate = async (kind: "hero" | "copy", product: string, locale?: string) => {
    const key = kind === "hero" ? `regen-hero-${product}` : `regen-copy-${product}-${locale}`;
    setRegenState((prev) => ({ ...prev, [key]: "loading" }));
    try {
      const res = await fetch(`/api/campaigns/${id}/regenerate`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ kind, product, locale }),
      });
      const data = (await res.json()) as {
        tiles?: Array<{
          product: string;
          ratio: string;
          locale: string;
          status: "done" | "error";
          url?: string;
          error?: string;
        }>;
      };
      if (!res.ok || !data.tiles) {
        setRegenState((prev) => ({ ...prev, [key]: "error" }));
        return;
      }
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

  // ── Save ──────────────────────────────────────────────────────────────────
  const handleSave = async () => {
    const res = await fetch(`/api/campaigns/${id}/save`, { method: "POST" });
    if (res.ok) setSaved(true);
    else {
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      setSaveError(data.error ?? "Save failed");
    }
  };

  if (!brief) {
    return (
      <div className="text-center py-24 text-zinc-400">
        <p className="text-lg">Campaign brief not found.</p>
        <Link href="/campaigns/new" className="mt-4 inline-block text-sm text-brand-red hover:underline cursor-pointer">
          Create a new campaign
        </Link>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-6">
      {/* ── Back nav — kept prominent and above the fold; the page can run
          to many screens of tiles, so a link buried at the bottom is easy
          to never see. ─────────────────────────────────────────────── */}
      <Link
        href="/campaigns"
        className="inline-flex items-center gap-1.5 text-sm font-medium text-zinc-700 hover:text-zinc-950 cursor-pointer w-fit"
      >
        <span aria-hidden="true">←</span> All campaigns
      </Link>

      <div className="flex flex-col gap-10">
        {/* ── Header ─────────────────────────────────────────────────────── */}
        <div className="flex items-start justify-between gap-4 flex-wrap">
          <div>
            <h1 className="text-2xl font-semibold tracking-tight text-zinc-900">{brief.campaignName}</h1>
            <p className="mt-1 text-sm text-zinc-500">
              {brief.products.length} products · {brief.locales.map((l) => LOCALE_LABELS[l] ?? l).join(", ")} ·{" "}
              {brief.aspectRatios.join(", ")} · {tileCount} tiles
            </p>
          </div>
          {isRunning ?
            <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-medium bg-amber-50 text-amber-700 border border-amber-200">
              <span className="w-1.5 h-1.5 rounded-full bg-amber-400 animate-pulse" />
              Running — {doneCount}/{tileCount} tiles
            </span>
          : stats ?
            <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-medium bg-emerald-50 text-emerald-700 border border-emerald-200">
              <span className="w-1.5 h-1.5 rounded-full bg-emerald-500" />
              Done — {tileCount - errorCount}/{tileCount} tiles · {stats.brandCompliancePassRate}% compliant
            </span>
          : streamError ?
            <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-medium bg-red-50 text-red-700 border border-red-200">
              Error
            </span>
          : null}
        </div>

        {streamError && (
          <div className="bg-red-50 border border-red-200 rounded-md px-4 py-3 text-sm text-red-700">
            Stream error: {streamError}
          </div>
        )}

        {/* ── Insights dashboard (shown once run completes) ────────────── */}
        {runResult && <InsightsDashboard runResult={runResult} />}

        {/* ── Results grid ────────────────────────────────────────────────── */}
        <section className="flex flex-col gap-8">
          <h2 className="text-xs font-semibold uppercase tracking-wide text-zinc-400 -mb-4">Generated assets</h2>
          {brief.products.map((product) => {
            const heroEvent = events[heroKey(product.name)];
            const heroRegenKey = `regen-hero-${product.name}`;
            return (
              <div key={product.name} className="flex flex-col gap-4">
                {/* Product header */}
                <div className="flex items-center justify-between gap-4">
                  <div className="flex items-center gap-2">
                    <StatusDot status={heroEvent?.status} />
                    <div>
                      <span className="text-sm font-semibold text-zinc-800">{product.name}</span>
                      <span className="ml-2 text-xs text-zinc-400">hero</span>
                      {heroEvent?.error && <span className="ml-2 text-xs text-amber-600">{heroEvent.error}</span>}
                    </div>
                  </div>
                  {stats && (
                    <div className="flex items-center gap-2">
                      <button
                        onClick={() => regenerate("hero", product.name)}
                        disabled={regenState[heroRegenKey] === "loading"}
                        className={BTN_SECONDARY}
                      >
                        {regenState[heroRegenKey] === "loading" ?
                          <>
                            <Spinner />
                            <span className="text-zinc-400">Regenerating…</span>
                          </>
                        : "↺ Regenerate hero"}
                      </button>
                      {regenState[heroRegenKey] === "error" && (
                        <span className="text-xs text-red-600">Regenerate failed — try again</span>
                      )}
                    </div>
                  )}
                </div>

                {/* Per-locale rows */}
                {brief.locales.map((locale) => {
                  const copyEvent = events[copyKey(product.name, locale)];
                  const copyRegenKey = `regen-copy-${product.name}-${locale}`;
                  return (
                    <div key={locale} className="border border-zinc-100 rounded-lg p-4 flex flex-col gap-3">
                      <div className="flex items-center justify-between flex-wrap gap-2">
                        <div className="flex items-center gap-2">
                          <StatusDot status={copyEvent?.status} />
                          <span className="text-xs font-semibold text-zinc-700">{LOCALE_LABELS[locale] ?? locale}</span>
                          <span className="text-xs text-zinc-400">(copy)</span>
                          {copyEvent?.error && <span className="text-xs text-red-500">{copyEvent.error}</span>}
                        </div>
                        {stats && (
                          <div className="flex items-center gap-2">
                            <button
                              onClick={() => regenerate("copy", product.name, locale)}
                              disabled={regenState[copyRegenKey] === "loading"}
                              className={BTN_SECONDARY}
                            >
                              {regenState[copyRegenKey] === "loading" ?
                                <>
                                  <Spinner />
                                  <span className="text-zinc-400">Regenerating…</span>
                                </>
                              : "↺ Regenerate copy"}
                            </button>
                            {regenState[copyRegenKey] === "error" && (
                              <span className="text-xs text-red-600">Regenerate failed — try again</span>
                            )}
                          </div>
                        )}
                      </div>

                      {/* Show generated copy text when available */}
                      {runResult &&
                        (() => {
                          const copyQa = runResult.copies.find(
                            (c) => c.product === product.name && c.locale === locale,
                          );
                          return copyQa?.headline ?
                              <p className="text-xs text-zinc-500 italic border-l-2 border-zinc-200 pl-2">
                                &quot;{copyQa.headline}&quot; / &quot;{copyQa.cta}&quot;
                              </p>
                            : null;
                        })()}

                      {/* Three ratio tiles */}
                      <div className="grid grid-cols-3 gap-3">
                        {brief.aspectRatios.map((ratio) => (
                          <TileCard key={ratio} ratio={ratio} event={events[tileKey(product.name, ratio, locale)]} />
                        ))}
                      </div>
                    </div>
                  );
                })}
              </div>
            );
          })}
        </section>

        {/* ── Compliance breakdown (shown once run completes) ──────────── */}
        {runResult && <ComplianceBreakdown runResult={runResult} />}

        {/* ── Actions ──────────────────────────────────────────────────── */}
        <div className="flex items-center gap-3 flex-wrap">
          {stats && (
            <a href={`/api/campaigns/${id}/download`} download={`${id}.zip`} className={BTN_SECONDARY_LG}>
              ⬇ Download all (.zip)
            </a>
          )}
          {stats && !saved && (
            <button onClick={handleSave} className={BTN_PRIMARY}>
              Save campaign
            </button>
          )}
          {saved && (
            <span className="inline-flex items-center px-4 py-2 text-sm font-medium text-emerald-700 border border-emerald-200 rounded-md bg-emerald-50">
              Saved ✓
            </span>
          )}
          {saveError && <span className="text-sm text-red-600">{saveError}</span>}
        </div>

        {/* ── Brief JSON ───────────────────────────────────────────────── */}
        <details className="border border-zinc-200 rounded-md overflow-hidden">
          <summary className="cursor-pointer px-4 py-2.5 text-sm font-medium text-zinc-600 bg-zinc-50 select-none hover:bg-zinc-100 transition-colors">
            Full brief JSON
          </summary>
          <pre className="p-4 text-xs text-zinc-700 overflow-auto max-h-64 bg-white leading-relaxed">
            {JSON.stringify(brief, null, 2)}
          </pre>
        </details>

        {/* ── Campaign brand guidelines ────────────────────────────────── */}
        {/* This campaign's own SNAPSHOT — deep-copied from the global default
          at creation (see POST /api/campaigns), editable here without ever
          touching the global template. Absent when neither localStorage nor
          a saved guidelines.json has one (e.g. a cold-loaded campaign saved
          before this feature existed) — nothing to edit in that case. */}
        {brand && (
          <details className="border border-zinc-200 rounded-md overflow-hidden">
            <summary className="cursor-pointer px-4 py-2.5 text-sm font-medium text-zinc-600 bg-zinc-50 select-none hover:bg-zinc-100 transition-colors">
              Campaign brand guidelines
            </summary>
            <div className="p-4 bg-white flex flex-col gap-3">
              <p className="text-xs text-zinc-400">
                This campaign&apos;s own snapshot — editing here only affects <strong>this</strong> campaign, never the{" "}
                <Link href="/brand" className="text-brand-red hover:underline cursor-pointer">
                  global default
                </Link>
                . Applying changes updates what Regenerate produces; the edit reaches S3 only when you Save this
                campaign.
              </p>
              <BrandGuidelinesForm
                initial={brand}
                submitLabel="Apply to this campaign"
                submittingLabel="Applying…"
                successMessage="Applied — Regenerate will use these guidelines."
                onSubmit={handleGuidelinesSave}
              />
            </div>
          </details>
        )}
      </div>
    </div>
  );
}
