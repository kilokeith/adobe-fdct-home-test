/**
 * GET /api/campaigns/[id]/images/[...path] — asset byte proxy.
 *
 * Serves composited tile PNGs from the campaign's store (FS or S3) so the
 * browser can display them via a plain <img> tag. The path segments map
 * directly to the store key: `<slug(product)>/<ratio>/<locale>.png`.
 *
 * WHY proxy through an API route instead of serving directly: the store
 * backend is opaque to the browser. FsStore writes to the local filesystem
 * (not a public URL); S3Store writes to a private bucket. This route is the
 * uniform access point for both backends.
 *
 * COLD-LOAD PATH: if the in-memory job is gone (server restart) the store
 * is reconstructed from env + campaignId so S3 tiles keep serving after a
 * restart — the campaign's assets are still in the bucket.
 */
import { loadEnv } from "../../../../../../../core/config/env";
import { makeStore } from "../../../../../../../core/storage/factory";
import { getJob } from "../../../../../lib/job-store";
import { campaignRunScope } from "../../../../../lib/campaign-store-scope";

export async function GET(
  _req: Request,
  { params }: { params: Promise<{ id: string; path: string[] }> },
) {
  const { id, path } = await params;
  const key = path.join("/");

  // Fast path: use the store already attached to the in-memory job.
  const job = getJob(id);
  if (job) {
    const bytes = await job.ctx.store.get(key);
    if (!bytes) {
      return new Response("Asset not found", { status: 404 });
    }
    return new Response(new Uint8Array(bytes), {
      headers: {
        "Content-Type": "image/png",
        "Cache-Control": "public, max-age=3600",
      },
    });
  }

  // Cold path: job not in memory (server restart). Reconstruct the store
  // from env — works for S3 (bucket still has the file); FS returns null
  // since the local files may be gone.
  const env = loadEnv();
  const { store } = makeStore(env, {
    runScope: campaignRunScope(env, id),
    assetsScope: "./examples/assets",
  });
  const bytes = await store.get(key);
  if (!bytes) {
    return new Response("Asset not found", { status: 404 });
  }
  return new Response(new Uint8Array(bytes), {
    headers: {
      "Content-Type": "image/png",
      "Cache-Control": "public, max-age=3600",
    },
  });
}
