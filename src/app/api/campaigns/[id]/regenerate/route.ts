/**
 * POST /api/campaigns/[id]/regenerate — re-run one atomic unit.
 *
 * ATOMIC UNITS (from AGENTS.md and the architecture invariant):
 *
 *   kind: "hero"  keyed by (product)
 *     Calls generateHero → new hero bytes → re-composites ALL ratios × ALL
 *     locales for that product using the CACHED copy bundles. Never
 *     regenerates a single ratio in isolation.
 *
 *   kind: "copy"  keyed by (product, locale)
 *     Calls generateCopy → new headline + CTA → re-composites ALL ratios for
 *     that (product, locale) pair using the CACHED hero bundle. Never
 *     regenerates a single ratio in isolation.
 *
 * WHY both cascade to tiles: the tile is the OUTPUT unit; hero and copy are
 * INPUTS. Changing an input must propagate to every output that depends on
 * it. Doing fewer would leave the grid in an inconsistent state (old image
 * with new copy, or vice versa).
 *
 * Bundles (hero bytes + copy strings) are cached in the job store from the
 * original run. The regenerated atomic unit replaces the relevant cache entry;
 * the other entries are untouched so the other products / locales are
 * unaffected by this call.
 *
 * Body: { kind: "hero" | "copy", product: string, locale?: string }
 * Response: { tiles: Array<{ product, ratio, locale, status, url?, error? }> }
 */
import { NextRequest } from "next/server";
import { z } from "zod";
import { slug } from "../../../../../../core/storage/fs-store";
import { generateHero, generateCopy, generateTile } from "../../../../../../core/pipeline/run-campaign";
import { getJob, updateJob } from "../../../../lib/job-store";

const BodySchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("hero"), product: z.string().min(1) }),
  z.object({ kind: z.literal("copy"), product: z.string().min(1), locale: z.string().min(1) }),
]);

export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  const job = getJob(id);
  if (!job) {
    return Response.json({ error: "Campaign not found" }, { status: 404 });
  }
  if (job.status !== "done") {
    return Response.json({ error: "Run must be completed before regenerating" }, { status: 409 });
  }

  const bodyResult = BodySchema.safeParse(await req.json().catch(() => null));
  if (!bodyResult.success) {
    return Response.json({ error: bodyResult.error.issues[0].message }, { status: 400 });
  }
  const body = bodyResult.data;

  const { brief, ctx, pack } = job;
  const campaignId = id;

  // pairKey must match the key shape used in runCampaign and job-store.
  const pairKey = (product: string, locale: string) => `${product}::${locale}`;

  // ── Hero regenerate ────────────────────────────────────────────────────
  if (body.kind === "hero") {
    const product = brief.products.find((p) => p.name === body.product);
    if (!product) {
      return Response.json({ error: `Product "${body.product}" not in brief` }, { status: 400 });
    }

    // Re-run hero for this product. Existing copy bundles are untouched.
    //
    // SEED: `ctx.seed` is deterministic (see `RunContext.seed` in
    // run-campaign.ts) — reusing it here would send Stability the exact
    // same seed as the original run and return the exact same image,
    // making the Regenerate button look broken. Passing a fresh random
    // seed override breaks that determinism for THIS call only; the
    // original run's reproducibility is untouched.
    const heroSeedOverride = Math.floor(Math.random() * 0xffffffff);
    const newHeroBundle = await generateHero(
      product,
      brief,
      ctx,
      campaignId,
      undefined,
      heroSeedOverride,
    );
    job.heroBundles.set(product.name, newHeroBundle);
    updateJob(id, { heroBundles: job.heroBundles });

    // Re-composite ALL ratios × ALL locales for this product — never a subset.
    const tiles = await Promise.all(
      brief.locales.flatMap((locale) =>
        brief.aspectRatios.map(async (ratio) => {
          const copyBundle = job.copyBundles.get(pairKey(product.name, locale));
          if (!copyBundle) {
            return { product: product.name, ratio, locale, status: "error" as const, error: "copy bundle not cached" };
          }
          const outcome = await generateTile(
            { campaignId, product, ratio, locale },
            ctx,
            pack,
            newHeroBundle,
            copyBundle,
          );
          return {
            product: outcome.product,
            ratio: outcome.ratio,
            locale: outcome.locale,
            status: outcome.status === "completed" ? ("done" as const) : ("error" as const),
            url:
              outcome.status === "completed"
                ? `/api/campaigns/${id}/images/${slug(outcome.product)}/${outcome.ratio}/${outcome.locale}.png`
                : undefined,
            error: outcome.error,
          };
        }),
      ),
    );

    return Response.json({ tiles });
  }

  // ── Copy regenerate ────────────────────────────────────────────────────
  // kind === "copy"
  const product = brief.products.find((p) => p.name === body.product);
  if (!product) {
    return Response.json({ error: `Product "${body.product}" not in brief` }, { status: 400 });
  }
  const { locale } = body;
  if (!brief.locales.includes(locale as (typeof brief.locales)[number])) {
    return Response.json({ error: `Locale "${locale}" not in brief` }, { status: 400 });
  }

  // Re-run copy for this (product, locale). Existing hero bundle is untouched.
  const newCopyBundle = await generateCopy(product, locale as (typeof brief.locales)[number], brief, ctx, campaignId);
  job.copyBundles.set(pairKey(product.name, locale), newCopyBundle);
  updateJob(id, { copyBundles: job.copyBundles });

  const heroBundle = job.heroBundles.get(product.name);
  if (!heroBundle) {
    return Response.json({ error: "Hero bundle not cached for this product" }, { status: 500 });
  }

  // Re-composite ALL ratios for this (product, locale) — never a subset.
  const tiles = await Promise.all(
    brief.aspectRatios.map(async (ratio) => {
      const outcome = await generateTile(
        { campaignId, product, ratio, locale: locale as (typeof brief.locales)[number] },
        ctx,
        pack,
        heroBundle,
        newCopyBundle,
      );
      return {
        product: outcome.product,
        ratio: outcome.ratio,
        locale: outcome.locale,
        status: outcome.status === "completed" ? ("done" as const) : ("error" as const),
        url:
          outcome.status === "completed"
            ? `/api/campaigns/${id}/images/${slug(outcome.product)}/${outcome.ratio}/${outcome.locale}.png`
            : undefined,
        error: outcome.error,
      };
    }),
  );

  return Response.json({ tiles });
}
