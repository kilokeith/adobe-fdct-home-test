/**
 * Bedrock image-invoke probe.
 *
 * Confirms end-to-end that:
 *   - The MODERN body shape (prompt + aspect_ratio, NOT the legacy
 *     text_prompts[] shape) is accepted by the configured SD3.5 Large ID.
 *   - The response decodes as base64 → real PNG bytes.
 *   - `finish_reasons[0]` conveys content-filter state the way the spec says.
 *
 * Also runs the same call against the draft-tier model (Stable Image Core) if
 * that env is set. Two invocations at ~$0.10 total for a full pair; the
 * console prints latency + byte size so cost/quality tradeoff is visible.
 *
 * Output: out/_probe/bedrock-image-{final,draft}.png
 * Run:    pnpm probe:bedrock-image
 * Env:    AWS_REGION + BEDROCK_IMAGE_MODEL_FINAL (BEDROCK_IMAGE_MODEL_DRAFT optional)
 */
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { BedrockRuntimeClient, InvokeModelCommand } from "@aws-sdk/client-bedrock-runtime";
import { loadProbeEnv, envRequire, timed, section, pass, fail, ms } from "./_probe-utils";

const OUT = "out/_probe";
// Deliberately simple prompt so a filter reject would be surprising — this
// exercises the plumbing, not creative capability.
const PROBE_PROMPT =
  "A single red apple on a plain white background, product photography, soft studio light";

async function invokeOne(client: BedrockRuntimeClient, modelId: string, label: string) {
  const body = {
    prompt: PROBE_PROMPT,
    mode: "text-to-image",
    aspect_ratio: "1:1",
    output_format: "png",
    seed: 0, // 0 = random per spec; fixed seeds only when we want repro
  };

  const { result, ms: elapsed } = await timed(() =>
    client.send(
      new InvokeModelCommand({
        modelId,
        contentType: "application/json",
        accept: "application/json",
        body: JSON.stringify(body),
      }),
    ),
  );

  const decoded = JSON.parse(new TextDecoder().decode(result.body));
  const finish = decoded.finish_reasons?.[0];
  if (finish !== null && finish !== undefined) {
    // Non-null finish_reason = content-filtered (per spec). Not a probe
    // failure — the pipeline surfaces this as a soft/regenerable error.
    fail(`${label}  filtered`, `finish_reason: ${finish}`);
    return;
  }

  const b64 = decoded.images?.[0];
  if (!b64) {
    fail(`${label}  no image in response`, `keys: ${Object.keys(decoded).join(",")}`);
    return;
  }

  const bytes = Buffer.from(b64, "base64");
  await mkdir(OUT, { recursive: true });
  const path = join(OUT, `bedrock-image-${label}.png`);
  await writeFile(path, bytes);
  pass(`${label}  invoke → ${path}`, `${ms(elapsed)}, ${bytes.length} bytes, seed=${decoded.seeds?.[0] ?? "?"}`);
}

async function main() {
  const env = loadProbeEnv();
  const region = envRequire(env, "AWS_REGION");
  const finalId = envRequire(env, "BEDROCK_IMAGE_MODEL_FINAL");

  section(`Bedrock image invoke  (region: ${region})`);
  const client = new BedrockRuntimeClient({ region });

  await invokeOne(client, finalId, "final");

  // Draft is optional — some environments won't have Stable Image Core enabled.
  if (env.BEDROCK_IMAGE_MODEL_DRAFT && !env.BEDROCK_IMAGE_MODEL_DRAFT.includes("...")) {
    await invokeOne(client, env.BEDROCK_IMAGE_MODEL_DRAFT, "draft");
  } else {
    console.log("  (skipping draft tier — BEDROCK_IMAGE_MODEL_DRAFT not configured)");
  }
}

main().catch((err) => {
  console.error("\n✖ probe failed:", err instanceof Error ? err.message : err);
  process.exit(1);
});
