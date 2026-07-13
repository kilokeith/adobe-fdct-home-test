/**
 * POST /api/campaigns/[id]/save — finalize and surface the manifest location.
 *
 * runCampaign already writes manifest.json and stats.json to the run scope
 * via store.writeRunFile (both FsStore and S3Store). This route just returns
 * the persisted locations so the client can surface them to the user.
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

  return Response.json({
    campaignId: id,
    manifestPath: job.result.manifestPath,
    statsPath: job.result.statsPath,
  });
}
