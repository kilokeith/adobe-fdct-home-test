import { BriefForm } from "./BriefForm";

export const metadata = {
  title: "New Campaign — Creative Automation",
};

export default function NewCampaignPage() {
  return (
    <main className="min-h-screen bg-zinc-50">
      <div className="max-w-3xl mx-auto px-4 py-12">
        <header className="mb-10">
          <a
            href="/"
            className="text-sm text-zinc-400 hover:text-zinc-600 transition-colors"
          >
            ← Campaigns
          </a>
          <h1 className="mt-3 text-2xl font-semibold tracking-tight text-zinc-900">
            New campaign
          </h1>
          <p className="mt-1 text-sm text-zinc-500">
            Fill the brief or upload a JSON / YAML file — both paths validate
            against the same schema.
          </p>
        </header>

        <BriefForm />
      </div>
    </main>
  );
}
