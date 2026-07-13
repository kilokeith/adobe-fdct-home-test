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
 */
import { getJob } from "../../../../../lib/job-store";

export async function GET(
  _req: Request,
  { params }: { params: Promise<{ id: string; path: string[] }> },
) {
  const { id, path } = await params;
  const job = getJob(id);
  if (!job) {
    return new Response("Campaign not found", { status: 404 });
  }

  const key = path.join("/");
  const bytes = await job.ctx.store.get(key);
  if (!bytes) {
    return new Response("Asset not found", { status: 404 });
  }

  // Wrap in Uint8Array — Response BodyInit accepts TypedArray but not Buffer.
  return new Response(new Uint8Array(bytes), {
    headers: {
      "Content-Type": "image/png",
      "Cache-Control": "public, max-age=3600",
    },
  });
}
