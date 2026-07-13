/**
 * /campaigns — saved campaigns index.
 *
 * Server component: fetches the list from GET /api/campaigns (which reads
 * S3 manifest files) and renders campaign cards. Empty state guides users
 * to create their first campaign.
 */
import Link from "next/link";
import type { CampaignSummary } from "../api/campaigns/route";

async function getCampaigns(): Promise<CampaignSummary[]> {
  try {
    // Absolute URL required for server-side fetch in Next.js App Router.
    const base =
      process.env.NEXT_PUBLIC_APP_URL ??
      (process.env.VERCEL_URL
        ? `https://${process.env.VERCEL_URL}`
        : "http://localhost:3000");
    const res = await fetch(`${base}/api/campaigns`, {
      cache: "no-store", // always fresh — new campaigns must appear immediately
    });
    if (!res.ok) return [];
    return res.json() as Promise<CampaignSummary[]>;
  } catch {
    return [];
  }
}

function formatDate(iso: string) {
  return new Date(iso).toLocaleString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}

export default async function CampaignsPage() {
  const campaigns = await getCampaigns();

  return (
    <div className="min-h-screen bg-zinc-50">
      <main className="max-w-3xl mx-auto px-4 py-12">
        <div className="flex items-center justify-between mb-8">
          <div>
            <h1 className="text-2xl font-semibold tracking-tight text-zinc-900">
              Saved campaigns
            </h1>
            <p className="mt-1 text-sm text-zinc-500">
              Completed runs stored in S3.
            </p>
          </div>
          <Link
            href="/campaigns/new"
            className="inline-flex items-center gap-2 px-4 py-2 bg-brand-red text-white text-sm font-medium rounded-md hover:opacity-90 transition-opacity"
          >
            New campaign →
          </Link>
        </div>

        {campaigns.length === 0 ? (
          <div className="rounded-lg border border-zinc-200 bg-white p-10 text-center">
            <p className="text-zinc-500 text-sm">No saved campaigns yet.</p>
            <p className="mt-1 text-zinc-400 text-xs">
              Run a campaign and click &ldquo;Save campaign&rdquo; to see it here.
            </p>
          </div>
        ) : (
          <ul className="flex flex-col gap-3">
            {campaigns.map((c) => (
              <li key={c.campaignId}>
                <Link
                  href={`/campaigns/${c.campaignId}`}
                  className="block rounded-lg border border-zinc-200 bg-white px-5 py-4 hover:border-zinc-300 hover:shadow-sm transition-all"
                >
                  <div className="flex items-start justify-between gap-4">
                    <div className="flex flex-col gap-0.5 min-w-0">
                      <span className="text-sm font-semibold text-zinc-900 truncate">
                        {c.campaignName}
                      </span>
                      <span className="text-xs text-zinc-400">
                        {formatDate(c.createdAt)}
                      </span>
                    </div>
                    <div className="flex items-center gap-4 shrink-0 text-xs text-zinc-500">
                      <span>
                        <span className="font-medium text-zinc-800">
                          {c.variantsProduced}
                        </span>{" "}
                        variants
                      </span>
                      <span
                        className={
                          c.brandCompliancePassRate === 100
                            ? "text-emerald-600 font-medium"
                            : c.brandCompliancePassRate > 0
                              ? "text-amber-600 font-medium"
                              : "text-red-600 font-medium"
                        }
                      >
                        {c.brandCompliancePassRate}% compliant
                      </span>
                    </div>
                  </div>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </main>
    </div>
  );
}
