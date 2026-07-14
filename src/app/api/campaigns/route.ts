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
import { NextRequest } from "next/server";
import { CampaignBriefSchema } from "../../../../core/schema/campaign.schema";
import { loadEnv } from "../../../../core/config/env";
import { makeProviders } from "../../../../core/providers/factory";
import { makeStore } from "../../../../core/storage/factory";
import { loadRenderPack } from "../../../../core/pipeline/render-pack";
import { registerJob } from "../../lib/job-store";
import { loadGlobalBrandGuidelines } from "../../lib/global-brand";
import { campaignRunScope } from "../../lib/campaign-store-scope";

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
  const env = loadEnv();

  // ── Brand guidelines: snapshot the GLOBAL template, don't reference it ──
  // Deep-copy (structuredClone, not just "a freshly-parsed object") is
  // deliberate: `brand` becomes THIS campaign's own record from this point
  // on. If we held a reference to a shared/cached global object instead, a
  // later edit to the global template (or a future refactor that caches
  // `loadGlobalBrandGuidelines`'s result across requests) could silently
  // change what an ALREADY-RUNNING OR ALREADY-SAVED campaign renders with.
  // Revisitability requires the opposite guarantee: a saved campaign must
  // render identically later even if the global guidelines change
  // afterward — see AGENTS.md and the README's two-tier guidelines section.
  let brand;
  try {
    brand = structuredClone((await loadGlobalBrandGuidelines(env)).brand);
  } catch (err) {
    return Response.json(
      { error: `Could not load global brand guidelines: ${err instanceof Error ? err.message : String(err)}` },
      { status: 500 },
    );
  }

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

  const { image, copy } = makeProviders(env);

  // For S3 this gives the clean key structure
  // `${S3_PREFIX}${campaignId}/manifest.json`; for FS (dev fallback) it
  // writes to `./out/campaigns/${campaignId}/`, matching the CLI's layout —
  // see campaignRunScope.
  const { store } = makeStore(env, {
    runScope: campaignRunScope(env, campaignId),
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

  // Echo the resolved snapshot so the client can cache it immediately
  // (mirrors how it already caches the brief) — this is the ONLY moment the
  // client learns what guidelines this campaign actually got.
  return Response.json({ campaignId, brand });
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
