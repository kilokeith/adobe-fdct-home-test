/**
 * In-memory campaign job registry.
 *
 * WHY in-memory (not Redis / DynamoDB): the pipeline runs inside the Next.js
 * server process, so a module-level Map is sufficient for a single-process
 * POC. POC LIMITATION: the store dies on server restart and is not shared
 * across multiple replicas. A production deployment would move job state to a
 * durable external store (DynamoDB, Redis, etc.) and the rest of the code
 * wouldn't need to change — only this module would swap implementations.
 *
 * Stores everything the Regenerate route needs to re-run one atomic unit
 * (hero or copy) without re-hitting Bedrock for the others:
 *   - `heroBundles`: hero bytes + outcome, keyed by product.name. A hero
 *     regenerate replaces one entry; the three ratio tiles for that product
 *     cascade immediately from the new bundle.
 *   - `copyBundles`: copy strings + outcome, keyed by `product::locale`. A
 *     copy regenerate replaces one entry; the three ratio tiles for that
 *     (product, locale) pair cascade immediately from the new bundle.
 */
import type { CampaignBrief } from "../../../core/schema/campaign.schema";
import type {
  RunContext,
  HeroBundle,
  CopyBundle,
  CampaignRunResult,
} from "../../../core/pipeline/run-campaign";
import type { RenderPack } from "../../../core/pipeline/render-pack";

export interface JobEntry {
  brief: CampaignBrief;
  ctx: RunContext;
  pack: RenderPack;
  /** Keyed by product.name. Populated after the run finishes. */
  heroBundles: Map<string, HeroBundle>;
  /** Keyed by `${product.name}::${locale}`. Populated after the run finishes. */
  copyBundles: Map<string, CopyBundle>;
  result: CampaignRunResult | null;
  status: "pending" | "running" | "done" | "error";
  error?: string;
}

const jobs = new Map<string, JobEntry>();

export function registerJob(
  campaignId: string,
  opts: { brief: CampaignBrief; ctx: RunContext; pack: RenderPack },
): void {
  jobs.set(campaignId, {
    brief: opts.brief,
    ctx: opts.ctx,
    pack: opts.pack,
    heroBundles: new Map(),
    copyBundles: new Map(),
    result: null,
    status: "pending",
  });
}

export function getJob(campaignId: string): JobEntry | undefined {
  return jobs.get(campaignId);
}

export function updateJob(campaignId: string, patch: Partial<JobEntry>): void {
  const job = jobs.get(campaignId);
  if (job) jobs.set(campaignId, { ...job, ...patch });
}
