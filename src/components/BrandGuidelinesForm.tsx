"use client";
/**
 * Shared brand-guidelines editor — used by BOTH the global template page
 * (`/brand`) and a campaign's guidelines snapshot section (`CampaignView`).
 * Same pattern as `BriefForm`: structured fields OR a raw-JSON alternative,
 * both funnelled through `BrandGuidelinesSchema.safeParse` before the
 * caller's `onSubmit` ever sees a value — one schema, so neither editor can
 * drift from what the pipeline actually accepts.
 *
 * SCOPE BOUNDARY: `logo.path` is shown but NOT editable here. Registering a
 * new logo FILE is out of scope for this pass (see AGENTS.md) — only the
 * logo's PLACEMENT (`minWidthPx`, `safeZonePct`) is. Editing the path here
 * would let the editor silently point at a file the render pack can't open.
 *
 * WHY the caller owns `onSubmit`: global and per-campaign saves differ in
 * every way except the schema — different endpoint, and global requires a
 * confirm step because it affects every future campaign while a campaign
 * edit affects only itself. This component only owns editing + validation;
 * the caller decides what "save" means.
 */
import { useState } from "react";
import { BrandGuidelinesSchema, type BrandGuidelines } from "../../core/schema/brand-guidelines.schema";

type Draft = {
  primary: string;
  secondary: string;
  accent: string;
  overlayText: string;
  tolerance: string;
  logoPath: string;
  logoMinWidthPx: string;
  logoSafeZonePct: string;
  voiceTone: string;
  voiceAvoid: string; // newline-separated for the textarea
  prohibitedWords: string; // newline-separated for the textarea
};

const splitLines = (s: string): string[] =>
  s
    .split("\n")
    .map((x) => x.trim())
    .filter(Boolean);

function toDraft(b: BrandGuidelines): Draft {
  return {
    primary: b.colors.primary,
    secondary: b.colors.secondary,
    accent: b.colors.accent,
    overlayText: b.colors.overlayText,
    tolerance: String(b.colors.tolerance),
    logoPath: b.logo.path,
    logoMinWidthPx: String(b.logo.minWidthPx),
    logoSafeZonePct: String(b.logo.safeZonePct),
    voiceTone: b.voice.tone,
    voiceAvoid: b.voice.avoid.join("\n"),
    prohibitedWords: b.prohibitedWords.join("\n"),
  };
}

/** Untyped candidate object — deliberately NOT typed as BrandGuidelines,
 *  since e.g. `tolerance: Number("")` is NaN and must fail validation, not
 *  be smuggled through with a cast. safeParse is the only gate. */
function fromDraft(d: Draft): unknown {
  return {
    colors: {
      primary: d.primary.trim(),
      secondary: d.secondary.trim(),
      accent: d.accent.trim(),
      overlayText: d.overlayText.trim(),
      tolerance: Number(d.tolerance),
    },
    logo: {
      path: d.logoPath.trim(),
      minWidthPx: Number(d.logoMinWidthPx),
      safeZonePct: Number(d.logoSafeZonePct),
    },
    voice: {
      tone: d.voiceTone.trim(),
      avoid: splitLines(d.voiceAvoid),
    },
    prohibitedWords: splitLines(d.prohibitedWords),
  };
}

function ColorField({ label, value, onChange }: { label: string; value: string; onChange: (v: string) => void }) {
  const isValidHex = /^#[0-9a-fA-F]{6}$/.test(value);
  return (
    <label className="flex flex-col gap-1">
      <span className="text-xs font-medium text-zinc-600">{label}</span>
      <div className="flex items-center gap-2">
        <span
          className="w-8 h-8 rounded border border-zinc-300 shrink-0"
          style={{ background: isValidHex ? value : "transparent" }}
          aria-hidden="true"
        />
        <input
          type="text"
          value={value}
          onChange={(e) => onChange(e.target.value)}
          placeholder="#RRGGBB"
          className="field-input font-mono"
        />
      </div>
    </label>
  );
}

export interface BrandGuidelinesFormProps {
  initial: BrandGuidelines;
  /** Return `{ error }` to surface a failure inline; return nothing (or no
   *  `error`) on success. */
  onSubmit: (brand: BrandGuidelines) => Promise<{ error?: string } | void>;
  submitLabel: string;
  submittingLabel: string;
  successMessage: string;
  /** Extra confirmation copy/step rendered above the submit button —
   *  used by the global editor ("this affects all future campaigns"). */
  confirmBanner?: React.ReactNode;
}

