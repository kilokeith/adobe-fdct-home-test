/**
 * POST /api/campaigns — register a new campaign run.
 *
 * Validates the brief, loads brand guidelines, calls loadRenderPack as a
 * compliance gate (fail fast here rather than mid-run), then registers the
 * job in the in-memory store and returns the campaignId immediately. The
 * actual pipeline runs are started lazily by the SSE route on first connect.
 *
 * WHY not start the run here: the POST response can't stream progress. The
 * client POSTs → gets back { campaignId } → navigates to the campaign page
 * → the SSE route starts the run and streams events. Decoupling POST (job
 * registration) from GET-events (run start) keeps the HTTP semantics clean.
 */
import path from "path";
import fs from "fs";
import { NextRequest } from "next/server";
import { CampaignBriefSchema } from "../../../../core/schema/campaign.schema";
import { BrandGuidelinesSchema } from "../../../../core/schema/brand-guidelines.schema";
import { loadEnv } from "../../../../core/config/env";
import { makeProviders } from "../../../../core/providers/factory";
import { makeStore } from "../../../../core/storage/factory";
import { loadRenderPack } from "../../../../core/pipeline/render-pack";
import { registerJob } from "../../lib/job-store";

export async function POST(req: NextRequest) {
  const body = await req.json().catch(() => null);
  if (!body) {
    return Response.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  const { campaignId, brief: rawBrief } = body as { campaignId?: string; brief?: unknown };
  if (!campaignId || typeof campaignId !== "string") {
    return Response.json({ error: "campaignId is required" }, { status: 400 });
  }

  const briefResult = CampaignBriefSchema.safeParse(rawBrief);
  if (!briefResult.success) {
    return Response.json(
      { error: briefResult.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ") },
      { status: 400 },
    );
  }
  const brief = briefResult.data;

  // Brand guidelines live at ./examples/brand-guidelines.json relative to
  // the project root. In Next.js, process.cwd() is the project root.
  const brandPath = path.join(process.cwd(), "examples", "brand-guidelines.json");
  let brandRaw: unknown;
  try {
    brandRaw = JSON.parse(fs.readFileSync(brandPath, "utf-8"));
  } catch {
    return Response.json({ error: "Brand guidelines not found" }, { status: 500 });
  }
  const brand = BrandGuidelinesSchema.parse(brandRaw);

  // Fail fast: render pack validates logo + fonts exist before any Bedrock
  // call. If this throws the job is never registered.
  let pack;
  try {
    pack = await loadRenderPack(brand);
  } catch (err) {
    return Response.json(
      { error: `Brand render pack invalid: ${err instanceof Error ? err.message : String(err)}` },
      { status: 500 },
    );
  }

  const env = loadEnv();
  const { image, copy } = makeProviders(env);

  // For FS storage, scope the run to out/campaigns/<campaignId>.
  // For S3 storage, makeStore maps the runScope string to a key prefix.
  const { store } = makeStore(env, {
    runScope: `./out/campaigns/${campaignId}`,
    assetsScope: `./examples/assets`,
  });

  const ctx = {
    image,
    copy,
    store,
    brand,
    tier: "final" as const,
    manualMinutesPerVariant: env.MANUAL_MINUTES_PER_VARIANT,
    concurrency: env.GEN_CONCURRENCY,
    campaignId,
  };

  registerJob(campaignId, { brief, ctx, pack });

  return Response.json({ campaignId });
}
