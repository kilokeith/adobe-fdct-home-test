import Image from "next/image";
import Link from "next/link";

export default function Home() {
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
            className="inline-flex items-center gap-2 px-5 py-2.5 bg-brand-red text-white font-medium rounded-md hover:opacity-90 transition-opacity text-sm"
          >
            New campaign →
          </Link>
          <a
            href="https://github.com/anthropics/claude-code"
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-2 px-5 py-2.5 border border-zinc-300 text-zinc-700 font-medium rounded-md hover:bg-zinc-100 transition-colors text-sm"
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
      </main>
    </div>
  );
}
