/**
 * GET /api/campaigns/[id]/manifest — load a completed campaign from S3.
 *
 * Used by useCampaignStream for S3 load-back when localStorage is empty
 * (different device, cleared storage, server restart). Reads manifest.json +
 * stats.json from the store and returns the data the client needs to render
 * the full campaign view without re-running anything.
 *
 * The response includes pre-computed image proxy URLs so the client doesn't
 * need to call `slug()` (a server-only import).
 *
 * Returns 404 if the campaign has not been saved to S3 yet (e.g. still
 * running, or STORAGE_DRIVER=fs with no manifest written).
 */
import { loadEnv } from "../../../../../../core/config/env";
import { makeStore } from "../../../../../../core/storage/factory";
import { slug } from "../../../../../../core/storage/fs-store";
import type { HeroOutcome, CopyOutcome, TileOutcome } from "../../../../../../core/pipeline/run-campaign";
import { campaignRunScope } from "../../../../lib/campaign-store-scope";

export const dynamic = "force-dynamic";

export async function GET(
  _req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  const env = loadEnv();
  const { store } = makeStore(env, {
    runScope: campaignRunScope(env, id),
    assetsScope: "./examples/assets",
  });

  const manifestBytes = await store.get("manifest.json");
  if (!manifestBytes) {
    return new Response("Campaign not found", { status: 404 });
  }

  const statsBytes = await store.get("stats.json");
  // Present only for campaigns saved after guidelines snapshots shipped, or
  // any campaign saved at least once since — absent for older saves or a
  // run that finished but was never explicitly Saved. Cold-load callers
  // (CampaignView) must tolerate `brand: undefined`.
  const guidelinesBytes = await store.get("guidelines.json");

  const manifest = JSON.parse(manifestBytes.toString("utf-8")) as {
    campaignId: string;
    campaignName: string;
    createdAt: string;
    brief: unknown;
    heroes: HeroOutcome[];
    copies: CopyOutcome[];
    outcomes: TileOutcome[];
  };

  const stats = statsBytes
    ? JSON.parse(statsBytes.toString("utf-8"))
    : null;

  // Pre-compute image proxy URLs so the client doesn't need server imports.
  const outcomesWithUrls = manifest.outcomes.map((o) => ({
    ...o,
    url:
      o.status === "completed"
        ? `/api/campaigns/${id}/images/${slug(o.product)}/${o.ratio}/${o.locale}.png`
        : undefined,
  }));

  return Response.json({
    brief: manifest.brief,
    brand: guidelinesBytes ? JSON.parse(guidelinesBytes.toString("utf-8")) : undefined,
    outcomes: outcomesWithUrls,
    heroes: manifest.heroes,
    copies: manifest.copies,
    stats,
  });
}
