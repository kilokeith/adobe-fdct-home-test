/**
 * PATCH /api/campaigns/[id]/guidelines — edit THIS campaign's guidelines
 * snapshot (never the global template).
 *
 * Updates the in-memory job's `ctx.brand` and recomputes `job.pack`
 * (`loadRenderPack` re-derives the font/logo/palette bundle the compositor
 * needs — palette and logo safe-zone live in the pack, so a stale pack
 * would silently ignore a palette or safe-zone edit on the next
 * Regenerate). This is what makes Regenerate reflect an edited snapshot.
 *
 * Deliberately does NOT touch S3 — per the two-tier model, per-campaign
 * edits are working state (client caches them to localStorage right after
 * this succeeds) and only reach S3 when the campaign is explicitly saved
 * (`POST /api/campaigns/[id]/save` writes the CURRENT ctx.brand at that
 * point, which is however this route last left it).
 *
 * In-memory only, like Regenerate: no cold-load fallback here. A campaign
 * revisited after a server restart can still be VIEWED (the manifest route
 * returns the persisted snapshot) but not edited-and-regenerated until
 * re-run — same documented POC limitation as Regenerate.
 */
import { NextRequest } from "next/server";
import { BrandGuidelinesSchema } from "../../../../../../core/schema/brand-guidelines.schema";
import { loadRenderPack } from "../../../../../../core/pipeline/render-pack";
import { getJob, updateJob } from "../../../../lib/job-store";

export async function PATCH(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  const job = getJob(id);
  if (!job) {
    return Response.json({ error: "Campaign not found" }, { status: 404 });
  }

  const body = await req.json().catch(() => null);
  const result = BrandGuidelinesSchema.safeParse(body);
  if (!result.success) {
    return Response.json(
      { error: result.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ") },
      { status: 400 },
    );
  }

  let pack;
  try {
    pack = await loadRenderPack(result.data);
  } catch (err) {
    // e.g. a logo path that no longer resolves — reject before it corrupts
    // the job's render state, same fail-fast discipline as run start.
    return Response.json(
      { error: `Guidelines produced an invalid render pack: ${err instanceof Error ? err.message : String(err)}` },
      { status: 400 },
    );
  }

  updateJob(id, { ctx: { ...job.ctx, brand: result.data }, pack });

  return Response.json({ brand: result.data });
}
