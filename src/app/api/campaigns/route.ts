/**
 * /api/campaigns
 *
 * POST — register a new campaign run (see inline comment).
 * GET  — list all saved campaigns by reading manifest.json files from the
 *        store. S3 driver: lists under S3_PREFIX then reads each manifest.
 *        FS driver: returns [] (no global index on local disk in POC).
 *
 * WHY not start the run in POST: the response can't stream progress. The
 * client POSTs → gets { campaignId } → navigates → SSE route starts the run.
 *
 * WHY list reads manifests instead of a separate index: avoids a separate
 * database. For the POC scale (tens of campaigns) scanning manifests is
 * fast enough; at production scale swap in DynamoDB.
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

  // runScope is the UUID itself — no path wrapping. For S3 this gives the
  // clean key structure `${S3_PREFIX}${campaignId}/manifest.json`; for FS
  // (dev fallback) it writes to `./${campaignId}/` at project root.
  const { store } = makeStore(env, {
    runScope: campaignId,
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

// ── GET /api/campaigns — list saved campaigns ────────────────────────────────

export interface CampaignSummary {
  campaignId: string;
  campaignName: string;
  createdAt: string;
  variantsProduced: number;
  brandCompliancePassRate: number;
}

export async function GET(): Promise<Response> {
  const env = loadEnv();

  // FS driver has no global directory index in the POC — return empty.
  if (env.STORAGE_DRIVER !== "s3") {
    return Response.json([]);
  }

  // Create a store scoped to "" under S3_PREFIX. `list("")` returns all keys
  // under the prefix (e.g. campaigns/<id>/manifest.json) with the prefix
  // stripped, so we see "<id>/manifest.json".
  const { store } = makeStore(env, { runScope: "", assetsScope: "" });

  let allKeys: string[];
  try {
    allKeys = await store.list("");
  } catch {
    return Response.json([]);
  }

  // Only top-level manifest files — key shape is exactly "<uuid>/manifest.json"
  const manifestKeys = allKeys.filter(
    (k) => k.endsWith("/manifest.json") && k.split("/").length === 2,
  );

  const summaries = await Promise.all(
    manifestKeys.map(async (key): Promise<CampaignSummary | null> => {
      try {
        const bytes = await store.get(key);
        if (!bytes) return null;
        const manifest = JSON.parse(bytes.toString("utf-8")) as {
          campaignId: string;
          campaignName: string;
          createdAt: string;
        };
        const statsKey = key.replace("manifest.json", "stats.json");
        const statsBytes = await store.get(statsKey);
        const stats = statsBytes
          ? (JSON.parse(statsBytes.toString("utf-8")) as {
              variantsProduced: number;
              brandCompliancePassRate: number;
            })
          : null;
        return {
          campaignId: manifest.campaignId,
          campaignName: manifest.campaignName,
          createdAt: manifest.createdAt,
          variantsProduced: stats?.variantsProduced ?? 0,
          brandCompliancePassRate: stats?.brandCompliancePassRate ?? 0,
        };
      } catch {
        return null;
      }
    }),
  );

  const valid = summaries.filter((s): s is CampaignSummary => s !== null);
  valid.sort((a, b) => b.createdAt.localeCompare(a.createdAt)); // newest first
  return Response.json(valid);
}