export function BrandGuidelinesForm({
  initial,
  onSubmit,
  submitLabel,
  submittingLabel,
  successMessage,
  confirmBanner,
}: BrandGuidelinesFormProps) {
  const [mode, setMode] = useState<"fields" | "json">("fields");
  const [draft, setDraft] = useState<Draft>(() => toDraft(initial));
  const [jsonText, setJsonText] = useState(() => JSON.stringify(initial, null, 2));
  const [errors, setErrors] = useState<string[]>([]);
  const [submitting, setSubmitting] = useState(false);
  const [success, setSuccess] = useState(false);

  const field = (k: keyof Draft) => (v: string) => {
    setDraft((prev) => ({ ...prev, [k]: v }));
    setSuccess(false);
  };

  const switchMode = (next: "fields" | "json") => {
    if (next === mode) return;
    setErrors([]);
    setSuccess(false);
    if (next === "json") {
      setJsonText(JSON.stringify(fromDraft(draft), null, 2));
    } else {
      let parsed: unknown;
      try {
        parsed = JSON.parse(jsonText);
      } catch (err) {
        setErrors([
          `Fix the JSON before switching back to fields: ${err instanceof Error ? err.message : String(err)}`,
        ]);
        return;
      }
      const result = BrandGuidelinesSchema.safeParse(parsed);
      if (!result.success) {
        setErrors(result.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`));
        return;
      }
      setDraft(toDraft(result.data));
    }
    setMode(next);
  };

  const buildCandidate = (): { ok: true; value: unknown } | { ok: false; error: string } => {
    if (mode === "fields") return { ok: true, value: fromDraft(draft) };
    try {
      return { ok: true, value: JSON.parse(jsonText) };
    } catch (err) {
      return { ok: false, error: `JSON parse error: ${err instanceof Error ? err.message : String(err)}` };
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrors([]);
    setSuccess(false);

    const candidate = buildCandidate();
    if (!candidate.ok) {
      setErrors([candidate.error]);
      return;
    }
    const result = BrandGuidelinesSchema.safeParse(candidate.value);
    if (!result.success) {
      setErrors(result.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`));
      return;
    }

    setSubmitting(true);
    try {
      const res = await onSubmit(result.data);
      if (res && "error" in res && res.error) {
        setErrors([res.error]);
        return;
      }
      setSuccess(true);
      setDraft(toDraft(result.data));
      setJsonText(JSON.stringify(result.data, null, 2));
    } catch (err) {
      setErrors([err instanceof Error ? err.message : "Save failed"]);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <form onSubmit={handleSubmit} className="flex flex-col gap-6">
      {/* ── Mode toggle ────────────────────────────────────────────────── */}
      <div className="flex gap-1 text-xs font-medium bg-zinc-100 rounded-md p-1 w-fit">
        {(["fields", "json"] as const).map((m) => (
          <button
            key={m}
            type="button"
            onClick={() => switchMode(m)}
            className={`px-3 py-1 rounded cursor-pointer transition-colors ${
              mode === m ? "bg-white text-zinc-900 shadow-sm" : "text-zinc-500 hover:text-zinc-700"
            }`}
          >
            {m === "fields" ? "Fields" : "Raw JSON"}
          </button>
        ))}
      </div>

      {mode === "fields" ?
        <>
          <section className="flex flex-col gap-3 text-zinc-500">
            <SectionLabel>Colors</SectionLabel>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
              <ColorField label="Primary" value={draft.primary} onChange={field("primary")} />
              <ColorField label="Secondary" value={draft.secondary} onChange={field("secondary")} />
              <ColorField label="Accent" value={draft.accent} onChange={field("accent")} />
              <ColorField label="Overlay text" value={draft.overlayText} onChange={field("overlayText")} />
            </div>
            <label className="flex flex-col gap-1 max-w-xs">
              <span className="text-xs font-medium text-zinc-600">
                Palette tolerance (0–255, weighted-RGB distance)
              </span>
              <input
                type="number"
                min={0}
                max={255}
                value={draft.tolerance}
                onChange={(e) => field("tolerance")(e.target.value)}
                className="field-input"
              />
            </label>
          </section>

          <section className="flex flex-col gap-3">
            <SectionLabel>Logo placement</SectionLabel>
            <p className="text-xs text-zinc-400">
              Logo file: <code className="text-zinc-500">{draft.logoPath}</code> — not editable here (file
              upload/registration is a separate concern).
            </p>
            <div className="grid grid-cols-2 gap-4 max-w-md">
              <label className="flex flex-col gap-1">
                <span className="text-xs font-medium text-zinc-600">Min width (px)</span>
                <input
                  type="number"
                  min={1}
                  value={draft.logoMinWidthPx}
                  onChange={(e) => field("logoMinWidthPx")(e.target.value)}
                  className="field-input text-zinc-500"
                />
              </label>
              <label className="flex flex-col gap-1">
                <span className="text-xs font-medium text-zinc-600">Safe zone (% of shorter side)</span>
                <input
                  type="number"
                  min={0}
                  max={50}
                  value={draft.logoSafeZonePct}
                  onChange={(e) => field("logoSafeZonePct")(e.target.value)}
                  className="field-input text-zinc-500"
                />
              </label>
            </div>
          </section>

          <section className="flex flex-col gap-3">
            <SectionLabel>Voice</SectionLabel>
            <label className="flex flex-col gap-1">
              <span className="text-xs font-medium text-zinc-600">Tone</span>
              <input
                type="text"
                value={draft.voiceTone}
                onChange={(e) => field("voiceTone")(e.target.value)}
                className="field-input text-zinc-500"
              />
            </label>
            <label className="flex flex-col gap-1">
              <span className="text-xs font-medium text-zinc-600">Words/phrases to avoid (one per line)</span>
              <textarea
                value={draft.voiceAvoid}
                onChange={(e) => field("voiceAvoid")(e.target.value)}
                rows={3}
                className="field-input font-mono text-xs text-zinc-500"
              />
            </label>
          </section>

          <section className="flex flex-col gap-3">
            <SectionLabel>Prohibited words</SectionLabel>
            <label className="flex flex-col gap-1">
              <span className="text-xs font-medium text-zinc-600">
                Copy is scanned for these (whole-word, case-insensitive) — one per line
              </span>
              <textarea
                value={draft.prohibitedWords}
                onChange={(e) => field("prohibitedWords")(e.target.value)}
                rows={3}
                className="field-input font-mono text-xs text-zinc-500"
              />
            </label>
          </section>
        </>
      : <section className="flex flex-col gap-2">
          <SectionLabel>Raw JSON</SectionLabel>
          <textarea
            value={jsonText}
            onChange={(e) => {
              setJsonText(e.target.value);
              setSuccess(false);
            }}
            rows={20}
            spellCheck={false}
            className="field-input font-mono text-xs text-zinc-500 leading-relaxed"
          />
        </section>
      }

      {/* ── Errors ─────────────────────────────────────────────────────── */}
      {errors.length > 0 && (
        <div className="bg-red-50 border border-red-200 rounded-md p-3">
          <p className="text-sm font-medium text-red-700 mb-1">Fix before saving:</p>
          <ul className="text-sm text-red-600 list-disc list-inside space-y-0.5">
            {errors.map((err, i) => (
              <li key={i}>{err}</li>
            ))}
          </ul>
        </div>
      )}

      {confirmBanner}

      {/* ── Submit ─────────────────────────────────────────────────────── */}
      <div className="flex items-center gap-3 flex-wrap">
        <button
          type="submit"
          disabled={submitting}
          className="inline-flex items-center gap-2 px-5 py-2.5 bg-brand-red text-white font-medium rounded-md cursor-pointer hover:opacity-90 transition-opacity disabled:opacity-50 disabled:cursor-not-allowed text-sm"
        >
          {submitting ? submittingLabel : submitLabel}
        </button>
        {success && (
          <span className="text-sm text-emerald-700 bg-emerald-50 border border-emerald-200 rounded-md px-3 py-1.5">
            {successMessage}
          </span>
        )}
      </div>
    </form>
  );
}

function SectionLabel({ children }: { children: React.ReactNode }) {
  return <h2 className="text-xs font-semibold uppercase tracking-wide text-zinc-500">{children}</h2>;
}
