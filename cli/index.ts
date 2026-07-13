/**
 * Headless CLI — the assignment's literal requirement.
 *
 *   pnpm cli generate --brief ./examples/brief.json \
 *                     --brand ./examples/brand-guidelines.json \
 *                     --assets ./examples/assets --out ./out
 *
 * Runs the SAME core pipeline the web app uses and writes an organized folder
 * tree. The only thing web-specific this file lacks is a UI; the engine is
 * identical — that's the whole design premise of `/core`.
 *
 * WHY the `generate` positional: leaves room for future subcommands (e.g.
 * `validate`, `list`) without a breaking CLI change. Rejected if omitted so
 * users don't accidentally invoke a nonexistent default action.
 */
import { readFile } from "node:fs/promises";
import { parseArgs } from "node:util";
import { parse as parseYaml } from "yaml";
import { CampaignBriefSchema } from "../core/schema/campaign.schema";
import { BrandGuidelinesSchema } from "../core/schema/brand-guidelines.schema";
import { runCampaign } from "../core/pipeline/run-campaign";
import { makeProviders } from "../core/providers/factory";
import { makeStore } from "../core/storage/factory";
import { loadEnv } from "../core/config/env";

async function main() {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      brief: { type: "string" },
      brand: { type: "string", default: "./examples/brand-guidelines.json" },
      assets: { type: "string", default: "./examples/assets" },
      out: { type: "string", default: "./out" },
      // Use the cheaper draft image tier (Phase 2 wires this to Stable Image Core).
      draft: { type: "boolean", default: false },
    },
  });

  if (positionals[0] !== "generate") {
    console.error(
      "Usage: pnpm cli generate --brief <path> [--brand <path>] [--assets <dir>] [--out <dir>] [--draft]",
    );
    process.exit(1);
  }
  if (!values.brief) {
    console.error("Missing required --brief <path>");
    process.exit(1);
  }

  // ── Brief: one schema serves the CLI upload path AND the web form. ──────
  const rawBrief = await readFile(values.brief, "utf8");
  const parsedBrief =
    values.brief.endsWith(".yaml") || values.brief.endsWith(".yml")
      ? parseYaml(rawBrief)
      : JSON.parse(rawBrief);
  const brief = CampaignBriefSchema.parse(parsedBrief);

  // ── Brand guidelines: the SAME schema feeds copy voice + compositor +
  //    compliance in later phases; validating here catches shape errors up
  //    front instead of mid-run. ─────────────────────────────────────────
  const rawBrand = await readFile(values.brand!, "utf8");
  const brand = BrandGuidelinesSchema.parse(JSON.parse(rawBrand));

  // One env read per process, validated + typed. See core/config/env.ts.
  const env = loadEnv();
  const { image, copy, mode: providerMode } = makeProviders(env);
  // Storage driver comes from env (STORAGE_DRIVER). CLI defaults to fs;
  // set STORAGE_DRIVER=s3 (with S3_BUCKET) to write to S3 instead.
  const { store, mode: storageMode, describe: storageDescribe } = makeStore(env, {
    runScope: values.out!,
    assetsScope: values.assets!,
  });

  console.log(
    `\n▶ ${brief.campaignName} — ${brief.products.length} products × ` +
      `${brief.aspectRatios.length} ratios × ${brief.locales.length} locales`,
  );
  // Loud heads-up so an accidental $-charging or wrong-bucket run is
  // impossible to miss. Providers first, storage second.
  if (providerMode === "real") {
    console.log(`  \x1b[33m⚠ real providers\x1b[0m — ${image.name} + ${copy.name}`);
  } else {
    console.log(`  \x1b[2m(fake providers — no Bedrock calls)\x1b[0m`);
  }
  console.log(`  \x1b[2mstorage: ${storageMode} → ${storageDescribe}\x1b[0m\n`);
  void storageMode; // referenced above; explicit to satisfy strict lint

  const result = await runCampaign(
    brief,
    {
      image,
      copy,
      store,
      brand,
      tier: values.draft ? "draft" : "final",
      manualMinutesPerVariant: env.MANUAL_MINUTES_PER_VARIANT,
      concurrency: env.GEN_CONCURRENCY,
    },
    {
      // Event shape mirrors the three atomic units:
      //   hero → per product; copy → per (product, locale); tile → per (product, ratio, locale).
      onProgress: (e) => {
        const label =
          e.assetType === "hero"
            ? `${e.product}/hero`
            : e.assetType === "copy"
              ? `${e.product}/${e.locale}/copy`
              : `${e.product}/${e.ratio}/${e.locale}/tile`;
        console.log(
          `  [${e.status.padEnd(9)}] ${label}` +
            (e.error ? `  ⚠ ${e.error}` : ""),
        );
      },
    },
  );

  console.log(`\n✔ ${result.stats.variantsProduced} variants → ${values.out}`);
  console.log(
    `  cost/variant $${result.stats.costPerVariantUsd} · ` +
      `pass rate ${result.stats.brandCompliancePassRate}% · ` +
      `time saved ${result.stats.timeSavedMinutes} min`,
  );
  console.log(`  manifest + stats written to ${values.out}/manifest.json\n`);
}

main().catch((err) => {
  console.error("✖ Run failed:", err instanceof Error ? err.message : err);
  process.exit(1);
});
