import Image from "next/image";
import Link from "next/link";
import { getSavedCampaigns, formatCampaignDate } from "@/lib/campaigns";

// How many recent campaigns to preview on the home page before pointing to
// the full /campaigns list. Kept small — this is a landing page, not the index.
const RECENT_CAMPAIGNS_LIMIT = 3;

export default async function Home() {
  const campaigns = (await getSavedCampaigns()).slice(0, RECENT_CAMPAIGNS_LIMIT);

  return (
    <div className="flex flex-col flex-1 items-center justify-center bg-zinc-50">
      <main className="flex flex-1 w-full max-w-2xl flex-col items-start justify-center py-24 px-8 gap-8">
        <Image
          src="/logos/adobe-logo.svg"
          alt="Adobe logo"
          width={100}
          height={20}
          priority
        />

        <div className="flex flex-col gap-3">
          <h1 className="text-3xl font-semibold leading-tight tracking-tight text-zinc-900">
            Creative Automation Pipeline
          </h1>
          <p className="text-base leading-relaxed text-zinc-500 max-w-lg">
            Turns a campaign brief into on-brand social ad variants — image +
            localized copy — across 1:1 / 9:16 / 16:9, for ≥2 products, using
            GenAI on AWS Bedrock.
          </p>
        </div>

        <div className="flex gap-3 flex-wrap">
          <Link
            href="/campaigns/new"
            className="inline-flex items-center gap-2 px-5 py-2.5 bg-brand-red text-white font-medium rounded-md hover:opacity-90 transition-opacity text-sm cursor-pointer"
          >
            New campaign →
          </Link>
          <Link
            href="/brand"
            className="inline-flex items-center gap-2 px-5 py-2.5 border border-zinc-300 text-zinc-700 font-medium rounded-md hover:bg-zinc-100 transition-colors text-sm cursor-pointer"
          >
            Global brand guidelines
          </Link>
          <a
            href="https://github.com/anthropics/claude-code"
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-2 px-5 py-2.5 border border-zinc-300 text-zinc-700 font-medium rounded-md hover:bg-zinc-100 transition-colors text-sm cursor-pointer"
          >
            README
          </a>
        </div>

        <div className="grid grid-cols-3 gap-6 mt-4 w-full max-w-lg">
          {[
            { stat: "1 hero / product", note: "shared across all ratios" },
            { stat: "1 copy / locale", note: "not per ratio" },
            { stat: "N × R × L tiles", note: "composited deterministically" },
          ].map(({ stat, note }) => (
            <div key={stat} className="flex flex-col gap-0.5">
              <span className="text-sm font-semibold text-zinc-800">{stat}</span>
              <span className="text-xs text-zinc-400">{note}</span>
            </div>
          ))}
        </div>

        {/* ── Recent campaigns ─────────────────────────────────────────── */}
        {campaigns.length > 0 && (
          <div className="w-full max-w-lg mt-4 flex flex-col gap-3">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold uppercase tracking-wide text-zinc-400">
                Recent campaigns
              </span>
              <Link
                href="/campaigns"
                className="text-xs font-medium text-brand-red hover:underline cursor-pointer"
              >
                View all →
              </Link>
            </div>
            <ul className="flex flex-col gap-2">
              {campaigns.map((c) => (
                <li key={c.campaignId}>
                  <Link
                    href={`/campaigns/${c.campaignId}`}
                    className="flex items-center justify-between gap-4 rounded-md border border-zinc-200 bg-white px-4 py-2.5 cursor-pointer hover:border-zinc-300 hover:shadow-sm transition-all"
                  >
                    <span className="text-sm font-medium text-zinc-800 truncate">
                      {c.campaignName}
                    </span>
                    <span className="text-xs text-zinc-400 shrink-0">
                      {formatCampaignDate(c.createdAt)}
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          </div>
        )}
      </main>
    </div>
  );
}
