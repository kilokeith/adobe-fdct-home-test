/**
 * localStorage helpers for brief persistence.
 *
 * WHY localStorage (not a DB): the PLAN.md scope for Phase 4 is
 * client-side working state. S3 is for FINALIZED campaigns (Phase 5+).
 * localStorage is per-browser and unsynced — documented tradeoff in README.
 *
 * Key schema:
 *   "campaign:new:brief-draft"  → the in-progress brief on /campaigns/new
 *   "campaign:{id}:brief"       → the submitted brief for a specific run
 */
import type { CampaignBrief } from "../../core/schema/campaign.schema";

const DRAFT_KEY = "campaign:new:brief-draft";

export function saveDraft(brief: Partial<CampaignBrief>): void {
  localStorage.setItem(DRAFT_KEY, JSON.stringify(brief));
}

export function loadDraft(): Partial<CampaignBrief> | null {
  const raw = localStorage.getItem(DRAFT_KEY);
  if (!raw) return null;
  try {
    return JSON.parse(raw) as Partial<CampaignBrief>;
  } catch {
    return null;
  }
}

export function clearDraft(): void {
  localStorage.removeItem(DRAFT_KEY);
}

export function saveCampaignBrief(id: string, brief: CampaignBrief): void {
  localStorage.setItem(`campaign:${id}:brief`, JSON.stringify(brief));
}

export function loadCampaignBrief(id: string): CampaignBrief | null {
  const raw = localStorage.getItem(`campaign:${id}:brief`);
  if (!raw) return null;
  try {
    return JSON.parse(raw) as CampaignBrief;
  } catch {
    return null;
  }
}
