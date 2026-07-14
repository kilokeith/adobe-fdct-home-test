/**
 * localStorage helpers for a campaign's brand-guidelines SNAPSHOT — the
 * working-state half of the two-tier model (see src/app/lib/global-brand.ts
 * for the S3-backed global template).
 *
 * WHY a separate file from brief-storage.ts: same localStorage pattern
 * (`campaign:{id}:*` keys, draft-until-saved semantics), but a genuinely
 * different payload with its own lifecycle — brief editing isn't in scope
 * post-run, guidelines editing is. Keeping them in one file would blur that
 * brief and guidelines are edited through different flows.
 *
 * Key schema:
 *   "campaign:{id}:guidelines" → the campaign's current brand-guidelines
 *   snapshot (deep-copied from global at campaign creation, then possibly
 *   edited locally). Mirrors "campaign:{id}:brief" in brief-storage.ts.
 */
import type { BrandGuidelines } from "../../core/schema/brand-guidelines.schema";

export function saveCampaignGuidelines(id: string, brand: BrandGuidelines): void {
  localStorage.setItem(`campaign:${id}:guidelines`, JSON.stringify(brand));
}

export function loadCampaignGuidelines(id: string): BrandGuidelines | null {
  const raw = localStorage.getItem(`campaign:${id}:guidelines`);
  if (!raw) return null;
  try {
    return JSON.parse(raw) as BrandGuidelines;
  } catch {
    return null;
  }
}
