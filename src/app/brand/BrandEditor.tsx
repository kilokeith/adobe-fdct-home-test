"use client";
/**
 * Client half of /brand: the confirm-gated save action lives here (needs
 * interactive state), while the initial fetch happens server-side in
 * page.tsx to avoid a redundant client round-trip.
 */
import { useState } from "react";
import { useRouter } from "next/navigation";
import { BrandGuidelinesForm } from "@/components/BrandGuidelinesForm";
import type { BrandGuidelines } from "../../../core/schema/brand-guidelines.schema";

export function BrandEditor({ initial, isBundledDefault }: { initial: BrandGuidelines; isBundledDefault: boolean }) {
  const router = useRouter();
  const [understood, setUnderstood] = useState(false);

  return (
    <div className="flex flex-col gap-4">
      {isBundledDefault && (
        <p className="text-xs text-amber-700 bg-amber-50 border border-amber-200 rounded-md px-3 py-2">
          Nothing has been explicitly saved yet — showing the bundled example (
          <code>examples/brand-guidelines.json</code>). Save once to make this the real global template on S3.
        </p>
      )}
      <BrandGuidelinesForm
        initial={initial}
        submitLabel="Save global guidelines"
        submittingLabel="Saving…"
        successMessage="Saved — future campaigns will inherit this."
        confirmBanner={
          <label className="flex items-start gap-2 text-sm text-zinc-700 bg-amber-50 border border-amber-200 rounded-md px-3 py-2.5 cursor-pointer">
            <input
              type="checkbox"
              checked={understood}
              onChange={(e) => setUnderstood(e.target.checked)}
              className="mt-0.5 w-4 h-4 accent-brand-red cursor-pointer"
            />
            <span>
              I understand this changes the default guidelines every <strong>future</strong> campaign inherits.
              Campaigns already started or saved hold their own snapshot and are unaffected.
            </span>
          </label>
        }
        onSubmit={async (brand) => {
          if (!understood) {
            return { error: "Check the confirmation box above before saving." };
          }
          const res = await fetch("/api/brand-guidelines", {
            method: "PUT",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(brand),
          });
          if (!res.ok) {
            const data = (await res.json().catch(() => ({}))) as { error?: string };
            return { error: data.error ?? `Save failed (${res.status})` };
          }
          setUnderstood(false);
          router.refresh(); // re-fetch server-rendered initial + isBundledDefault
        }}
      />
    </div>
  );
}
