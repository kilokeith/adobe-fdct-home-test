/**
 * GET /api/campaigns/[id]/download — everything for this campaign as one .zip.
 *
 * Lists every key under the run scope (composited tiles, `_hero/`
 * diagnostics, `manifest.json`, `stats.json` — the brief itself lives
 * inside `manifest.json`, so there's no separate "brief" file to fetch)
 * and zips them in-memory via `buildZip` (see src/app/lib/zip.ts for why
 * that's hand-rolled instead of a dependency).
 *
 * COLD-LOAD PATH: mirrors the images/manifest routes — reconstructs the
 * store from env + campaignId rather than requiring the in-memory job, so
 * downloads keep working after a server restart (S3-backed campaigns).
 */
import { loadEnv } from "../../../../../../core/config/env";
import { makeStore } from "../../../../../../core/storage/factory";
import { buildZip, type ZipEntry } from "../../../../lib/zip";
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

  const keys = await store.list("");
  if (keys.length === 0) {
    return Response.json({ error: "Campaign not found or has no assets yet" }, { status: 404 });
  }

  const entries: ZipEntry[] = [];
  for (const key of keys) {
    const bytes = await store.get(key);
    if (bytes) entries.push({ name: key, data: bytes });
  }

  const zip = buildZip(entries);

  return new Response(new Uint8Array(zip), {
    headers: {
      "Content-Type": "application/zip",
      "Content-Disposition": `attachment; filename="${id}.zip"`,
      "Content-Length": String(zip.length),
    },
  });
}
