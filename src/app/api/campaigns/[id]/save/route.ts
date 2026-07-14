/**
 * POST /api/campaigns/[id]/save — finalize and surface the manifest location.
 *
 * runCampaign already writes manifest.json and stats.json to the run scope
 * via store.writeRunFile (both FsStore and S3Store). This route additionally
 * writes `guidelines.json` — the campaign's brand-guidelines snapshot, taken
 * from whatever is CURRENTLY in `job.ctx.brand` at Save time. That matters:
 * a user may have edited the campaign's guidelines after the run finished
 * (via PATCH /api/campaigns/[id]/guidelines, which only updates the
 * in-memory job — see that route's doc-comment). Per the two-tier model,
 * those edits are working state until this explicit Save, which is the
 * ONE place a per-campaign guidelines edit reaches S3.
 *
 * WHY a separate "Save" step instead of auto-saving: the user may discard
 * a draft run (e.g. they notice a QA flag before saving). Requiring an
 * explicit "Save campaign" action keeps the manifest and stats directories
 * clean — only intentionally-kept runs appear there.
 */
export async function POST(
  _req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { getJob } = await import("../../../../lib/job-store");
  const { id } = await params;
  const job = getJob(id);

  if (!job) {
    return Response.json({ error: "Campaign not found" }, { status: 404 });
  }
  if (job.status !== "done" || !job.result) {
    return Response.json({ error: "Run not complete" }, { status: 409 });
  }

  const { location: guidelinesPath } = await job.ctx.store.writeRunFile(
    "guidelines.json",
    JSON.stringify(job.ctx.brand, null, 2),
  );

  return Response.json({
    campaignId: id,
    manifestPath: job.result.manifestPath,
    statsPath: job.result.statsPath,
    guidelinesPath,
  });
}
