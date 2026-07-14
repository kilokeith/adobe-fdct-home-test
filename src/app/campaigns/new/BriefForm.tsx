"use client";
/**
 * New-campaign brief form.
 *
 * Two input paths converge on the same schema:
 *   1. Manual form — user fills fields directly.
 *   2. JSON/YAML upload — parsed and validated against CampaignBriefSchema;
 *      on success the fields populate so the user can adjust before submitting.
 *
 * WHY the shared schema: the form and the upload both parse through
 * `CampaignBriefSchema.safeParse()`. If the upload matches, the form shows
 * the values; if the form is submitted, it validates the same way. One schema
 * means one source of truth — the form can't drift from the CLI's contract.
 *
 * Locale suggestions: `suggestLocales(targetRegion, targetAudience)` is rule-
 * based and deterministic (no API call). Results auto-check the relevant boxes;
 * user can toggle any locale freely. English is always suggested.
 *
 * LocalStorage: draft saves on every state change (post-hydration). On mount the
 * draft is restored. Cleared on submit to avoid stale state on the next run.
 */
import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { parse as parseYaml } from "yaml";
import { CampaignBriefSchema, type CampaignBrief } from "../../../../core/schema/campaign.schema";
import { SUPPORTED_LOCALES, type Locale, suggestLocales } from "../../../../core/config/region-locale-map";
import { ASPECT_RATIOS, type Ratio } from "../../../../core/config/aspect-ratios";
import type { BrandGuidelines } from "../../../../core/schema/brand-guidelines.schema";
import { saveDraft, loadDraft, clearDraft, saveCampaignBrief } from "@/lib/brief-storage";
import { saveCampaignGuidelines } from "@/lib/guidelines-storage";

// ── Local shape for the products array before validation ──────────────────
type ProductDraft = { name: string; description: string; assetHint: string };

const BLANK_PRODUCT: ProductDraft = { name: "", description: "", assetHint: "" };

const LOCALE_LABELS: Record<Locale, string> = {
  en: "English",
  es: "Spanish",
  ja: "Japanese",
  fr: "French",
};

const RATIO_LABELS: Record<Ratio, string> = {
  "1:1": "Square (1:1)",
  "9:16": "Portrait / Stories (9:16)",
  "16:9": "Landscape / Feed (16:9)",
};

// ─────────────────────────────────────────────────────────────────────────────

