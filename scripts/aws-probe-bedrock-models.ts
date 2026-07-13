/**
 * Bedrock model-catalog probe.
 *
 * Answers, at a glance:
 *   - Are my creds valid for the Bedrock control plane in this region?
 *   - Do the Stability + Anthropic models I plan to use actually exist here?
 *   - Which inference type does each one require — ON_DEMAND or
 *     INFERENCE_PROFILE? This determines whether Claude Haiku 4.5 needs the
 *     `us.` cross-region prefix (the spec's biggest unknown).
 *
 * Run:  pnpm probe:bedrock-models
 * Env:  AWS_REGION (required)
 */
import { BedrockClient, ListFoundationModelsCommand } from "@aws-sdk/client-bedrock";
import { loadProbeEnv, envRequire, timed, section, pass, fail, ms } from "./_probe-utils";

// Providers we care about. Filtered client-side because the AWS API's
// `--by-provider` filter is exact-match and case-sensitive; substring
// matching gives friendlier output.
const PROVIDERS_OF_INTEREST = ["stability", "anthropic"];

async function main() {
  const env = loadProbeEnv();
  const region = envRequire(env, "AWS_REGION");
  section(`Bedrock list-foundation-models  (region: ${region})`);

  const client = new BedrockClient({ region });

  const { result, ms: elapsed } = await timed(() => client.send(new ListFoundationModelsCommand({})));
  pass("ListFoundationModels", ms(elapsed));

  const models = (result.modelSummaries ?? []).filter((m) =>
    PROVIDERS_OF_INTEREST.some((p) => m.providerName?.toLowerCase().includes(p)),
  );

  if (models.length === 0) {
    fail("no Stability or Anthropic models visible", "check region + IAM permissions");
    process.exit(1);
  }

  console.log(`\n  ${"MODEL ID".padEnd(58)}  ${"INFERENCE".padEnd(20)}  ACCESS`);
  for (const m of models.sort((a, b) => (a.modelId ?? "").localeCompare(b.modelId ?? ""))) {
    const id = (m.modelId ?? "?").padEnd(58);
    const inf = (m.inferenceTypesSupported ?? []).join("+").padEnd(20);
    // `modelLifecycle.status` = ACTIVE | LEGACY — LEGACY means EOL soon.
    const status = m.modelLifecycle?.status ?? "?";
    console.log(`  ${id}  ${inf}  ${status}`);
  }

  // Cross-reference the models we're about to hardcode in `.env`.
  const wanted = {
    BEDROCK_IMAGE_MODEL_FINAL: env.BEDROCK_IMAGE_MODEL_FINAL,
    BEDROCK_IMAGE_MODEL_DRAFT: env.BEDROCK_IMAGE_MODEL_DRAFT,
    BEDROCK_COPY_MODEL: env.BEDROCK_COPY_MODEL,
  };
  console.log("");
  section("Env-configured IDs vs. what Bedrock reports");
  for (const [key, id] of Object.entries(wanted)) {
    if (!id) {
      fail(key, "not set in .env");
      continue;
    }
    if (id.includes("...")) {
      fail(key, `still a placeholder: ${id}`);
      continue;
    }
    const found = models.find((m) => m.modelId === id);
    if (!found) {
      // The bare `anthropic.claude-*` ID can be an inference-profile source
      // that isn't listed as a top-level model — surface a specific hint.
      const looksInferenceProfile = id.startsWith("us.") || id.startsWith("eu.");
      fail(
        `${key}=${id}`,
        looksInferenceProfile ?
          "not listed here — inference profiles are enumerated via a different API (list-inference-profiles)"
        : "not present in region",
      );
      continue;
    }
    // `inferenceTypesSupported` from ListFoundationModels only exposes
    // ON_DEMAND / PROVISIONED. Inference-profile requirement is NOT surfaced
    // here — you either invoke and get "on-demand not supported" or you
    // enumerate via ListInferenceProfiles. Best we can do at this layer:
    // report what IS supported so a misconfig is visible.
    const supports = found.inferenceTypesSupported ?? [];
    if (supports.length === 0) {
      fail(
        `${key}=${id}`,
        "no on-demand or provisioned throughput — likely requires an inference profile (use the us./eu. prefixed ID)",
      );
    } else if (!supports.includes("ON_DEMAND")) {
      fail(`${key}=${id}`, `no ON_DEMAND (only ${supports.join("+")}) — bare ID will fail`);
    } else {
      pass(`${key}=${id}`, `inference: ${supports.join("+")}`);
    }
  }
}

main().catch((err) => {
  console.error("\n✖ probe failed:", err instanceof Error ? err.message : err);
  process.exit(1);
});
