/**
 * Bedrock copy probe (Claude via Converse).
 *
 * Confirms:
 *   - The configured BEDROCK_COPY_MODEL ID accepts a Converse call in this
 *     region. If the model requires an inference profile, this is the exact
 *     call site that would surface "on-demand throughput not supported".
 *   - The model returns strict JSON when prompted for it — the pipeline's
 *     defensive parser will lift a `{...}` block, but a probe that shows a
 *     clean JSON output is a useful "yes, the prompt engineering is holding".
 *   - Token usage is reported on the response so Phase 6 stats can price
 *     copy calls per-token instead of per-flat-estimate.
 *
 * Run:  pnpm probe:bedrock-copy
 * Env:  AWS_REGION + BEDROCK_COPY_MODEL
 */
import { BedrockRuntimeClient, ConverseCommand } from "@aws-sdk/client-bedrock-runtime";
import { loadProbeEnv, envRequire, timed, section, pass, fail, ms } from "./_probe-utils";

const SYSTEM =
  "You are a senior brand copywriter. You output ONLY valid JSON — no markdown, no preamble.";

// Miniature version of the real prompt shape. Enough to exercise:
//  - JSON-only output discipline
//  - character-limit obedience
//  - localization (we ask for Spanish to make monolingual-English regression obvious)
const USER = `Write ad copy in Spanish for "Solar Sun Chips."
Output EXACTLY: {"headline": "...", "cta": "..."}
- headline: max 40 chars, punchy
- cta: max 20 chars, action-oriented
No emojis, no hashtags, no quotes inside the values.`;

async function main() {
  const env = loadProbeEnv();
  const region = envRequire(env, "AWS_REGION");
  const modelId = envRequire(env, "BEDROCK_COPY_MODEL");

  section(`Bedrock copy converse  (region: ${region}, model: ${modelId})`);

  const client = new BedrockRuntimeClient({ region });

  const { result, ms: elapsed } = await timed(() =>
    client.send(
      new ConverseCommand({
        modelId,
        system: [{ text: SYSTEM }],
        messages: [{ role: "user", content: [{ text: USER }] }],
        // Low temp so the same call is roughly repeatable — probes should
        // be boring. Real provider uses the same value.
        inferenceConfig: { temperature: 0.4, maxTokens: 200 },
      }),
    ),
  );

  const text = result.output?.message?.content?.[0]?.text ?? "";
  const usage = result.usage;
  pass(
    "ConverseCommand",
    `${ms(elapsed)}, in=${usage?.inputTokens ?? "?"} out=${usage?.outputTokens ?? "?"} tokens`,
  );

  // Strict-JSON check: does raw text parse as JSON without our defensive
  // {...} extractor? If yes, the prompt+model are behaving cleanly.
  console.log(`\n  raw response:\n  \x1b[2m${text}\x1b[0m\n`);
  try {
    const parsed = JSON.parse(text);
    if (typeof parsed.headline === "string" && typeof parsed.cta === "string") {
      pass("strict-JSON parse", `headline="${parsed.headline}", cta="${parsed.cta}"`);
    } else {
      fail("strict-JSON parse", "missing headline or cta field");
    }
  } catch (err) {
    // Pipeline's parser tolerates this (grabs first {...} block); but for a
    // probe, note the model is emitting extra text and consider tightening
    // the system prompt.
    fail("strict-JSON parse", `${err instanceof Error ? err.message : err} — pipeline's fallback extractor will still handle this`);
  }
}

main().catch((err) => {
  console.error("\n✖ probe failed:", err instanceof Error ? err.message : err);
  process.exit(1);
});