export function BriefForm() {
  const router = useRouter();

  // ── Form state ──────────────────────────────────────────────────────────
  const [campaignName, setCampaignName] = useState("");
  const [products, setProducts] = useState<ProductDraft[]>([{ ...BLANK_PRODUCT }, { ...BLANK_PRODUCT }]);
  const [targetRegion, setTargetRegion] = useState("");
  const [targetAudience, setTargetAudience] = useState("");
  const [campaignMessage, setCampaignMessage] = useState("");
  const [locales, setLocales] = useState<Set<Locale>>(new Set(["en"]));
  const [aspectRatios, setAspectRatios] = useState<Set<Ratio>>(new Set(ASPECT_RATIOS));

  // ── UI state ─────────────────────────────────────────────────────────────
  const [submitErrors, setSubmitErrors] = useState<string[]>([]);
  const [submitting, setSubmitting] = useState(false);
  const [uploadError, setUploadError] = useState("");
  const [uploadFileName, setUploadFileName] = useState("");
  const [suggestedLocales, setSuggestedLocales] = useState<Locale[]>(["en"]);
  const [hydrated, setHydrated] = useState(false);

  const fileRef = useRef<HTMLInputElement>(null);

  // ── Hydrate from localStorage on mount ───────────────────────────────────
  useEffect(() => {
    const draft = loadDraft();
    if (draft) {
      if (draft.campaignName) setCampaignName(draft.campaignName);
      if (draft.products?.length) {
        setProducts(
          draft.products.map((p) => ({
            name: p.name,
            description: p.description,
            assetHint: p.assetHint ?? "",
          })),
        );
      }
      if (draft.targetRegion) setTargetRegion(draft.targetRegion);
      if (draft.targetAudience) setTargetAudience(draft.targetAudience);
      if (draft.campaignMessage) setCampaignMessage(draft.campaignMessage);
      if (draft.locales?.length) setLocales(new Set(draft.locales));
      if (draft.aspectRatios?.length) setAspectRatios(new Set(draft.aspectRatios));
    }
    setHydrated(true);
  }, []);

  // ── Persist draft on every change (after hydration to avoid clobbering) ──
  useEffect(() => {
    if (!hydrated) return;
    saveDraft({
      campaignName,
      products: products.map((p) => ({
        name: p.name,
        description: p.description,
        assetHint: p.assetHint || undefined,
      })),
      targetRegion,
      targetAudience,
      campaignMessage,
      locales: canonicalLocales(locales),
      aspectRatios: canonicalRatios(aspectRatios),
    });
  }, [hydrated, campaignName, products, targetRegion, targetAudience, campaignMessage, locales, aspectRatios]);

  // ── Locale suggestions when region/audience change ───────────────────────
  useEffect(() => {
    if (!targetRegion && !targetAudience) return;
    const suggested = suggestLocales(targetRegion, targetAudience);
    setSuggestedLocales(suggested);
    setLocales((prev) => new Set([...prev, ...suggested]));
  }, [targetRegion, targetAudience]);

  // ── Product helpers ───────────────────────────────────────────────────────
  const updateProduct = (i: number, field: keyof ProductDraft, value: string) =>
    setProducts((prev) => prev.map((p, j) => (j === i ? { ...p, [field]: value } : p)));

  const addProduct = () => setProducts((prev) => [...prev, { ...BLANK_PRODUCT }]);

  const removeProduct = (i: number) => {
    if (products.length <= 2) return;
    setProducts((prev) => prev.filter((_, j) => j !== i));
  };

  // ── Locale toggle ─────────────────────────────────────────────────────────
  const toggleLocale = (locale: Locale) =>
    setLocales((prev) => {
      const next = new Set(prev);
      if (next.has(locale)) next.delete(locale);
      else next.add(locale);
      if (next.size === 0) next.add("en"); // must keep at least one
      return next;
    });

  // ── Ratio toggle ──────────────────────────────────────────────────────────
  const toggleRatio = (ratio: Ratio) =>
    setAspectRatios((prev) => {
      const next = new Set(prev);
      if (next.has(ratio)) next.delete(ratio);
      else next.add(ratio);
      if (next.size === 0) next.add("16:9"); // must keep at least one
      return next;
    });

  // ── File upload ────────────────────────────────────────────────────────────
  const handleUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    setUploadError("");
    const file = e.target.files?.[0];
    if (!file) return;
    setUploadFileName(file.name);

    const text = await file.text();
    let parsed: unknown;
    try {
      if (file.name.endsWith(".json")) {
        parsed = JSON.parse(text);
      } else {
        parsed = parseYaml(text);
      }
    } catch (err) {
      setUploadError(`Parse error: ${err instanceof Error ? err.message : String(err)}`);
      return;
    }

    const result = CampaignBriefSchema.safeParse(parsed);
    if (!result.success) {
      setUploadError(result.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join(" · "));
      return;
    }

    const brief = result.data;
    setCampaignName(brief.campaignName);
    setProducts(
      brief.products.map((p) => ({
        name: p.name,
        description: p.description,
        assetHint: p.assetHint ?? "",
      })),
    );
    setTargetRegion(brief.targetRegion);
    setTargetAudience(brief.targetAudience);
    setCampaignMessage(brief.campaignMessage);
    setLocales(new Set(brief.locales));
    setAspectRatios(new Set(brief.aspectRatios));
  };

  // ── Build the brief object from current state ─────────────────────────────
  const buildBrief = () => ({
    campaignName,
    products: products.map((p) => ({
      name: p.name,
      description: p.description,
      ...(p.assetHint ? { assetHint: p.assetHint } : {}),
    })),
    targetRegion,
    targetAudience,
    campaignMessage,
    locales: canonicalLocales(locales),
    aspectRatios: canonicalRatios(aspectRatios),
  });

  // ── Submit: validate → POST → store → navigate ───────────────────────────
  // POST registers the job server-side (validates brand, loads render pack)
  // before navigating. If the server rejects, we surface the error here
  // instead of landing on a broken campaign page.
  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitErrors([]);

    const result = CampaignBriefSchema.safeParse(buildBrief());
    if (!result.success) {
      setSubmitErrors(result.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`));
      return;
    }

    const id = crypto.randomUUID();
    setSubmitting(true);
    let brand: BrandGuidelines | undefined;
    try {
      const res = await fetch("/api/campaigns", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ campaignId: id, brief: result.data }),
      });
      if (!res.ok) {
        const err = (await res.json().catch(() => ({}))) as { error?: string };
        setSubmitErrors([err.error ?? `Server error ${res.status}`]);
        return;
      }
      // Server resolved the campaign's brand-guidelines SNAPSHOT (deep-copied
      // from the global template at creation — see POST /api/campaigns) and
      // echoes it back here, since this is the only moment the client learns
      // what it is. Cache it now so CampaignView's guidelines editor has
      // something to show immediately, same as the brief.
      const data = (await res.json()) as { brand?: BrandGuidelines };
      brand = data.brand;
    } catch (err) {
      setSubmitErrors([err instanceof Error ? err.message : "Network error"]);
      return;
    } finally {
      setSubmitting(false);
    }

    saveCampaignBrief(id, result.data);
    if (brand) saveCampaignGuidelines(id, brand);
    clearDraft();
    router.push(`/campaigns/${id}`);
  };

  const variantCount = products.length * aspectRatios.size * locales.size;

  return (
    <form onSubmit={handleSubmit} className="flex flex-col gap-8 text-zinc-500">
      {/* ── Upload alternative ─────────────────────────────────────────── */}
      <section className="flex flex-col gap-3">
        <SectionLabel>Upload brief (JSON / YAML)</SectionLabel>
        <div className="flex items-center gap-3 flex-wrap">
          <input ref={fileRef} type="file" accept=".json,.yaml,.yml" className="hidden" onChange={handleUpload} />
          <button
            type="button"
            onClick={() => fileRef.current?.click()}
            className="px-4 py-2 text-sm text-zinc-500 border border-zinc-300 rounded-md hover:bg-zinc-50 transition-colors"
          >
            Choose file…
          </button>
          {uploadFileName && <span className="text-sm text-zinc-500">{uploadFileName} — populated below</span>}
          {!uploadFileName && <span className="text-sm text-zinc-500">or fill the form below</span>}
        </div>
        {uploadError && (
          <p className="text-sm text-red-600 bg-red-50 border border-red-200 rounded px-3 py-2">{uploadError}</p>
        )}
      </section>

      <hr className="border-zinc-200" />

      {/* ── Campaign name ─────────────────────────────────────────────── */}
      <Field label="Campaign name">
        <input
          type="text"
          required
          value={campaignName}
          onChange={(e) => setCampaignName(e.target.value)}
          className="field-input"
          placeholder="Q3 Refresh Launch"
        />
      </Field>

      {/* ── Products ──────────────────────────────────────────────────── */}
      <section className="flex flex-col gap-4">
        <div className="flex items-center justify-between">
          <SectionLabel>
            Products <span className="font-normal text-zinc-500">(min 2)</span>
          </SectionLabel>
          <button type="button" onClick={addProduct} className="text-sm text-brand-red hover:underline">
            + Add product
          </button>
        </div>

        {products.map((p, i) => (
          <div key={i} className="border border-zinc-200 rounded-lg p-4 flex flex-col gap-3">
            <div className="flex items-center justify-between">
              <span className="text-sm font-medium text-zinc-500">Product {i + 1}</span>
              {products.length > 2 && (
                <button
                  type="button"
                  onClick={() => removeProduct(i)}
                  className="text-xs text-zinc-500 hover:text-red-600 transition-colors hover:cursor-pointer"
                >
                  Remove
                </button>
              )}
            </div>

            <Field label="Name">
              <input
                type="text"
                required
                value={p.name}
                onChange={(e) => updateProduct(i, "name", e.target.value)}
                className="field-input"
                placeholder="AquaBurst Sparkling Water"
              />
            </Field>

            <Field label="Description (feeds the image prompt)">
              <textarea
                required
                rows={2}
                value={p.description}
                onChange={(e) => updateProduct(i, "description", e.target.value)}
                className="field-input"
                placeholder="A sleek teal can with subtle wave patterns and a bright citrus label…"
              />
            </Field>

            <Field label="Asset hint (optional — filename of an uploaded hero image to reuse)">
              <input
                type="text"
                value={p.assetHint}
                onChange={(e) => updateProduct(i, "assetHint", e.target.value)}
                className="field-input"
                placeholder="aquaburst-can.png"
              />
            </Field>
          </div>
        ))}
      </section>

      {/* ── Region & Audience ─────────────────────────────────────────── */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        <Field label="Target region / market">
          <input
            type="text"
            required
            value={targetRegion}
            onChange={(e) => setTargetRegion(e.target.value)}
            className="field-input"
            placeholder="USA / Global"
          />
        </Field>
        <Field label="Target audience">
          <input
            type="text"
            required
            value={targetAudience}
            onChange={(e) => setTargetAudience(e.target.value)}
            className="field-input"
            placeholder="Health-conscious adults 25–40"
          />
        </Field>
      </div>

      {/* ── Campaign message ──────────────────────────────────────────── */}
      <Field label="Campaign message (composited onto every post)">
        <textarea
          required
          rows={2}
          value={campaignMessage}
          onChange={(e) => setCampaignMessage(e.target.value)}
          className="field-input"
          placeholder="Refresh your every move."
        />
      </Field>

      {/* ── Locales ───────────────────────────────────────────────────── */}
      <section className="flex flex-col gap-2">
        <SectionLabel>Locales</SectionLabel>
        {suggestedLocales.length > 0 && targetRegion && (
          <p className="text-xs text-zinc-500">
            ★ Suggested for &quot;{targetRegion}&quot;: {suggestedLocales.map((l) => LOCALE_LABELS[l]).join(", ")}
          </p>
        )}
        <div className="flex flex-wrap gap-4">
          {SUPPORTED_LOCALES.map((locale) => {
            const isSuggested = suggestedLocales.includes(locale);
            return (
              <label key={locale} className="flex items-center gap-2 text-sm cursor-pointer">
                <input
                  type="checkbox"
                  checked={locales.has(locale)}
                  onChange={() => toggleLocale(locale)}
                  className="w-4 h-4 accent-brand-red"
                />
                <span className={isSuggested ? "font-medium text-zinc-500" : "text-zinc-500"}>
                  {LOCALE_LABELS[locale]}
                  {isSuggested && <span className="ml-1 text-xs text-zinc-500">★</span>}
                </span>
              </label>
            );
          })}
        </div>
      </section>

      {/* ── Aspect ratios ─────────────────────────────────────────────── */}
      <section className="flex flex-col gap-2">
        <SectionLabel>Aspect ratios</SectionLabel>
        <div className="flex flex-wrap gap-4">
          {ASPECT_RATIOS.map((ratio) => (
            <label key={ratio} className="flex items-center gap-2 text-sm cursor-pointer text-zinc-500">
              <input
                type="checkbox"
                checked={aspectRatios.has(ratio)}
                onChange={() => toggleRatio(ratio)}
                className="w-4 h-4 accent-brand-red"
              />
              {RATIO_LABELS[ratio]}
            </label>
          ))}
        </div>
      </section>

      {/* ── Validation errors ─────────────────────────────────────────── */}
      {submitErrors.length > 0 && (
        <div className="bg-red-50 border border-red-200 rounded-md p-3">
          <p className="text-sm font-medium text-red-700 mb-1">Fix before continuing:</p>
          <ul className="text-sm text-red-600 list-disc list-inside space-y-0.5">
            {submitErrors.map((err, i) => (
              <li key={i}>{err}</li>
            ))}
          </ul>
        </div>
      )}

      {/* ── Submit ────────────────────────────────────────────────────── */}
      <div className="flex items-center gap-4 flex-wrap">
        <button
          type="submit"
          disabled={submitting}
          className="px-6 py-2.5 bg-brand-red text-white font-medium rounded-md hover:opacity-90 transition-opacity disabled:opacity-50 disabled:cursor-not-allowed"
        >
          {submitting ? "Starting…" : "Generate campaign →"}
        </button>
        <span className="text-xs text-zinc-500">
          {products.length} products × {aspectRatios.size} ratios × {locales.size} locales ={" "}
          <strong className="text-zinc-600">{variantCount} variants</strong>
        </span>
      </div>

      {/* ── Live brief JSON preview ───────────────────────────────────── */}
      <details className="border border-zinc-200 rounded-md overflow-hidden">
        <summary className="cursor-pointer px-4 py-2.5 text-sm font-medium text-zinc-600 bg-zinc-50 select-none hover:bg-zinc-100 transition-colors">
          Brief JSON preview
        </summary>
        <pre className="p-4 text-xs text-zinc-700 overflow-auto max-h-64 bg-white leading-relaxed">
          {JSON.stringify(buildBrief(), null, 2)}
        </pre>
      </details>
    </form>
  );
}

// ── Small helpers ─────────────────────────────────────────────────────────────

/** Canonical locale order — matches SUPPORTED_LOCALES definition order. */
function canonicalLocales(s: Set<Locale>): Locale[] {
  return SUPPORTED_LOCALES.filter((l) => s.has(l));
}

/** Canonical ratio order — matches ASPECT_RATIOS definition order. */
function canonicalRatios(s: Set<Ratio>): Ratio[] {
  return ASPECT_RATIOS.filter((r) => s.has(r));
}

function SectionLabel({ children }: { children: React.ReactNode }) {
  return <h2 className="text-sm font-semibold uppercase tracking-wide text-zinc-500">{children}</h2>;
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-1">
      <label className="text-sm font-medium text-zinc-700">{label}</label>
      {children}
    </div>
  );
}
