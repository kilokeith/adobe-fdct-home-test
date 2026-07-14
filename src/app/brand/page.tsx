import Link from "next/link";
import { loadEnv } from "../../../core/config/env";
import { loadGlobalBrandGuidelines } from "../lib/global-brand";
import { BrandEditor } from "./BrandEditor";

export const metadata = {
  title: "Global brand guidelines — Creative Automation",
};

export const dynamic = "force-dynamic";

export default async function BrandPage() {
  const { brand, isBundledDefault } = await loadGlobalBrandGuidelines(loadEnv());

  return (
    <main className="min-h-screen bg-zinc-50">
      <div className="max-w-3xl mx-auto px-4 py-12">
        <header className="mb-10">
          <Link href="/" className="text-sm text-zinc-500 hover:text-zinc-600 transition-colors cursor-pointer">
            ← Home
          </Link>
          <h1 className="mt-3 text-2xl font-semibold tracking-tight text-zinc-900">Global brand guidelines</h1>
          <p className="mt-1 text-sm text-zinc-500 max-w-xl">
            The default template every <strong>new</strong> campaign snapshots at creation. Editing here never changes a
            campaign already started or saved — each holds its own copy. Edit that campaign&apos;s own guidelines from
            its page instead.
          </p>
        </header>

        <BrandEditor initial={brand} isBundledDefault={isBundledDefault} />
      </div>
    </main>
  );
}
